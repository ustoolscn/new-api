package service

import (
	"net/http"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func seedScopedSubscription(t *testing.T, id, userID int, groups []string, modelMode string, modelRules []string, windows []model.SubscriptionQuotaWindowRule, maxConc, rpm int) {
	t.Helper()
	plan := &model.SubscriptionPlan{
		Id:               id,
		Title:            "Scoped Plan",
		PriceAmount:      20,
		Currency:         "USD",
		DurationUnit:     model.SubscriptionDurationMonth,
		DurationValue:    1,
		Enabled:          true,
		AllowedGroups:    groups,
		GrantGroupAccess: common.GetPointer(true),
		ModelScopeMode:   modelMode,
		ModelRules:       modelRules,
		QuotaWindows:     windows,
		MaxConcurrency:   maxConc,
		RpmLimit:         rpm,
	}
	require.NoError(t, model.DB.Create(plan).Error)
	model.InvalidateSubscriptionPlanCache(plan.Id)
	t.Cleanup(func() { model.InvalidateSubscriptionPlanCache(plan.Id) })

	now := time.Now().Unix()
	sub := &model.UserSubscription{
		Id:               id,
		UserId:           userID,
		PlanId:           id,
		Status:           model.SubscriptionStatusActive,
		StartTime:        now - 60,
		EndTime:          now + 30*86400,
		AllowedGroups:    groups,
		GrantGroupAccess: true,
		ModelScopeMode:   modelMode,
		ModelRules:       modelRules,
		MaxConcurrency:   maxConc,
		RpmLimit:         rpm,
	}
	require.NoError(t, model.DB.Create(sub).Error)
	_, err := model.InitSubscriptionWindowsTx(model.DB, sub, plan, now)
	require.NoError(t, err)
	model.InvalidateUserSubscriptionGroupCache(userID)
}

func TestHybridBilling_ScopeIsolationAndSplitRefundPriority(t *testing.T) {
	truncate(t)
	const userID = 101
	seedUser(t, userID, 500)
	seedScopedSubscription(
		t, 101, userID,
		[]string{"GPT特惠", "GPT优质"},
		model.SubscriptionModelScopeAllowlist,
		[]string{"gpt-5*"},
		[]model.SubscriptionQuotaWindowRule{
			{Key: "5h", Mode: model.SubscriptionWindowModeRollingOnUse, Period: model.SubscriptionWindowPeriodHour, PeriodValue: 5, DurationSeconds: 5 * 3600, QuotaLimit: 30},
			{Key: "7d", Mode: model.SubscriptionWindowModeFixedInterval, Period: model.SubscriptionWindowPeriodWeek, PeriodValue: 1, DurationSeconds: 7 * 86400, QuotaLimit: 200},
		},
		0, 0,
	)

	ginCtx, _ := gin.CreateTestContext(nil)

	// 1) Request outside allowed groups -> 100% wallet, subscription untouched
	outGroupInfo := &relaycommon.RelayInfo{
		RequestId:       "req-out-group",
		UserId:          userID,
		UsingGroup:      "default",
		OriginModelName: "gpt-5",
		IsPlayground:    true,
	}
	sOut, apiErr := NewBillingSession(ginCtx, outGroupInfo, 40)
	require.Nil(t, apiErr)
	require.NoError(t, sOut.Settle(40))
	assert.Equal(t, BillingSourceWallet, outGroupInfo.BillingSource)
	assert.Equal(t, "scope_mismatch", outGroupInfo.WalletFallbackReason)
	assert.Equal(t, 460, getUserQuota(t, userID))
	assert.Equal(t, int64(0), getSubscriptionUsed(t, 101))

	// 2) Request inside allowed group + model, preConsume=100, subscription only has 30 -> drains sub to 0 (30) + wallet 70!
	inInfo := &relaycommon.RelayInfo{
		RequestId:       "req-hybrid-settle-refund-wallet-first",
		UserId:          userID,
		UsingGroup:      "GPT特惠",
		OriginModelName: "gpt-5-mini",
		IsPlayground:    true,
	}
	sHybrid, apiErr := NewBillingSession(ginCtx, inInfo, 100)
	require.Nil(t, apiErr)
	assert.Equal(t, BillingSourceHybrid, inInfo.BillingSource)
	assert.Equal(t, int64(30), inInfo.SubscriptionPreConsumed)
	assert.Equal(t, int64(70), inInfo.WalletQuotaDeducted)
	assert.Equal(t, 390, getUserQuota(t, userID))
	assert.Equal(t, int64(30), getSubscriptionUsed(t, 101))

	// Actual spend is 50 (50 less than 100): must refund WALLET first (refund 50 -> wallet paid 20, sub stays 30)
	require.NoError(t, sHybrid.Settle(50))
	assert.Equal(t, BillingSourceHybrid, inInfo.BillingSource)
	assert.Equal(t, 440, getUserQuota(t, userID))
	assert.Equal(t, int64(20), inInfo.WalletQuotaDeducted)
	assert.Equal(t, int64(30), getSubscriptionUsed(t, 101))

	// 3) Now subscription 5h window is 0 -> next matching request falls back to wallet cleanly
	exhaustedInfo := &relaycommon.RelayInfo{
		RequestId:       "req-exhausted",
		UserId:          userID,
		UsingGroup:      "GPT优质",
		OriginModelName: "gpt-5",
		IsPlayground:    true,
	}
	sEx, apiErr := NewBillingSession(ginCtx, exhaustedInfo, 25)
	require.Nil(t, apiErr)
	require.NoError(t, sEx.Settle(25))
	assert.Equal(t, BillingSourceWallet, exhaustedInfo.BillingSource)
	assert.Equal(t, "window_exhausted", exhaustedInfo.WalletFallbackReason)
	assert.Equal(t, 415, getUserQuota(t, userID))
}

func TestHybridBilling_RefundRestoresBothSubscriptionAndWallet(t *testing.T) {
	truncate(t)
	const userID = 102
	seedUser(t, userID, 500)
	seedScopedSubscription(
		t, 102, userID,
		[]string{"GPT特惠"},
		model.SubscriptionModelScopeAll,
		nil,
		[]model.SubscriptionQuotaWindowRule{
			{Key: "5h", Mode: model.SubscriptionWindowModeRollingOnUse, Period: model.SubscriptionWindowPeriodHour, PeriodValue: 5, DurationSeconds: 5 * 3600, QuotaLimit: 40},
		},
		0, 0,
	)

	ginCtx, _ := gin.CreateTestContext(nil)
	info := &relaycommon.RelayInfo{
		RequestId:       "req-hybrid-settle-below-sub",
		UserId:          userID,
		UsingGroup:      "GPT特惠",
		OriginModelName: "gpt-5",
		IsPlayground:    true,
	}
	// Pre-consume 100 -> 40 sub + 60 wallet
	session, apiErr := NewBillingSession(ginCtx, info, 100)
	require.Nil(t, apiErr)
	assert.Equal(t, 440, getUserQuota(t, userID))
	assert.Equal(t, int64(40), getSubscriptionUsed(t, 102))

	// Actual spend is only 15 -> wallet gets FULL 60 back, subscription gets 25 back (stays at 15)
	require.NoError(t, session.Settle(15))
	assert.Equal(t, BillingSourceSubscription, info.BillingSource)
	assert.Equal(t, 500, getUserQuota(t, userID))
	assert.Equal(t, int64(15), getSubscriptionUsed(t, 102))

	var win model.UserSubscriptionWindow
	require.NoError(t, model.DB.Where("user_subscription_id = ? AND window_key = ?", 102, "5h").First(&win).Error)
	assert.Equal(t, int64(15), win.QuotaUsed)
}

func TestSubscriptionRateLimit_MaxConcurrency(t *testing.T) {
	truncate(t)
	const userID = 103
	seedUser(t, userID, 500)
	seedScopedSubscription(
		t, 103, userID,
		[]string{"GPT特惠"},
		model.SubscriptionModelScopeAll,
		nil,
		[]model.SubscriptionQuotaWindowRule{
			{Key: "total", Mode: model.SubscriptionWindowModeLifetime, Period: model.SubscriptionWindowPeriodLifetime, QuotaLimit: 500},
		},
		1, 0, // max_concurrency = 1
	)

	ginCtx, _ := gin.CreateTestContext(nil)
	info1 := &relaycommon.RelayInfo{RequestId: "conc-1", UserId: userID, UsingGroup: "GPT特惠", OriginModelName: "gpt-5", IsPlayground: true}
	s1, err1 := NewBillingSession(ginCtx, info1, 10)
	require.Nil(t, err1)

	// Second concurrent request must be blocked with 429
	info2 := &relaycommon.RelayInfo{RequestId: "conc-2", UserId: userID, UsingGroup: "GPT特惠", OriginModelName: "gpt-5", IsPlayground: true}
	_, err2 := NewBillingSession(ginCtx, info2, 10)
	require.NotNil(t, err2)
	assert.Equal(t, http.StatusTooManyRequests, err2.StatusCode)

	// Settling first request releases the concurrency slot
	require.NoError(t, s1.Settle(10))
	s3, err3 := NewBillingSession(ginCtx, info2, 10)
	require.Nil(t, err3)
	require.NoError(t, s3.Settle(10))
}
