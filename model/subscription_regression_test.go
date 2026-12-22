package model

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func reviewCreatePlan(t *testing.T, plan *SubscriptionPlan) int {
	t.Helper()
	truncateTables(t)
	const userID = 965
	insertUserForPaymentGuardTest(t, userID, 500000)
	plan.Title = "review"
	plan.Enabled = true
	plan.DurationUnit = SubscriptionDurationMonth
	plan.DurationValue = 1
	require.NoError(t, DB.Create(plan).Error)
	InvalidateSubscriptionPlanCache(plan.Id)
	InvalidateUserSubscriptionGroupCache(userID)
	t.Cleanup(func() {
		InvalidateSubscriptionPlanCache(plan.Id)
		InvalidateUserSubscriptionGroupCache(userID)
	})
	return userID
}

func TestReviewExplicitGrantOff(t *testing.T) {
	p := &SubscriptionPlan{AllowedGroups: []string{"private-group"}, GrantGroupAccess: common.GetPointer(false), TotalAmount: 1000}
	id := reviewCreatePlan(t, p)
	require.NoError(t, PurchaseSubscriptionWithBalance(id, p.Id))
	var sub UserSubscription
	require.NoError(t, DB.Where("user_id = ?", id).First(&sub).Error)
	assert.False(t, sub.GrantGroupAccess)
	groups, err := GetUserSubscriptionGrantedGroups(id)
	require.NoError(t, err)
	assert.Empty(t, groups)
}

func TestReviewNoEnabledOption(t *testing.T) {
	p := &SubscriptionPlan{BillingOptions: []SubscriptionBillingOption{{Key: "withdrawn", PriceAmount: 0, DurationUnit: "month", DurationValue: 1, Enabled: false}}}
	id := reviewCreatePlan(t, p)
	require.Error(t, PurchaseSubscriptionWithBalanceWithOption(id, p.Id, "withdrawn"))
	assert.Error(t, PurchaseSubscriptionWithBalanceWithOption(id, p.Id, ""))
	_, err := AdminBindSubscriptionWithOption(id, p.Id, "", "")
	require.Error(t, err)
	var total int64
	require.NoError(t, DB.Model(&UserSubscription{}).Count(&total).Error)
	assert.Zero(t, total)
}

func TestReviewRenewalRestoresGroup(t *testing.T) {
	p := &SubscriptionPlan{UpgradeGroup: "vip", StackMode: SubscriptionStackModeExtend}
	id := reviewCreatePlan(t, p)
	old, err := getUserGroupByIdTx(nil, id)
	require.NoError(t, err)
	require.Equal(t, "default", old)
	require.NoError(t, PurchaseSubscriptionWithBalance(id, p.Id))
	require.NoError(t, PurchaseSubscriptionWithBalance(id, p.Id))
	now := GetDBTimestamp()
	require.NoError(t, DB.Model(&UserSubscription{}).Where("status = ?", SubscriptionStatusActive).Update("end_time", now-10).Error)
	require.NoError(t, DB.Model(&UserSubscription{}).Where("status = ?", SubscriptionStatusScheduled).Update("start_time", now-10).Error)
	n, err := ActivateDueScheduledSubscriptions(300)
	require.NoError(t, err)
	require.Equal(t, 1, n)
	_, err = ExpireDueSubscriptions(300)
	require.NoError(t, err)
	group, err := getUserGroupByIdTx(nil, id)
	require.NoError(t, err)
	require.Equal(t, "vip", group)
	require.NoError(t, DB.Model(&UserSubscription{}).Where("status = ?", SubscriptionStatusActive).Update("end_time", now-1).Error)
	n, err = ExpireDueSubscriptions(300)
	require.NoError(t, err)
	require.Equal(t, 1, n)
	group, err = getUserGroupByIdTx(nil, id)
	require.NoError(t, err)
	assert.Equal(t, old, group)
}

func TestReviewResetDoesNotRevisit(t *testing.T) {
	p := &SubscriptionPlan{QuotaWindows: []SubscriptionQuotaWindowRule{
		{Key: "short", Mode: "rolling_on_use", Period: "hour", PeriodValue: 1, QuotaLimit: 10},
		{Key: "long", Mode: "lifetime", Period: "lifetime", QuotaLimit: 100},
	}}
	id := reviewCreatePlan(t, p)
	require.NoError(t, PurchaseSubscriptionWithBalance(id, p.Id))
	_, err := PreConsumeUserSubscriptionsCascade("reset-t", id, "default", "gpt", "llm", 5)
	require.NoError(t, err)
	now := GetDBTimestamp()
	require.NoError(t, DB.Model(&UserSubscriptionWindow{}).Where("window_key = ?", "short").Update("window_end", now-1).Error)
	require.NoError(t, DB.Model(&UserSubscription{}).Where("user_id = ?", id).Update("next_reset_time", now-1).Error)
	n, err := ResetDueSubscriptionWindows(1)
	require.NoError(t, err)
	require.Equal(t, 1, n)
	var sub UserSubscription
	require.NoError(t, DB.Where("user_id = ?", id).First(&sub).Error)
	assert.Zero(t, sub.NextResetTime)
	for i := 0; i < 2; i++ {
		n, err = ResetDueSubscriptions(1)
		require.NoError(t, err)
		assert.Zero(t, n)
	}
}

func TestReviewExpiredWindowDoesNotBlockActive(t *testing.T) {
	p := &SubscriptionPlan{QuotaWindows: []SubscriptionQuotaWindowRule{{Key: "short", Mode: "rolling_on_use", Period: "hour", PeriodValue: 1, QuotaLimit: 10}}}
	id := reviewCreatePlan(t, p)
	require.NoError(t, PurchaseSubscriptionWithBalance(id, p.Id))
	_, err := PreConsumeUserSubscriptionsCascade("orphan-t", id, "default", "gpt", "llm", 5)
	require.NoError(t, err)
	now := GetDBTimestamp()
	require.NoError(t, DB.Model(&UserSubscriptionWindow{}).Where("window_key = ?", "short").Update("window_end", now-1).Error)
	expired := UserSubscription{UserId: id, PlanId: p.Id, Status: "expired", EndTime: now - 100}
	require.NoError(t, DB.Create(&expired).Error)
	require.NoError(t, DB.Create(&UserSubscriptionWindow{UserSubscriptionId: expired.Id, WindowKey: "old", Mode: "lifetime", WindowEnd: now - 100}).Error)
	n, err := ResetDueSubscriptionWindows(1)
	require.NoError(t, err)
	assert.Equal(t, 1, n)
	var w UserSubscriptionWindow
	require.NoError(t, DB.Where("window_key = ?", "short").First(&w).Error)
	assert.Zero(t, w.QuotaUsed)
}

func TestReviewPaidOrderAfterSecondCheckout(t *testing.T) {
	p := &SubscriptionPlan{PriceAmount: 20, MaxActivePerUser: 1}
	id := reviewCreatePlan(t, p)
	for _, trade := range []string{"checkA", "checkB"} {
		require.NoError(t, CheckUserPlanPurchaseLimitsTx(DB, id, p, GetDBTimestamp()))
		order := &SubscriptionOrder{UserId: id, PlanId: p.Id, TradeNo: trade, PaymentMethod: PaymentMethodStripe, PaymentProvider: PaymentProviderStripe, Money: 20, Status: common.TopUpStatusPending, DurationUnit: "month", DurationValue: 1}
		require.NoError(t, order.Insert())
	}
	require.NoError(t, CompleteStripeSubscriptionOrder("checkA", "{}", "2000", "usd"))
	err := CompleteStripeSubscriptionOrder("checkB", "{}", "2000", "usd")
	require.ErrorIs(t, err, ErrSubscriptionPaymentReview)
	order := GetSubscriptionOrderByTradeNo("checkB")
	require.NotNil(t, order)
	assert.Equal(t, SubscriptionOrderPaymentReview, order.Status)
	assert.NotEmpty(t, order.ReviewReason)
	assert.Zero(t, order.UserSubscriptionId)
	var count int64
	require.NoError(t, DB.Model(&UserSubscription{}).Where("user_id = ?", id).Count(&count).Error)
	assert.EqualValues(t, 1, count)
	require.NoError(t, DB.Model(&TopUp{}).Where("trade_no = ?", "checkB").Count(&count).Error)
	assert.Zero(t, count)
}

func TestSubscriptionPendingCheckoutReservesPurchaseSlot(t *testing.T) {
	for _, tc := range []struct {
		name             string
		active, lifetime int
	}{{"active", 1, 0}, {"lifetime", 0, 1}} {
		t.Run(tc.name, func(t *testing.T) {
			plan := &SubscriptionPlan{MaxActivePerUser: tc.active, MaxPurchasePerUser: tc.lifetime}
			id := reviewCreatePlan(t, plan)
			reserve := func(trade string) error {
				order := &SubscriptionOrder{UserId: id, PlanId: plan.Id, TradeNo: trade, Money: 20,
					PaymentMethod: PaymentMethodStripe, PaymentProvider: PaymentProviderStripe,
					BillingOptionKey: "default", DurationValue: 1, DurationUnit: SubscriptionDurationMonth,
					Status: common.TopUpStatusPending}
				return order.ReserveCheckout(plan)
			}
			require.NoError(t, reserve("first"))
			require.Error(t, reserve("second"))
			require.Error(t, PurchaseSubscriptionWithBalance(id, plan.Id))
			_, err := AdminBindSubscription(id, plan.Id, "")
			require.Error(t, err)
			require.NoError(t, ExpireSubscriptionOrder("first", PaymentProviderStripe))
			require.NoError(t, reserve("second"))
			require.NoError(t, DB.Model(&SubscriptionOrder{}).Where("trade_no = ?", "second").Update("create_time", GetDBTimestamp()-3600).Error)
			require.NoError(t, reserve("third"))
			require.NoError(t, CompleteStripeSubscriptionOrder("third", "{}", "2000", "USD"))
			require.ErrorIs(t, CompleteStripeSubscriptionOrder("second", "{}", "2000", "USD"), ErrSubscriptionPaymentReview)
			require.Error(t, reserve("fourth"))
		})
	}
}

func TestReviewAdminResetFixedWindow(t *testing.T) {
	p := &SubscriptionPlan{QuotaWindows: []SubscriptionQuotaWindowRule{{Key: "day", Mode: "fixed_interval", Period: "day", PeriodValue: 1, QuotaLimit: 100}}}
	id := reviewCreatePlan(t, p)
	require.NoError(t, PurchaseSubscriptionWithBalance(id, p.Id))
	var sub UserSubscription
	require.NoError(t, DB.Where("user_id = ?", id).First(&sub).Error)
	now := GetDBTimestamp()
	require.NoError(t, DB.Model(&sub).Update("start_time", now-12*3600).Error)
	_, err := AdminResetUserSubscriptionsByPlan(id, p.Id, true)
	require.NoError(t, err)
	res, err := PreConsumeUserSubscriptionsCascade("after-admin-reset", id, "default", "gpt", "llm", 100)
	require.NoError(t, err)
	require.Equal(t, int64(100), res.TotalPreConsumed)
	var w UserSubscriptionWindow
	require.NoError(t, DB.Where("user_subscription_id = ?", sub.Id).First(&w).Error)
	require.Equal(t, int64(86400), w.WindowEnd-w.WindowStart)
	next := ProjectWindowForDisplay(w, sub.StartTime, sub.EndTime, w.WindowEnd+1)
	assert.Zero(t, next.QuotaUsed)
	assert.Greater(t, next.WindowEnd, w.WindowEnd)
}
