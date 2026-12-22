package model

import (
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestSubscriptionRequestBalanceRefundUsesFractionOfOriginalPack(t *testing.T) {
	plan := refundPlan(t)
	require.NoError(t, CheckSubscriptionUnitChange(DB, plan.Id, SubscriptionUnitRequests))
	plan.BillingUnit = SubscriptionUnitRequests
	plan.TotalAmount = 500
	plan.QuotaResetPeriod = SubscriptionResetNever
	require.NoError(t, DB.Save(plan).Error)
	InvalidateSubscriptionPlanCache(plan.Id)
	require.NoError(t, PurchaseSubscriptionWithBalance(930, plan.Id))
	var sub UserSubscription
	require.NoError(t, DB.Where("user_id = ?", 930).First(&sub).Error)
	require.EqualValues(t, 500, sub.PurchasedUnits)
	require.Error(t, CheckSubscriptionUnitChange(DB, plan.Id, SubscriptionUnitTokens))
	// Reset after using 99 requests. One more request with an unrelated model
	// price makes the total exactly 20% of the original pack.
	require.NoError(t, DB.Model(&sub).Updates(map[string]any{"lifetime_used": 99, "amount_used": 99}).Error)
	_, err := AdminResetUserSubscriptionsByPlan(930, plan.Id, false)
	require.NoError(t, err)
	charge := SubscriptionCharge{Quota: 110000, Tokens: 5000, Request: true}
	_, err = PreConsumeSubscriptionCharge("last", 930, "default", "m", "llm", charge, nil)
	require.NoError(t, err)
	_, err = RefundBalanceSubscription(2, sub.Id, nil)
	require.ErrorContains(t, err, "待结算")
	_, err = ReconcileSubscriptionCharge("last", 930, "default", "m", "llm", charge, 0, false, nil)
	require.NoError(t, err)
	require.NoError(t, DB.Model(plan).Update("total_amount", 1000).Error)
	quote, err := RefundBalanceSubscription(2, sub.Id, nil)
	require.NoError(t, err)
	assert.Equal(t, SubscriptionUnitRequests, quote.SubscriptionBillingUnit)
	assert.EqualValues(t, 500, quote.SubscriptionTotalUnits)
	assert.EqualValues(t, 100, quote.SubscriptionUsedQuota)
	assert.Equal(t, "20", quote.UsedUSD)
	assert.Equal(t, "80", quote.RemainingUSD)
	assert.Equal(t, "0.8", quote.FeeUSD)
	assert.Equal(t, "79.2", quote.RefundUSD)
	assert.Equal(t, 79200, quote.RefundQuota)
	_, err = RefundBalanceSubscription(2, sub.Id, quote)
	require.NoError(t, err)
	_, err = RefundBalanceSubscription(2, sub.Id, quote)
	require.Error(t, err)
	assert.Equal(t, 109200, getUserQuotaForPaymentGuardTest(t, 930))
}

func TestSubscriptionTokenEpayRefundUsesExactUnitsEvenWhenCentsAreUnchanged(t *testing.T) {
	plan := refundPlan(t)
	plan.BillingUnit = SubscriptionUnitTokens
	plan.QuotaWindows = []SubscriptionQuotaWindowRule{
		{Key: "total", Mode: "lifetime", Period: "lifetime", QuotaLimit: 1000000},
		{Key: "daily", Mode: "calendar", Period: "day", QuotaLimit: 300000},
	}
	require.NoError(t, DB.Save(plan).Error)
	InvalidateSubscriptionPlanCache(plan.Id)
	order := &SubscriptionOrder{UserId: 930, PlanId: plan.Id, TradeNo: "token-pack", Money: 700, EpayMerchant: "store", EpayUnitPrice: 7, QuotaPerUnit: 1000, PaymentProvider: PaymentProviderEpay, Status: common.TopUpStatusPending}
	require.NoError(t, order.ReserveCheckout(plan))
	require.Error(t, CheckSubscriptionUnitChange(DB, plan.Id, SubscriptionUnitQuota))
	// An edited plan must not affect an already issued payment link.
	plan.QuotaWindows[0].QuotaLimit = 2000000
	require.NoError(t, DB.Save(plan).Error)
	InvalidateSubscriptionPlanCache(plan.Id)
	require.NoError(t, CompleteEpaySubscriptionOrder(order.TradeNo, "{}", "wxpay", "700.00", "store", "pack-tx"))
	require.NoError(t, DB.First(order, order.Id).Error)
	id, _, err := SubscriptionRefundPayment(order.UserSubscriptionId)
	require.NoError(t, err)
	charge := SubscriptionCharge{Quota: 27, Tokens: 250001, Request: true}
	_, err = PreConsumeSubscriptionCharge("token-share", 930, "default", "m", "llm", charge, nil)
	require.NoError(t, err)
	_, err = ReconcileSubscriptionCharge("token-share", 930, "default", "m", "llm", charge, 0, false, nil)
	require.NoError(t, err)
	quote, _, err := PrepareEpayRefund(2, id, "store", nil)
	require.NoError(t, err)
	assert.EqualValues(t, 250001, quote.SubscriptionUsedQuota)
	assert.EqualValues(t, 1000000, quote.SubscriptionTotalUnits)
	assert.EqualValues(t, 52499, quote.GrossRefundCents)
	assert.EqualValues(t, 525, quote.FeeCents)
	assert.EqualValues(t, 51974, quote.RefundCents)
	assert.Equal(t, 74999, quote.RefundQuota)
	require.NoError(t, DB.Model(&UserSubscription{}).Where("id = ?", order.UserSubscriptionId).Update("lifetime_used", 250002).Error)
	_, _, err = PrepareEpayRefund(2, id, "store", quote)
	require.Error(t, err)
	fresh, _, err := PrepareEpayRefund(2, id, "store", nil)
	require.NoError(t, err)
	assert.Equal(t, quote.RefundCents, fresh.RefundCents)
	_, hold, err := PrepareEpayRefund(2, id, "store", fresh)
	require.NoError(t, err)
	require.NoError(t, ResolveEpayRefund(hold.Id, RefundSuccess, 0))
	assert.Equal(t, 30000+100000, getUserQuotaForPaymentGuardTest(t, 930))
}

func TestSubscriptionMeterFullTermCapacity(t *testing.T) {
	start := time.Date(2026, 1, 30, 0, 0, 0, 0, time.Local)
	end := start.AddDate(0, 0, 4)
	for _, tc := range []struct {
		mode, period   string
		duration, want int64
	}{
		{"calendar", "day", 0, 400},
		{"calendar", "week", 0, 200},
		{"calendar", "month", 0, 200},
		{"fixed_interval", "custom", 3 * 86400, 200},
		{"rolling_on_use", "hour", 5 * 3600, 2000},
	} {
		units, err := purchasedSubscriptionUnits([]SubscriptionQuotaWindowRule{
			{Mode: tc.mode, Period: tc.period, DurationSeconds: tc.duration, QuotaLimit: 100},
		}, start.Unix(), end.Unix())
		require.NoError(t, err)
		assert.Equal(t, tc.want, units, tc.period)
	}
}

func TestSubscriptionSelfTransferUsesOriginalPaymentWithoutFee(t *testing.T) {
	for _, provider := range []string{PaymentProviderBalance, PaymentProviderEpay, PaymentProviderStripe} {
		t.Run(provider, func(t *testing.T) {
			plan := refundPlan(t)
			plan.BillingUnit = SubscriptionUnitRequests
			plan.TotalAmount, plan.QuotaResetPeriod = 500, SubscriptionResetNever
			require.NoError(t, DB.Save(plan).Error)
			InvalidateSubscriptionPlanCache(plan.Id)
			order := &SubscriptionOrder{UserId: 930, PlanId: plan.Id, TradeNo: "transfer", Money: 100, PaymentProvider: provider, Status: common.TopUpStatusPending}
			switch provider {
			case PaymentProviderBalance:
				require.NoError(t, PurchaseSubscriptionWithBalance(930, plan.Id))
			case PaymentProviderEpay:
				order.Money, order.EpayUnitPrice, order.EpayMerchant, order.QuotaPerUnit = 700, 7, "store", common.QuotaPerUnit
				require.NoError(t, order.ReserveCheckout(plan))
				require.NoError(t, CompleteEpaySubscriptionOrder(order.TradeNo, "{}", "wxpay", "700.00", "store", "tx"))
			case PaymentProviderStripe:
				order.PaymentMethod = PaymentMethodStripe
				require.NoError(t, order.ReserveCheckout(plan))
				require.NoError(t, CompleteStripeSubscriptionOrder(order.TradeNo, "{}", "10000", "usd"))
			}
			require.NoError(t, DB.Where("user_id = ?", 930).First(order).Error)
			require.NoError(t, DB.Model(&UserSubscription{}).Where("id = ?", order.UserSubscriptionId).Update("lifetime_used", 100).Error)
			before := getUserQuotaForPaymentGuardTest(t, 930)
			page, err := GetUserOrders(930, "", &common.PageInfo{Page: 1, PageSize: 20})
			require.NoError(t, err)
			orders := page.Items.([]UserOrder)
			require.Len(t, orders, 1)
			assert.True(t, orders[0].TransferAvailable)
			assert.Equal(t, provider != PaymentProviderBalance, orders[0].InvoiceEligible)
			_, err = TransferSubscriptionToWallet(999, order.Id, nil)
			require.Error(t, err)
			quote, err := TransferSubscriptionToWallet(930, order.Id, nil)
			require.NoError(t, err)
			assert.Equal(t, before, getUserQuotaForPaymentGuardTest(t, 930))
			assert.True(t, quote.WalletTransfer)
			assert.Equal(t, "0", quote.FeeUSD)
			assert.Equal(t, "80", quote.RefundUSD)
			assert.Equal(t, 80000, quote.RefundQuota)
			stale := *quote
			stale.SubscriptionUsedQuota--
			_, err = TransferSubscriptionToWallet(930, order.Id, &stale)
			require.Error(t, err)
			_, err = TransferSubscriptionToWallet(999, order.Id, quote)
			require.Error(t, err)
			if provider != PaymentProviderBalance {
				id := orders[0].InvoiceSourceId
				require.NoError(t, DB.Model(&TopUp{}).Where("id = ?", id).Update("invoice_request_id", 7).Error)
				_, err = TransferSubscriptionToWallet(930, order.Id, quote)
				require.Error(t, err)
				require.NoError(t, DB.Model(&TopUp{}).Where("id = ?", id).Update("invoice_request_id", 0).Error)
			}
			_, err = TransferSubscriptionToWallet(930, order.Id, quote)
			require.NoError(t, err)
			_, err = TransferSubscriptionToWallet(930, order.Id, quote)
			require.Error(t, err)
			var user User
			require.NoError(t, DB.First(&user, 930).Error)
			assert.Equal(t, "standard", user.Group)
			assert.Equal(t, before+80000, user.Quota)
			if provider == PaymentProviderBalance {
				assert.EqualValues(t, 130000, user.WalletCredits)
				_, err = RefundBalanceSubscription(1, order.UserSubscriptionId, nil)
				require.Error(t, err)
			} else {
				assert.EqualValues(t, 210000, user.WalletCredits)
				_, err = CreateInvoiceRequest(930, "buyer", []int{orders[0].InvoiceSourceId})
				require.Error(t, err)
				_, _, err = PrepareEpayRefund(1, orders[0].InvoiceSourceId, "store", nil)
				require.Error(t, err)
			}
			page, err = GetUserOrders(930, "", &common.PageInfo{Page: 1, PageSize: 20})
			require.NoError(t, err)
			row := page.Items.([]UserOrder)[0]
			assert.False(t, row.TransferAvailable)
			assert.False(t, row.InvoiceEligible)
			assert.Equal(t, 80000, row.TransferredQuota)
		})
	}
}

func TestSubscriptionReferralCommissionAtPaymentAndUsageAtPaidShare(t *testing.T) {
	plan := refundPlan(t)
	settings := operation_setting.GetPaymentSetting()
	originalRate := settings.ReferralCommissionRate
	settings.ReferralCommissionRate = 10
	t.Cleanup(func() { settings.ReferralCommissionRate = originalRate })
	require.NoError(t, DB.Create(&User{Id: 931, Username: "inviter", AffCode: "meter-inviter", Status: common.UserStatusEnabled}).Error)
	require.NoError(t, DB.Model(&User{}).Where("id = ?", 930).Update("inviter_id", 931).Error)
	plan.BillingUnit, plan.TotalAmount, plan.QuotaResetPeriod = SubscriptionUnitTokens, 1000000, SubscriptionResetNever
	require.NoError(t, DB.Save(plan).Error)
	InvalidateSubscriptionPlanCache(plan.Id)
	order := &SubscriptionOrder{UserId: 930, PlanId: plan.Id, TradeNo: "referral-meter", Money: 700, EpayUnitPrice: 7, QuotaPerUnit: 1000, EpayMerchant: "store", PaymentProvider: PaymentProviderEpay, Status: common.TopUpStatusPending}
	require.NoError(t, order.ReserveCheckout(plan))
	require.NoError(t, CompleteEpaySubscriptionOrder(order.TradeNo, "{}", "wxpay", "700.00", "store", "invite-tx"))
	// Commissions are claimable before any usage.
	claimed, err := ClaimReferralCommissions(931)
	require.NoError(t, err)
	assert.Equal(t, 10000, claimed)

	// An overlapping reservation that later fails never enters consumption.
	charge := SubscriptionCharge{Tokens: 500000, Quota: 500, Request: true}
	_, err = PreConsumeSubscriptionCharge("in-flight", 930, "default", "m", "llm", charge, nil)
	require.NoError(t, err)
	now := common.GetTimestamp()
	for i, tokens := range []int64{1, 199999} {
		id := []string{"tiny", "regular"}[i]
		charge.Tokens = tokens
		_, err = PreConsumeSubscriptionCharge(id, 930, "default", "m", "llm", charge, nil)
		require.NoError(t, err)
		res, err := ReconcileSubscriptionCharge(id, 930, "default", "m", "llm", charge, 0, false, nil)
		require.NoError(t, err)
		require.Len(t, res.Allocations, 1)
		UpdateUserUsedQuotaAndRequestCount(930, 500)
		LogQuotaData(QuotaDataLogParams{UserID: 930, Username: "subscriber", ModelName: "m", Quota: 500, TokenUsed: int(tokens), CreatedAt: now, ReferralAdjustment: res.Allocations[0].ReferralAdjustment})
		SaveQuotaDataCache()
	}
	require.NoError(t, RefundSubscriptionCascade("in-flight"))
	quote, err := TransferSubscriptionToWallet(930, order.Id, nil)
	require.NoError(t, err)
	assert.Equal(t, "80", quote.RefundUSD)
	_, err = TransferSubscriptionToWallet(930, order.Id, quote)
	require.NoError(t, err)
	// Spending wallet balance again must never create another commission.
	require.NoError(t, PurchaseSubscriptionWithBalance(930, plan.Id))
	claimed, err = ClaimReferralCommissions(931)
	require.NoError(t, err)
	assert.Zero(t, claimed)
	overview, err := GetReferralOverview(931, &common.PageInfo{Page: 1, PageSize: 10})
	require.NoError(t, err)
	assert.EqualValues(t, 10000, overview.ClaimedQuota)
	assert.EqualValues(t, 20000, overview.InviteeConsumeTotal)
	invitees := overview.InvitedUsers.Items.([]ReferralInvitedUser)
	require.Len(t, invitees, 1)
	assert.EqualValues(t, 100000, invitees[0].RechargeQuotaTotal)
	assert.EqualValues(t, 20000, invitees[0].UsedQuota)
	report, err := GetInviteeConsumeReport(931, now-3600, now+60, &common.PageInfo{Page: 1, PageSize: 10})
	require.NoError(t, err)
	assert.EqualValues(t, 20000, report.RangeConsumeTotal)
	assert.EqualValues(t, 20000, report.LifetimeConsumeTotal)
	models, err := GetReferralModelConsumeReport(931, 930, now-3600, now+60, &common.PageInfo{Page: 1, PageSize: 10})
	require.NoError(t, err)
	assert.EqualValues(t, 20000, models.ConsumeQuota)
	assert.EqualValues(t, 2, models.RequestCount)
	assert.EqualValues(t, 200000, models.TokenUsed)
	var user User
	require.NoError(t, DB.First(&user, 930).Error)
	assert.Equal(t, 1000, user.UsedQuota, "normal account statistics retain the model price")
}

func TestSubscriptionAmountPlanKeepsOriginalRefundAndProratesOnlyReporting(t *testing.T) {
	plan := refundPlan(t)
	plan.QuotaResetPeriod = SubscriptionResetNever
	require.NoError(t, DB.Save(plan).Error)
	InvalidateSubscriptionPlanCache(plan.Id)
	require.NoError(t, PurchaseSubscriptionWithBalance(930, plan.Id))
	var order SubscriptionOrder
	require.NoError(t, DB.Where("user_id = ?", 930).First(&order).Error)
	_, err := PreConsumeUserSubscriptionsCascade("partial", 930, "default", "m", "llm", 10000)
	require.NoError(t, err)
	applied, allocations, err := SettleSubscriptionCascade("partial", 930, "default", "m", "llm", 20000)
	require.NoError(t, err)
	assert.EqualValues(t, 20000, applied)
	require.Len(t, allocations, 1)
	// $30 of a $150 allowance purchased with $100 is $20 in referral reports.
	assert.EqualValues(t, 20000, allocations[0].Consumed+allocations[0].ReferralAdjustment)
	applied, _, err = SettleSubscriptionCascade("partial", 930, "default", "m", "llm", 20000)
	require.NoError(t, err)
	assert.Zero(t, applied)
	var sub UserSubscription
	require.NoError(t, DB.First(&sub, order.UserSubscriptionId).Error)
	assert.EqualValues(t, 30000, sub.SettledUnits)
	assert.EqualValues(t, 30000, sub.LifetimeUsed)
	quote, err := TransferSubscriptionToWallet(930, order.Id, nil)
	require.NoError(t, err)
	assert.Equal(t, "70", quote.RefundUSD)
	refund, err := RefundBalanceSubscription(2, sub.Id, nil)
	require.NoError(t, err)
	assert.Equal(t, "69.3", refund.RefundUSD)
}
