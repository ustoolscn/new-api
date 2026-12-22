package model

import (
	"math"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func refundPlan(t *testing.T) *SubscriptionPlan {
	t.Helper()
	truncateTables(t)
	old, price := common.QuotaPerUnit, operation_setting.Price
	common.QuotaPerUnit, operation_setting.Price = 1000, 7
	t.Cleanup(func() { common.QuotaPerUnit, operation_setting.Price = old, price })
	require.NoError(t, DB.Create(&User{Id: 930, Username: "subscriber", Group: "standard", Quota: 130000, WalletCredits: 130000, Status: common.UserStatusEnabled}).Error)
	plan := &SubscriptionPlan{Title: "$150 allowance for $100", Enabled: true, PriceAmount: 100, TotalAmount: 150000, DurationUnit: SubscriptionDurationMonth, DurationValue: 1, QuotaResetPeriod: SubscriptionResetDaily, UpgradeGroup: "plus"}
	require.NoError(t, DB.Create(plan).Error)
	InvalidateSubscriptionPlanCache(plan.Id)
	t.Cleanup(func() { InvalidateSubscriptionPlanCache(plan.Id) })
	return plan
}

func TestSubscriptionEpayPurchaseUsesOriginalCheckoutPrecision(t *testing.T) {
	money, err := SubscriptionEpayPurchaseAmount(100, 7.00005, 1000)
	require.NoError(t, err)
	assert.Equal(t, 700.00, money)
	cents, err := subscriptionEpayOrderCents(money)
	require.NoError(t, err)
	assert.EqualValues(t, 70000, cents)
}

func TestEpaySubscriptionRefundUsesPaidValueAndEveryCycle(t *testing.T) {
	plan := refundPlan(t)
	paid, err := SubscriptionEpayPurchaseAmount(plan.PriceAmount, 7, 1000)
	require.NoError(t, err)
	order := &SubscriptionOrder{UserId: 930, PlanId: plan.Id, TradeNo: "sub-payment", Money: paid, EpayMerchant: "store", EpayUnitPrice: 7, QuotaPerUnit: 1000, PaymentProvider: PaymentProviderEpay, Status: common.TopUpStatusPending}
	require.NoError(t, order.Insert())
	pay := func(money, merchant string) error {
		return CompleteEpaySubscriptionOrder(order.TradeNo, "{}", "wxpay", money, merchant, "gateway-tx")
	}
	require.Error(t, pay("699.00", "store"))
	require.Error(t, pay("700.00", "other"))
	require.Error(t, CompleteSubscriptionOrder(order.TradeNo, "{}", PaymentProviderEpay, "wxpay"))
	require.NoError(t, pay("700.00", "store"))
	require.NoError(t, pay("700.00", "store"))
	require.NoError(t, DB.First(order, order.Id).Error)
	sid := order.UserSubscriptionId
	require.Positive(t, sid)
	id, balance, err := SubscriptionRefundPayment(sid)
	require.NoError(t, err)
	assert.False(t, balance)
	require.Positive(t, id)
	_, err = PreConsumeUserSubscription("cross-day", 930, "", 0, 3000)
	require.NoError(t, err)
	require.NoError(t, AdjustSubscriptionReservation("cross-day", sid, 3000))
	_, _, err = PrepareEpayRefund(2, id, "store", nil)
	require.ErrorContains(t, err, "待结算")
	_, err = AdminResetUserSubscriptionsByPlan(930, plan.Id, false)
	require.NoError(t, err)
	require.NoError(t, PostConsumeUserSubscriptionDelta(sid, 6000))
	require.NoError(t, SettleSubscriptionPreConsume("cross-day", sid, -2000))
	require.NoError(t, SettleSubscriptionPreConsume("cross-day", sid, -2000))
	require.Error(t, RefundSubscriptionPreConsume("cross-day"))
	_, err = PreConsumeUserSubscription("failed-call", 930, "", 0, 1200)
	require.NoError(t, err)
	require.NoError(t, AdjustSubscriptionReservation("failed-call", sid, 100))
	require.NoError(t, RefundSubscriptionPreConsume("failed-call"))
	require.NoError(t, RefundSubscriptionPreConsume("failed-call"))
	var sub UserSubscription
	require.NoError(t, DB.First(&sub, sid).Error)
	assert.EqualValues(t, 6000, sub.AmountUsed)
	assert.EqualValues(t, 10000, sub.LifetimeUsed)

	operation_setting.Price, common.QuotaPerUnit = 9, 500000
	require.NoError(t, DB.Model(plan).Updates(map[string]any{"price_amount": 230, "total_amount": 555555}).Error)
	quote, _, err := PrepareEpayRefund(2, id, "store", nil)
	require.NoError(t, err)
	assert.Equal(t, sid, quote.SubscriptionID)
	assert.Equal(t, "10", quote.UsedUSD)
	assert.EqualValues(t, 70000, quote.PaidCents)
	assert.EqualValues(t, 7000, quote.UsedCents)
	assert.EqualValues(t, 630, quote.FeeCents)
	assert.EqualValues(t, 62370, quote.RefundCents)
	assert.Equal(t, 90000, quote.RefundQuota)
	wrong := *quote
	wrong.SubscriptionID++
	_, _, err = PrepareEpayRefund(2, id, "store", &wrong)
	require.Error(t, err)
	_, hold, err := PrepareEpayRefund(2, id, "store", quote)
	require.NoError(t, err)
	assert.Equal(t, 130000, getUserQuotaForPaymentGuardTest(t, 930))
	_, err = PreConsumeUserSubscription("blocked", 930, "", 0, 1)
	require.Error(t, err)
	require.Error(t, PostConsumeUserSubscriptionDelta(sid, 1))
	_, err = AdminInvalidateUserSubscription(sid)
	require.Error(t, err)
	_, err = AdminDeleteUserSubscription(sid)
	require.Error(t, err)
	_, err = CreateInvoiceRequest(930, "test", []int{id})
	require.Error(t, err)
	require.NoError(t, ResolveEpayRefund(hold.Id, RefundReview, 0))
	_, _, err = PrepareEpayRefund(2, id, "store", quote)
	require.Error(t, err)
	require.NoError(t, ResolveEpayRefund(hold.Id, RefundFailed, 1))
	assert.Equal(t, 130000, getUserQuotaForPaymentGuardTest(t, 930))
	require.NoError(t, DB.First(&sub, sid).Error)
	assert.Equal(t, "active", sub.Status)
	_, hold, err = PrepareEpayRefund(2, id, "store", quote)
	require.NoError(t, err)
	require.NoError(t, ResolveEpayRefund(hold.Id, RefundSuccess, 0))
	require.Error(t, ResolveEpayRefund(hold.Id, RefundFailed, 1))
	require.NoError(t, DB.First(&sub, sid).Error)
	assert.Equal(t, subscriptionRefunded, sub.Status)
	var user User
	require.NoError(t, DB.First(&user, 930).Error)
	assert.Equal(t, "standard", user.Group)
	assert.Equal(t, 130000, user.Quota)
	assert.EqualValues(t, 130000, user.WalletCredits)
	page, err := GetUserOrders(930, "", &common.PageInfo{Page: 1, PageSize: 10})
	require.NoError(t, err)
	rows := page.Items.([]UserOrder)
	require.Len(t, rows, 1)
	assert.False(t, rows[0].InvoiceEligible)
	assert.Equal(t, RefundSuccess, rows[0].RefundStatus)
	assert.EqualValues(t, 62370, rows[0].RefundCents)
	now := common.GetTimestamp()
	stats, err := GetBillingStatistics(BillingStatisticsQuery{StartTimestamp: now - 60, EndTimestamp: now + 60, Granularity: "hour"})
	require.NoError(t, err)
	assert.InDelta(t, 76.30, stats.Summary.SubscriptionAmount, 0.00001)
}

func TestBalanceSubscriptionRefundReturnsOnlyUnspentPaymentOnce(t *testing.T) {
	plan := refundPlan(t)
	require.NoError(t, PurchaseSubscriptionWithBalance(930, plan.Id))
	var order SubscriptionOrder
	require.NoError(t, DB.Where("user_id = ?", 930).First(&order).Error)
	sid := order.UserSubscriptionId
	_, balance, err := SubscriptionRefundPayment(sid)
	require.NoError(t, err)
	assert.True(t, balance)
	assert.Equal(t, 30000, getUserQuotaForPaymentGuardTest(t, 930))
	original, err := RefundBalanceSubscription(2, sid, nil)
	require.NoError(t, err)
	require.NoError(t, PostConsumeUserSubscriptionDelta(sid, 10000))
	_, err = RefundBalanceSubscription(2, sid, original)
	require.Error(t, err)
	q, err := RefundBalanceSubscription(2, sid, nil)
	require.NoError(t, err)
	assert.Equal(t, "100", q.PaidUSD)
	assert.Equal(t, "10", q.UsedUSD)
	assert.Equal(t, "0.9", q.FeeUSD)
	assert.Equal(t, "89.1", q.RefundUSD)
	assert.Equal(t, 89100, q.RefundQuota)
	_, err = RefundBalanceSubscription(2, sid, q)
	require.NoError(t, err)
	_, err = RefundBalanceSubscription(2, sid, q)
	require.Error(t, err)
	var user User
	require.NoError(t, DB.First(&user, 930).Error)
	assert.Equal(t, 119100, user.Quota)
	assert.EqualValues(t, 130000, user.WalletCredits)
	assert.Equal(t, "standard", user.Group)
}

func TestSubscriptionRefundCannotUseBonusOrUnverifiedHistory(t *testing.T) {
	plan := refundPlan(t)
	require.NoError(t, PurchaseSubscriptionWithBalance(930, plan.Id))
	var sub UserSubscription
	require.NoError(t, DB.First(&sub).Error)
	require.NoError(t, PostConsumeUserSubscriptionDelta(sub.Id, 100001))
	_, err := RefundBalanceSubscription(2, sub.Id, nil)
	require.ErrorContains(t, err, "实付金额")
	require.NoError(t, DB.Model(&sub).Updates(map[string]any{"usage_tracked": false, "amount_used": 0, "lifetime_used": 0}).Error)
	_, err = RefundBalanceSubscription(2, sub.Id, nil)
	require.ErrorIs(t, err, errSubscriptionPayment)
	for _, price := range []float64{math.Inf(1), math.NaN(), math.MaxFloat64, -1} {
		_, err := calcSubscriptionBalanceQuota(price)
		assert.Error(t, err)
		_, err = SubscriptionEpayPurchaseAmount(price, 7, 1000)
		assert.Error(t, err)
	}
}

func TestHistoricalSubscriptionReviewRequiresExactPaymentAndLifetimeSpend(t *testing.T) {
	plan := refundPlan(t)
	// The legacy checkout formatted 700.005 as "700.00", while rounding
	// the product of the stored float and 100 would incorrectly add a cent.
	order := &SubscriptionOrder{UserId: 930, PlanId: plan.Id, Money: 700.005, TradeNo: "legacy-sub", PaymentProvider: PaymentProviderEpay, PaymentMethod: "alipay", Status: common.TopUpStatusPending}
	require.NoError(t, order.Insert())
	const payload = `{"VerifyStatus":true,"TradeStatus":"TRADE_SUCCESS","ServiceTradeNo":"legacy-sub","TradeNo":"tp-701","Type":"alipay","Money":"700.00"}`
	require.NoError(t, CompleteSubscriptionOrder(order.TradeNo, payload, PaymentProviderEpay, "alipay"))
	sid := GetSubscriptionOrderByTradeNo(order.TradeNo).UserSubscriptionId
	require.NoError(t, DB.Model(order).Update("user_subscription_id", 0).Error)
	require.NoError(t, PostConsumeUserSubscriptionDelta(sid, 1500))
	_, _, err := SubscriptionRefundPayment(sid)
	require.Error(t, err)
	h, err := HistoricalSubscriptionPayments(sid)
	require.NoError(t, err)
	require.Len(t, h.Orders, 1)
	assert.Equal(t, "legacy-sub", h.Orders[0].TradeNo)
	assert.False(t, h.Balance)
	assert.EqualValues(t, 1500, h.KnownUsage)
	input := SubscriptionPaymentReview{TradeNo: order.TradeNo, PlatformTradeNo: "tp-701", UnitPrice: 7, QuotaPerUnit: 1000, UsedUSD: "10.00", KnownUsage: h.KnownUsage, Cycle: h.Cycle, Confirmed: true}
	for _, change := range []func(*SubscriptionPaymentReview){
		func(i *SubscriptionPaymentReview) { i.Confirmed = false },
		func(i *SubscriptionPaymentReview) { i.PlatformTradeNo = "stale" },
		func(i *SubscriptionPaymentReview) { i.TradeNo = "OTHER" },
		func(i *SubscriptionPaymentReview) { i.UsedUSD = "1" },
		func(i *SubscriptionPaymentReview) { i.UsedUSD = "1e8" },
		func(i *SubscriptionPaymentReview) { i.UsedUSD = "101" },
		func(i *SubscriptionPaymentReview) { i.KnownUsage = 1000 },
	} {
		bad := input
		change(&bad)
		require.Error(t, ReviewSubscriptionPayment(2, sid, bad, "store"))
	}
	require.Error(t, ReviewSubscriptionPayment(2, sid, input, ""))
	var topup TopUp
	require.NoError(t, DB.Where("trade_no = ?", order.TradeNo).Take(&topup).Error)
	assert.Zero(t, topup.PaidCents)
	require.NoError(t, ReviewSubscriptionPayment(2, sid, input, "store"))
	require.Error(t, ReviewSubscriptionPayment(2, sid, input, "store"))
	stored := GetSubscriptionOrderByTradeNo(order.TradeNo)
	assert.Equal(t, 2, stored.ReviewedBy)
	assert.EqualValues(t, 10000, stored.ReviewedUsage)
	quote, _, err := PrepareEpayRefund(2, topup.Id, "store", nil)
	require.NoError(t, err)
	assert.EqualValues(t, 62370, quote.RefundCents)
	assert.Equal(t, 130000, getUserQuotaForPaymentGuardTest(t, 930))
	var n int64
	require.NoError(t, DB.Model(&TopUpRefund{}).Where("trade_no = ?", order.TradeNo).Count(&n).Error)
	assert.Zero(t, n)
}

func TestHistoricalBalanceReviewChecksOriginalDebitAndUsageChanges(t *testing.T) {
	plan := refundPlan(t)
	require.NoError(t, PurchaseSubscriptionWithBalance(930, plan.Id))
	var order SubscriptionOrder
	require.NoError(t, DB.Where("user_id = ?", 930).Take(&order).Error)
	sid := order.UserSubscriptionId
	require.NoError(t, DB.Model(&order).Updates(map[string]any{"user_subscription_id": 0, "paid_quota": 0, "quota_per_unit": 0}).Error)
	require.NoError(t, DB.Model(&UserSubscription{}).Where("id = ?", sid).Update("usage_tracked", false).Error)
	h, err := HistoricalSubscriptionPayments(sid)
	require.NoError(t, err)
	require.Len(t, h.Orders, 1)
	assert.True(t, h.Balance)
	input := SubscriptionPaymentReview{TradeNo: order.TradeNo, QuotaPerUnit: 500, UsedUSD: "10", KnownUsage: h.KnownUsage, Cycle: h.Cycle, Confirmed: true}
	require.Error(t, ReviewSubscriptionPayment(2, sid, input, ""))
	input.QuotaPerUnit = 1000
	require.NoError(t, PostConsumeUserSubscriptionDelta(sid, 2000))
	require.ErrorContains(t, ReviewSubscriptionPayment(2, sid, input, ""), "变动")
	input.KnownUsage = 2000
	require.NoError(t, ReviewSubscriptionPayment(2, sid, input, ""))
	assert.Equal(t, 30000, getUserQuotaForPaymentGuardTest(t, 930))
	q, err := RefundBalanceSubscription(2, sid, nil)
	require.NoError(t, err)
	assert.Equal(t, "89.1", q.RefundUSD)
}

func TestSubscriptionRefundRestoresOnlyThePurchasedGroup(t *testing.T) {
	for _, tt := range []struct {
		name, second, afterFirst string
		newestFirst              bool
	}{
		{"same tier refund oldest", "plus", "plus", false},
		{"same tier refund newest", "plus", "plus", true},
		{"different tiers refund oldest", "pro", "pro", false},
		{"different tiers refund newest", "pro", "plus", true},
	} {
		t.Run(tt.name, func(t *testing.T) {
			plan := refundPlan(t)
			require.NoError(t, DB.Model(&User{}).Where("id = ?", 930).Update("quota", 250000).Error)
			require.NoError(t, PurchaseSubscriptionWithBalance(930, plan.Id))
			second := *plan
			second.Id = 0
			second.UpgradeGroup = tt.second
			require.NoError(t, DB.Create(&second).Error)
			InvalidateSubscriptionPlanCache(second.Id)
			t.Cleanup(func() { InvalidateSubscriptionPlanCache(second.Id) })
			require.NoError(t, PurchaseSubscriptionWithBalance(930, second.Id))
			var subs []UserSubscription
			require.NoError(t, DB.Where("user_id = ?", 930).Order("id asc").Find(&subs).Error)
			require.Len(t, subs, 2)
			if tt.newestFirst {
				subs[0], subs[1] = subs[1], subs[0]
			}
			for i, want := range []string{tt.afterFirst, "standard"} {
				sid := subs[i].Id
				preview, err := RefundBalanceSubscription(2, sid, nil)
				require.NoError(t, err)
				_, err = RefundBalanceSubscription(2, sid, preview)
				require.NoError(t, err)
				var user User
				require.NoError(t, DB.First(&user, 930).Error)
				assert.Equal(t, want, user.Group)
			}
		})
	}
}
