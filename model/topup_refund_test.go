package model

import (
	"errors"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func newEpayRefundOrder(t *testing.T, trade string) *TopUp {
	t.Helper()
	order := &TopUp{UserId: 901, TradeNo: trade, PaymentProvider: PaymentProviderEpay, PaymentMethod: "alipay",
		Amount: 100, Money: 600, EpayUnitPrice: 7, EpayMerchant: "merchant", Status: common.TopUpStatusPending}
	require.NoError(t, order.Insert())
	require.NoError(t, RechargeEpay(trade, "alipay", "", "600.00", "merchant", "platform"))
	return order
}

func TestEpayRefundFeeRoundsToFen(t *testing.T) {
	user := &User{Quota: 1000, WalletCredits: 1000}
	for _, tc := range []struct{ gross, fee, net int64 }{
		{10000, 100, 9900}, // ¥100 refundable, ¥99 paid out
		{149, 1, 148},
		{150, 2, 148},
		{1, 0, 1},
	} {
		order := TopUp{Amount: 1, CreditedQuota: 1000, CreditEnd: 1000, PaidCents: tc.gross, EpayUnitPrice: 7}
		quote, err := order.refundQuote(user, 0)
		require.NoError(t, err)
		assert.Equal(t, tc.gross, quote.GrossRefundCents)
		assert.Equal(t, tc.fee, quote.FeeCents)
		assert.Equal(t, tc.net, quote.RefundCents)
		assert.Equal(t, 1000, quote.RefundQuota)
	}
}

func TestEpayRefundDiscountAndFIFO(t *testing.T) {
	truncateTables(t)
	originalQuota, originalPrice := common.QuotaPerUnit, operation_setting.Price
	t.Cleanup(func() { common.QuotaPerUnit, operation_setting.Price = originalQuota, originalPrice })
	common.QuotaPerUnit = 1000
	insertUserForPaymentGuardTest(t, 901, 5000)
	first := newEpayRefundOrder(t, "first")
	require.NoError(t, DecreaseUserQuota(901, 15000, true))
	second := newEpayRefundOrder(t, "second")
	require.NoError(t, GrantUserQuota(901, 20000))
	// Changing both settings after payment must leave both quotes intact.
	common.QuotaPerUnit, operation_setting.Price = 3000, 8
	quote, attempt, err := PrepareEpayRefund(901, first.Id, "merchant", nil)
	require.NoError(t, err)
	assert.Nil(t, attempt)
	assert.Equal(t, &RefundQuote{
		TradeNo: first.TradeNo, PaidCents: 60000, UsedCents: 7000, GrossRefundCents: 53000, FeeCents: 530, RefundCents: 52470,
		RefundQuota: 90000, UnitPrice: 7, UsedUSD: "10", RemainingUSD: "90",
	}, quote)
	assert.Equal(t, 210000, getUserQuotaForPaymentGuardTest(t, 901))

	next, _, err := PrepareEpayRefund(901, second.Id, "merchant", nil)
	require.NoError(t, err)
	assert.Equal(t, int64(600), next.FeeCents)
	assert.Equal(t, int64(59400), next.RefundCents)
	_, hold, err := PrepareEpayRefund(901, second.Id, "merchant", next)
	require.NoError(t, err)
	require.NoError(t, ResolveEpayRefund(hold.Id, RefundSuccess, 0))
	_, hold, err = PrepareEpayRefund(901, first.Id, "merchant", quote)
	require.NoError(t, err)
	assert.Equal(t, 20000, getUserQuotaForPaymentGuardTest(t, 901))
	_, _, err = PrepareEpayRefund(901, first.Id, "merchant", quote)
	require.Error(t, err)
	_, err = CreateInvoiceRequest(901, "company", []int{first.Id})
	require.Error(t, err)
	require.NoError(t, ResolveEpayRefund(hold.Id, RefundSuccess, 0))
	require.Error(t, ResolveEpayRefund(hold.Id, RefundFailed, 1))
	require.NoError(t, RechargeEpay(first.TradeNo, "alipay", "", "600.00", "merchant", "platform"))
	assert.Equal(t, 20000, getUserQuotaForPaymentGuardTest(t, 901))
	orders, err := GetUserOrders(901, "first", &common.PageInfo{Page: 1, PageSize: 10})
	require.NoError(t, err)
	row := orders.Items.([]UserOrder)[0]
	assert.False(t, row.InvoiceEligible)
	assert.Equal(t, RefundSuccess, row.RefundStatus)
	assert.Equal(t, int64(52470), row.RefundCents)
	now := common.GetTimestamp()
	stats, err := GetBillingStatistics(BillingStatisticsQuery{StartTimestamp: now - 60, EndTimestamp: now + 60, Granularity: "hour"})
	require.NoError(t, err)
	// ¥70 usage plus ¥5.30 and ¥6.00 retained fees.
	assert.InDelta(t, 81.30, stats.Summary.RechargeAmount, 0.000001)
}

func TestEpayRefundHoldReconciliationAndEligibility(t *testing.T) {
	truncateTables(t)
	insertUserForPaymentGuardTest(t, 901, 0)
	order := newEpayRefundOrder(t, "review")
	_, _, err := PrepareEpayRefund(0, order.Id, "merchant", nil)
	require.Error(t, err)
	_, _, err = PrepareEpayRefund(901, order.Id, "other", nil)
	require.Error(t, err)
	quote, _, err := PrepareEpayRefund(901, order.Id, "merchant", nil)
	require.NoError(t, err)
	require.NoError(t, BeginWalletRequest(901))
	_, _, err = PrepareEpayRefund(901, order.Id, "merchant", quote)
	require.Error(t, err)
	EndWalletRequest(901)
	require.NoError(t, DecreaseUserQuota(901, 1, true))
	_, _, err = PrepareEpayRefund(901, order.Id, "merchant", quote)
	require.Error(t, err)
	updated, _, err := PrepareEpayRefund(901, order.Id, "merchant", nil)
	require.NoError(t, err)
	assert.Equal(t, int64(59999), updated.GrossRefundCents)
	assert.Equal(t, int64(59399), updated.RefundCents)
	require.NoError(t, DecreaseUserQuota(901, 1, true))
	_, _, err = PrepareEpayRefund(901, order.Id, "merchant", updated)
	require.Error(t, err, "same rounded cash, different quota")
	require.NoError(t, IncreaseUserQuota(901, 1, true))
	_, hold, err := PrepareEpayRefund(901, order.Id, "merchant", updated)
	require.NoError(t, err)
	require.Error(t, ResolveEpayRefund(hold.Id, RefundFailed, 5), "cannot race an active gateway call")
	require.NoError(t, ResolveEpayRefund(hold.Id, RefundReview, 0))
	_, _, err = PrepareEpayRefund(901, order.Id, "merchant", updated)
	require.Error(t, err)
	assert.Zero(t, getUserQuotaForPaymentGuardTest(t, 901))
	require.NoError(t, ResolveEpayRefund(hold.Id, RefundFailed, 5))
	require.Error(t, ResolveEpayRefund(hold.Id, RefundFailed, 5))
	assert.Equal(t, updated.RefundQuota, getUserQuotaForPaymentGuardTest(t, 901))
	_, err = CreateInvoiceRequest(901, "company", []int{order.Id})
	require.NoError(t, err)
	_, _, err = PrepareEpayRefund(901, order.Id, "merchant", updated)
	require.Error(t, err)
}

func TestEpayRefundCannotRestoreSpentCredits(t *testing.T) {
	truncateTables(t)
	insertUserForPaymentGuardTest(t, 901, 0)
	order := newEpayRefundOrder(t, "exhausted")
	total := getUserQuotaForPaymentGuardTest(t, 901)
	require.NoError(t, DecreaseUserQuota(901, total*9/10, true))
	_, _, err := PrepareEpayRefund(901, order.Id, "merchant", nil)
	require.ErrorContains(t, err, "实付金额")
	require.NoError(t, DecreaseUserQuota(901, total/10, true))
	require.NoError(t, OverrideUserQuota(901, total))
	_, _, err = PrepareEpayRefund(901, order.Id, "merchant", nil)
	require.ErrorContains(t, err, "用完")
	order = newEpayRefundOrder(t, "legacy")
	require.NoError(t, DB.Model(order).Update("epay_unit_price", 0).Error)
	_, _, err = PrepareEpayRefund(901, order.Id, "merchant", nil)
	require.Error(t, err)
}

func TestEpayRefundLocksReferralAndReducesPendingCommission(t *testing.T) {
	truncateTables(t)
	insertUserForPaymentGuardTest(t, 901, 0)
	require.NoError(t, DB.Create(&User{Id: 902, Username: "inviter", AffCode: "invite"}).Error)
	order := newEpayRefundOrder(t, "referral")
	require.NoError(t, DB.Model(&User{}).Where("id = ?", 901).Update("inviter_id", 902).Error)
	total := getUserQuotaForPaymentGuardTest(t, 901)
	commission := &ReferralCommission{InviterId: 902, InviteeId: 901, TopUpId: order.Id, RechargeQuota: total, CommissionQuota: total / 10, Status: ReferralCommissionStatusPending, Rate: 10}
	require.NoError(t, DB.Create(commission).Error)
	require.NoError(t, DecreaseUserQuota(901, total/10, true))
	quote, _, err := PrepareEpayRefund(901, order.Id, "merchant", nil)
	require.NoError(t, err)
	_, hold, err := PrepareEpayRefund(901, order.Id, "merchant", quote)
	require.NoError(t, err)
	claimed, err := ClaimReferralCommissions(902)
	require.NoError(t, err)
	assert.Zero(t, claimed)
	require.NoError(t, ResolveEpayRefund(hold.Id, RefundSuccess, 0))
	claimed, err = ClaimReferralCommissions(902)
	require.NoError(t, err)
	assert.Equal(t, total/100, claimed)
	overview, err := GetReferralOverview(902, &common.PageInfo{Page: 1, PageSize: 10})
	require.NoError(t, err)
	users := overview.InvitedUsers.Items.([]ReferralInvitedUser)
	require.Len(t, users, 1)
	assert.Equal(t, int64(1), users[0].TopUpCount)
	assert.Equal(t, int64(total/10), users[0].RechargeQuotaTotal)
}

func TestEpayCallbackMismatchDoesNotCreditWallet(t *testing.T) {
	truncateTables(t)
	insertUserForPaymentGuardTest(t, 901, 0)
	order := &TopUp{UserId: 901, TradeNo: "mismatch", Amount: 100, Money: 600, EpayMerchant: "merchant", PaymentProvider: PaymentProviderEpay, Status: common.TopUpStatusPending}
	require.NoError(t, order.Insert())
	require.Error(t, RechargeEpay(order.TradeNo, "alipay", "", "0.01", "merchant", "platform"))
	require.Error(t, RechargeEpay(order.TradeNo, "alipay", "", "600.00", "other", "platform"))
	assert.Zero(t, getUserQuotaForPaymentGuardTest(t, 901))
	assert.Equal(t, common.TopUpStatusPending, GetTopUpById(order.Id).Status)
}

func TestEpayRefundBatchWaitsForEveryNodeAndFinalSettlement(t *testing.T) {
	truncateTables(t)
	insertUserForPaymentGuardTest(t, 901, 0)
	order := newEpayRefundOrder(t, "batched")
	original := common.BatchUpdateEnabled
	common.BatchUpdateEnabled = true
	t.Cleanup(func() { FlushBatchUpdates(); common.BatchUpdateEnabled = original })
	before, _, err := PrepareEpayRefund(901, order.Id, "merchant", nil)
	require.NoError(t, err)
	require.NoError(t, BeginWalletRequest(901))
	require.NoError(t, BeginWalletRequest(901))
	require.NoError(t, acquireWalletGuard(901)) // another instance, sharing the database
	var user User
	require.NoError(t, DB.First(&user, 901).Error)
	assert.Equal(t, 2, user.WalletInFlight, "concurrent requests on this node share a guard")
	delta := before.RefundQuota / 10
	require.NoError(t, DecreaseUserQuota(901, delta, false))
	EndWalletRequest(901)
	FlushBatchUpdates()
	_, _, err = PrepareEpayRefund(901, order.Id, "merchant", before)
	require.Error(t, err)
	require.NoError(t, DecreaseUserQuota(901, delta, false))
	EndWalletRequest(901)
	_, _, err = PrepareEpayRefund(901, order.Id, "merchant", nil)
	require.Error(t, err, "request finished but its final charge has not been flushed")
	FlushBatchUpdates()
	_, _, err = PrepareEpayRefund(901, order.Id, "merchant", nil)
	require.Error(t, err, "second node has not flushed")
	updateUserQuotaUsedQuotaAndRequestCount(901, -delta, 0, 0, true)
	_, _, err = PrepareEpayRefund(901, order.Id, "merchant", before)
	require.Error(t, err, "stale confirmation cannot reserve funds")
	after, _, err := PrepareEpayRefund(901, order.Id, "merchant", nil)
	require.NoError(t, err)
	assert.Equal(t, int64(38610), after.RefundCents) // (600 - 30*7) * 99%
	assert.Equal(t, before.RefundQuota-3*delta, after.RefundQuota)
	_, pending, err := PrepareEpayRefund(901, order.Id, "merchant", after)
	require.NoError(t, err)
	assert.Equal(t, RefundProcessing, pending.Status)
	assert.True(t, common.BatchUpdateEnabled)
}

func TestEpayRefundActivationWaitsForOldWalletBatches(t *testing.T) {
	truncateTables(t)
	insertUserForPaymentGuardTest(t, 901, 0)
	order := newEpayRefundOrder(t, "activation")
	original := common.BatchUpdateEnabled
	common.BatchUpdateEnabled = true
	t.Cleanup(func() { FlushBatchUpdates(); DisarmWalletGuards(); common.BatchUpdateEnabled = original })
	end, err := TrackWalletRequest(901)
	require.NoError(t, err)
	require.NoError(t, DecreaseUserQuota(901, common.QuotaFromFloat(common.QuotaPerUnit*10), false))
	require.False(t, ArmWalletGuards(), "previously unguarded request is still running")
	end()
	require.True(t, ArmWalletGuards())
	quote, _, err := PrepareEpayRefund(10, order.Id, "merchant", nil)
	require.NoError(t, err)
	assert.Equal(t, int64(52470), quote.RefundCents)
	require.NoError(t, DecreaseUserQuota(901, 1, false))
	_, _, err = PrepareEpayRefund(10, order.Id, "merchant", nil)
	require.ErrorContains(t, err, "待结算")
	require.True(t, FlushBatchUpdates())
}

func TestEpayRefundFailedBatchRetainsHold(t *testing.T) {
	truncateTables(t)
	insertUserForPaymentGuardTest(t, 901, 0)
	order := newEpayRefundOrder(t, "batch-failed")
	original := common.BatchUpdateEnabled
	common.BatchUpdateEnabled = true
	t.Cleanup(func() { FlushBatchUpdates(); DisarmWalletGuards(); common.BatchUpdateEnabled = original })
	require.True(t, ArmWalletGuards())
	require.NoError(t, DecreaseUserQuota(901, 100, false))
	const name = "test:reject_wallet_batch"
	require.NoError(t, DB.Callback().Update().Before("gorm:update").Register(name, func(tx *gorm.DB) {
		tx.AddError(errors.New("simulated batch write failure"))
	}))
	ok := FlushBatchUpdates()
	require.NoError(t, DB.Callback().Update().Remove(name))
	require.False(t, ok)
	require.NoError(t, DecreaseUserQuota(901, 20, false))
	require.True(t, FlushBatchUpdates())
	_, _, err := PrepareEpayRefund(10, order.Id, "merchant", nil)
	require.ErrorContains(t, err, "待结算")
}
