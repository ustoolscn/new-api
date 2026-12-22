package model

import (
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestSubscriptionScopeMatchingAndSpecificity(t *testing.T) {
	assert.True(t, SubscriptionMatchesGroup(nil, "any-group"))
	assert.True(t, SubscriptionMatchesGroup([]string{"GPT特惠", "GPT优质"}, "GPT特惠"))
	assert.True(t, SubscriptionMatchesGroup([]string{"GPT特惠", "GPT优质"}, "GPT优质"))
	assert.False(t, SubscriptionMatchesGroup([]string{"GPT特惠", "GPT优质"}, "default"))

	// Wildcard allowlist & denylist + model type filtering
	assert.True(t, SubscriptionMatchesModel(SubscriptionModelScopeAllowlist, []string{"gpt-5*", "claude-sonnet-*"}, []string{"llm"}, "gpt-5-mini", "llm"))
	assert.False(t, SubscriptionMatchesModel(SubscriptionModelScopeAllowlist, []string{"gpt-5*", "claude-sonnet-*"}, []string{"llm"}, "gpt-4o", "llm"))
	assert.False(t, SubscriptionMatchesModel(SubscriptionModelScopeAllowlist, []string{"gpt-5*"}, []string{"llm"}, "gpt-5-video", "video"))
	assert.True(t, SubscriptionMatchesModel(SubscriptionModelScopeDenylist, []string{"o3-pro*"}, nil, "gpt-5", "llm"))
	assert.False(t, SubscriptionMatchesModel(SubscriptionModelScopeDenylist, []string{"o3-pro*"}, nil, "o3-pro-high", "llm"))

	assert.Equal(t, 3, SubscriptionScopeSpecificity([]string{"GPT特惠"}, SubscriptionModelScopeAllowlist, []string{"gpt-5*"}, nil))
	assert.Equal(t, 2, SubscriptionScopeSpecificity([]string{"GPT特惠"}, SubscriptionModelScopeAll, nil, nil))
	assert.Equal(t, 1, SubscriptionScopeSpecificity(nil, SubscriptionModelScopeAllowlist, []string{"gpt-5*"}, nil))
	assert.Equal(t, 0, SubscriptionScopeSpecificity(nil, SubscriptionModelScopeAll, nil, nil))
}

func TestSubscriptionMultiWindowRollingAndFixedReset(t *testing.T) {
	truncateTables(t)
	const userID = 960
	insertUserForPaymentGuardTest(t, userID, 100000)

	plan := &SubscriptionPlan{
		Title:        "Official Dual Window",
		Enabled:      true,
		PriceAmount:  20,
		DurationUnit: SubscriptionDurationMonth,
		DurationValue: 1,
		QuotaWindows: []SubscriptionQuotaWindowRule{
			{
				Key:             "5h",
				Label:           "每5小时",
				Mode:            SubscriptionWindowModeRollingOnUse,
				Period:          SubscriptionWindowPeriodHour,
				PeriodValue:     5,
				DurationSeconds: 5 * 3600,
				QuotaLimit:      100,
			},
			{
				Key:             "7d",
				Label:           "每周",
				Mode:            SubscriptionWindowModeFixedInterval,
				Period:          SubscriptionWindowPeriodWeek,
				PeriodValue:     1,
				DurationSeconds: 7 * 86400,
				QuotaLimit:      500,
			},
		},
		AllowedGroups:  []string{"GPT特惠", "GPT优质"},
		ModelScopeMode: SubscriptionModelScopeAllowlist,
		ModelRules:     []string{"gpt-5*"},
	}
	require.NoError(t, DB.Create(plan).Error)
	InvalidateSubscriptionPlanCache(plan.Id)
	t.Cleanup(func() { InvalidateSubscriptionPlanCache(plan.Id) })

	var sub *UserSubscription
	require.NoError(t, DB.Transaction(func(tx *gorm.DB) error {
		var err error
		sub, err = CreateUserSubscriptionFromPlanTx(tx, userID, plan, "order")
		return err
	}))

	// Initially the rolling_on_use window is idle (WindowStart==0, WindowEnd==0), while fixed_interval is initialized.
	var windows []UserSubscriptionWindow
	require.NoError(t, DB.Where("user_subscription_id = ?", sub.Id).Order("sort_order asc").Find(&windows).Error)
	require.Len(t, windows, 2)
	assert.Equal(t, int64(0), windows[0].WindowStart)
	assert.Equal(t, int64(0), windows[0].WindowEnd)
	assert.Greater(t, windows[1].WindowEnd, windows[1].WindowStart)

	// Non-matching group must not touch subscription at all.
	mismatch, err := PreConsumeUserSubscriptionsCascade("req-wrong-group", userID, "default", "gpt-5", "llm", 50)
	require.NoError(t, err)
	assert.Equal(t, int64(0), mismatch.TotalPreConsumed)
	assert.Equal(t, int64(50), mismatch.RemainingForWallet)
	assert.Equal(t, "scope_mismatch", mismatch.FallbackReason)

	// Non-matching model must not touch subscription at all.
	mismatchModel, err := PreConsumeUserSubscriptionsCascade("req-wrong-model", userID, "GPT特惠", "claude-opus-4", "llm", 50)
	require.NoError(t, err)
	assert.Equal(t, int64(0), mismatchModel.TotalPreConsumed)
	assert.Equal(t, int64(50), mismatchModel.RemainingForWallet)
	assert.Equal(t, "scope_mismatch", mismatchModel.FallbackReason)

	// Matching group + model activates the 5h rolling window and drains 60 from both windows.
	res1, err := PreConsumeUserSubscriptionsCascade("req-match-1", userID, "GPT特惠", "gpt-5-pro", "llm", 60)
	require.NoError(t, err)
	assert.Equal(t, int64(60), res1.TotalPreConsumed)
	assert.Equal(t, int64(0), res1.RemainingForWallet)

	require.NoError(t, DB.Where("user_subscription_id = ?", sub.Id).Order("sort_order asc").Find(&windows).Error)
	assert.Greater(t, windows[0].WindowStart, int64(0))
	assert.Equal(t, int64(60), windows[0].QuotaUsed)
	assert.Equal(t, int64(60), windows[1].QuotaUsed)

	// Next request needs 70: 5h window only has 40 left -> drains 40 to 0, leaves 30 for wallet!
	res2, err := PreConsumeUserSubscriptionsCascade("req-match-2", userID, "GPT优质", "gpt-5", "llm", 70)
	require.NoError(t, err)
	assert.Equal(t, int64(40), res2.TotalPreConsumed)
	assert.Equal(t, int64(30), res2.RemainingForWallet)

	require.NoError(t, DB.Where("user_subscription_id = ?", sub.Id).Order("sort_order asc").Find(&windows).Error)
	assert.Equal(t, int64(100), windows[0].QuotaUsed)
	assert.Equal(t, int64(100), windows[1].QuotaUsed)

	// Simulate 5h window expiry -> resets 5h window to 0 while keeping 7d window at 100!
	pastEnd := GetDBTimestamp() - 10
	require.NoError(t, DB.Model(&UserSubscriptionWindow{}).Where("id = ?", windows[0].Id).Update("window_end", pastEnd).Error)

	res3, err := PreConsumeUserSubscriptionsCascade("req-match-3", userID, "GPT特惠", "gpt-5", "llm", 50)
	require.NoError(t, err)
	assert.Equal(t, int64(50), res3.TotalPreConsumed)
	assert.Equal(t, int64(0), res3.RemainingForWallet)

	require.NoError(t, DB.Where("user_subscription_id = ?", sub.Id).Order("sort_order asc").Find(&windows).Error)
	assert.Equal(t, int64(50), windows[0].QuotaUsed)
	assert.Equal(t, int64(1), windows[0].UsageCycle)
	assert.Equal(t, int64(150), windows[1].QuotaUsed)
	assert.Equal(t, int64(0), windows[1].UsageCycle)
}

func TestSubscriptionRepurchaseQueuesAndActivates(t *testing.T) {
	truncateTables(t)
	oldQPU := common.QuotaPerUnit
	common.QuotaPerUnit = 1000
	t.Cleanup(func() { common.QuotaPerUnit = oldQPU })
	const userID = 961
	insertUserForPaymentGuardTest(t, userID, 500000)

	plan := &SubscriptionPlan{
		Title:     "Multi Cycle Plan",
		Enabled:   true,
		StackMode: SubscriptionStackModeExtend,
		BillingOptions: []SubscriptionBillingOption{
			{Key: "monthly", Label: "月付", PriceAmount: 20, DurationUnit: SubscriptionDurationMonth, DurationValue: 1, Enabled: true},
			{Key: "yearly", Label: "年付", PriceAmount: 192, DurationUnit: SubscriptionDurationYear, DurationValue: 1, Enabled: true},
		},
		AllowedGroups:    []string{"GPT特惠"},
		GrantGroupAccess: common.GetPointer(true),
		QuotaWindows: []SubscriptionQuotaWindowRule{
			{Key: "total", Mode: SubscriptionWindowModeLifetime, Period: SubscriptionWindowPeriodLifetime, QuotaLimit: 1000},
		},
	}
	require.NoError(t, DB.Create(plan).Error)
	InvalidateSubscriptionPlanCache(plan.Id)
	t.Cleanup(func() { InvalidateSubscriptionPlanCache(plan.Id) })

	// First purchase (monthly) -> active immediately
	require.NoError(t, PurchaseSubscriptionWithBalanceWithOption(userID, plan.Id, "monthly"))
	// Second purchase (yearly) -> queued (scheduled) starting at first end_time
	require.NoError(t, PurchaseSubscriptionWithBalanceWithOption(userID, plan.Id, "yearly"))

	var subs []UserSubscription
	require.NoError(t, DB.Where("user_id = ?", userID).Order("id asc").Find(&subs).Error)
	require.Len(t, subs, 2)
	assert.Equal(t, SubscriptionStatusActive, subs[0].Status)
	assert.Equal(t, "monthly", subs[0].BillingOptionKey)
	assert.Equal(t, SubscriptionStatusScheduled, subs[1].Status)
	assert.Equal(t, "yearly", subs[1].BillingOptionKey)
	assert.Equal(t, subs[0].EndTime, subs[1].StartTime)
	assert.Greater(t, subs[1].EndTime, subs[1].StartTime+300*86400)

	// Group access grant works without changing user's default group
	granted, err := GetUserSubscriptionGrantedGroups(userID)
	require.NoError(t, err)
	assert.Equal(t, []string{"GPT特惠"}, granted)

	// Simulate first subscription expired and second subscription start_time reached
	now := GetDBTimestamp()
	require.NoError(t, DB.Model(&subs[0]).Update("end_time", now-5).Error)
	require.NoError(t, DB.Model(&subs[1]).Updates(map[string]any{"start_time": now - 5, "end_time": now + 3600}).Error)

	activated, err := ActivateDueScheduledSubscriptions(50)
	require.NoError(t, err)
	assert.Equal(t, 1, activated)

	var updated UserSubscription
	require.NoError(t, DB.First(&updated, subs[1].Id).Error)
	assert.Equal(t, SubscriptionStatusActive, updated.Status)

	// Stats check
	statsMap, err := GetSubscriptionPlanStatsMap()
	require.NoError(t, err)
	st := statsMap[plan.Id]
	assert.Equal(t, int64(2), st.TotalOrders)
	assert.Greater(t, st.TotalRevenueUSD, 200.0)
	_ = time.Second
}
