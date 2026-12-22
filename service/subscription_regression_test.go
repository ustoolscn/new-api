package service

import (
	"context"
	"net/http"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/alicebob/miniredis/v2"
	"github.com/gin-gonic/gin"
	"github.com/go-redis/redis/v8"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const reviewID = 168

func reviewBilling(t *testing.T, group string, pre int, limits ...int64) (*BillingSession, *relaycommon.RelayInfo) {
	t.Helper()
	truncate(t)
	seedUser(t, reviewID, 500)
	seedChannel(t, reviewID)
	for i, limit := range limits {
		seedScopedSubscription(t, reviewID+i, reviewID, []string{"member"}, model.SubscriptionModelScopeAll, nil, []model.SubscriptionQuotaWindowRule{
			{Key: "total", Mode: "lifetime", Period: "lifetime", QuotaLimit: limit, RequestLimit: 1},
		}, 0, 0)
	}
	c, _ := gin.CreateTestContext(nil)
	info := &relaycommon.RelayInfo{UserId: reviewID, RequestId: "review", UsingGroup: group, OriginModelName: "gpt-5", IsPlayground: true}
	s, e := NewBillingSession(c, info, pre)
	require.Nil(t, e)
	return s, info
}

func reviewTask(t *testing.T, pre int, limits ...int64) *model.Task {
	t.Helper()
	s, info := reviewBilling(t, "member", pre, limits...)
	require.NoError(t, s.Settle(pre))
	task := makeTask(reviewID, reviewID, pre, 0, info.BillingSource, info.SubscriptionId)
	BindTaskFunding(task, info)
	task.Group = "member"
	require.NoError(t, task.Insert())
	return task
}

func TestReviewTaskReductionCountsRequest(t *testing.T) {
	task := reviewTask(t, 40, 100)
	RecalculateTaskQuota(context.Background(), task, 15, "review")
	var win model.UserSubscriptionWindow
	require.NoError(t, model.DB.Where("user_subscription_id = ?", reviewID).First(&win).Error)
	assert.Equal(t, int64(15), win.QuotaUsed)
	assert.Equal(t, int64(1), win.RequestUsed)
	next, err := model.PreConsumeUserSubscriptionsCascade("next", reviewID, "member", "gpt-5", "llm", 10)
	require.NoError(t, err)
	assert.Zero(t, next.TotalPreConsumed)
}

func TestReviewTaskIncreaseWallet(t *testing.T) {
	task := reviewTask(t, 40, 50)
	RecalculateTaskQuota(context.Background(), task, 80, "review")
	assert.Equal(t, 80, task.Quota)
	assert.Equal(t, 470, getUserQuota(t, reviewID))
	assert.Equal(t, int64(50), getSubscriptionUsed(t, reviewID))
}

func TestReviewTaskIncreaseMultiPlan(t *testing.T) {
	task := reviewTask(t, 40, 30, 100)
	require.Len(t, task.PrivateData.SubscriptionSplits, 2)
	RecalculateTaskQuota(context.Background(), task, 80, "review")
	assert.Equal(t, 80, task.Quota)
	assert.Equal(t, int64(50), getSubscriptionUsed(t, reviewID+1))
}

func TestReviewRetryFromWalletToSubscription(t *testing.T) {
	s, info := reviewBilling(t, "outside", 30, 100)
	info.UsingGroup = "member"
	require.NoError(t, s.Settle(30))
	assert.Equal(t, int64(30), getSubscriptionUsed(t, reviewID))
	assert.Equal(t, 500, getUserQuota(t, reviewID))
}

func TestReviewRetryFromSubscriptionToWallet(t *testing.T) {
	s, info := reviewBilling(t, "member", 30, 100)
	info.UsingGroup = "outside"
	require.NoError(t, s.Settle(30))
	assert.Zero(t, getSubscriptionUsed(t, reviewID))
	assert.Equal(t, 470, getUserQuota(t, reviewID))
	assert.Empty(t, info.SubscriptionAllocations)
	task := makeTask(reviewID, reviewID, 30, 0, info.BillingSource, info.SubscriptionId)
	BindTaskFunding(task, info)
	RefundTaskQuota(context.Background(), task, "upstream failed")
	assert.Equal(t, 500, getUserQuota(t, reviewID))
}

func TestReviewSecondSubscriptionLimit(t *testing.T) {
	s, _ := reviewBilling(t, "member", 30, 30, 100)
	require.NoError(t, s.Settle(30))
	require.NoError(t, model.DB.Model(&model.UserSubscription{}).Where("id = ?", reviewID).Update("max_concurrency", 5).Error)
	require.NoError(t, model.DB.Model(&model.UserSubscription{}).Where("id = ?", reviewID+1).Update("max_concurrency", 1).Error)
	require.NoError(t, model.DB.Model(&model.UserSubscriptionWindow{}).Where("user_subscription_id = ?", reviewID+1).Update("request_limit", 0).Error)
	c, _ := gin.CreateTestContext(nil)
	info := &relaycommon.RelayInfo{UserId: reviewID, RequestId: "next-1", UsingGroup: "member", OriginModelName: "gpt-5", IsPlayground: true}
	s2, e := NewBillingSession(c, info, 10)
	require.Nil(t, e)
	defer s2.Settle(10)
	require.Equal(t, reviewID+1, info.SubscriptionId)
	info2 := &relaycommon.RelayInfo{UserId: reviewID, RequestId: "next-2", UsingGroup: "member", OriginModelName: "gpt-5", IsPlayground: true}
	s3, e := NewBillingSession(c, info2, 10)
	if s3 != nil {
		defer s3.Settle(10)
		t.Logf("second session charged plan %d, amount %v", info2.SubscriptionId, info2.SubscriptionPreConsumed)
	}
	require.NotNil(t, e)
	assert.Equal(t, http.StatusTooManyRequests, e.StatusCode)
	assert.Equal(t, int64(10), getSubscriptionUsed(t, reviewID+1))
}

func TestReviewZeroPrechargeWithExhaustedPlan(t *testing.T) {
	s, _ := reviewBilling(t, "member", 30, 30)
	require.NoError(t, s.Settle(30))
	require.NoError(t, model.DB.Model(&model.User{}).Where("id = ?", reviewID).Update("quota", 0).Error)
	c, _ := gin.CreateTestContext(nil)
	info := &relaycommon.RelayInfo{UserId: reviewID, RequestId: "rounded", UsingGroup: "member", OriginModelName: "gpt-5", IsPlayground: true}
	apiErr := PreConsumeBilling(c, 0, info)
	if apiErr == nil {
		require.NoError(t, info.Billing.Settle(10))
	}
	assert.NotNil(t, apiErr)
	assert.Zero(t, getUserQuota(t, reviewID))
}

func TestReviewTaskIncreaseWithTwoWindows(t *testing.T) {
	truncate(t)
	seedUser(t, reviewID, 500)
	seedChannel(t, reviewID)
	seedScopedSubscription(t, reviewID, reviewID, []string{"member"}, model.SubscriptionModelScopeAll, nil, []model.SubscriptionQuotaWindowRule{
		{Key: "short", Mode: "rolling_on_use", Period: "hour", PeriodValue: 5, QuotaLimit: 50},
		{Key: "full", Mode: "lifetime", Period: "lifetime", QuotaLimit: 100},
	}, 0, 0)
	c, _ := gin.CreateTestContext(nil)
	info := &relaycommon.RelayInfo{UserId: reviewID, RequestId: "review", UsingGroup: "member", OriginModelName: "gpt-5", IsPlayground: true}
	s, e := NewBillingSession(c, info, 40)
	require.Nil(t, e)
	require.NoError(t, s.Settle(40))
	task := makeTask(reviewID, reviewID, 40, 0, info.BillingSource, info.SubscriptionId)
	BindTaskFunding(task, info)
	task.Group = "member"
	require.NoError(t, task.Insert())
	from := task.Status
	task.Status = model.TaskStatusSuccess
	won, err := persistTaskTransition(task, from, func() { RecalculateTaskQuota(context.Background(), task, 80, "review") })
	require.NoError(t, err)
	require.True(t, won)
	require.Equal(t, 80, task.Quota)
	var windows []model.UserSubscriptionWindow
	require.NoError(t, model.DB.Order("id asc").Find(&windows).Error)
	require.Len(t, windows, 2)
	assert.Equal(t, int64(50), windows[0].QuotaUsed)
	assert.Equal(t, int64(50), windows[1].QuotaUsed)
	assert.Equal(t, 470, getUserQuota(t, reviewID))
	var stored model.Task
	require.NoError(t, model.DB.First(&stored, task.ID).Error)
	assert.Equal(t, 80, stored.Quota)
	assert.Equal(t, BillingSourceHybrid, stored.PrivateData.BillingSource)
	assert.EqualValues(t, 50, stored.PrivateData.SubscriptionPaidQuota)
	require.Len(t, stored.PrivateData.SubscriptionSplits, 1)
	assert.EqualValues(t, 50, stored.PrivateData.SubscriptionSplits[0].PaidQuota)
	RefundTaskQuota(context.Background(), &stored, "reverse adjusted payment")
	assert.Equal(t, 500, getUserQuota(t, reviewID))
	assert.Zero(t, getSubscriptionUsed(t, reviewID))
}

func TestSubscriptionTaskAddsAndReversesAnotherPlan(t *testing.T) {
	task := reviewTask(t, 10, 30, 40)
	RecalculateTaskQuota(context.Background(), task, 80, "increase")
	require.Len(t, task.PrivateData.SubscriptionSplits, 2)
	assert.EqualValues(t, 30, getSubscriptionUsed(t, reviewID))
	assert.EqualValues(t, 40, getSubscriptionUsed(t, reviewID+1))
	assert.Equal(t, 490, getUserQuota(t, reviewID))
	RecalculateTaskQuota(context.Background(), task, 20, "decrease")
	assert.Equal(t, 500, getUserQuota(t, reviewID))
	require.Len(t, task.PrivateData.SubscriptionSplits, 1)
	assert.EqualValues(t, 20, task.PrivateData.SubscriptionPaidQuota)
	assert.Equal(t, BillingSourceSubscription, task.PrivateData.BillingSource)
	var windows []model.UserSubscriptionWindow
	require.NoError(t, model.DB.Order("user_subscription_id").Find(&windows).Error)
	require.Len(t, windows, 2)
	assert.EqualValues(t, 20, windows[0].QuotaUsed)
	assert.EqualValues(t, 1, windows[0].RequestUsed)
	assert.Zero(t, windows[1].QuotaUsed)
	assert.Zero(t, windows[1].RequestUsed)
}

func TestSubscriptionLegacyTaskIncreaseFallsBackToWallet(t *testing.T) {
	truncate(t)
	seedUser(t, reviewID, 500)
	seedChannel(t, reviewID)
	seedSubscription(t, reviewID, reviewID, 50, 40)
	task := makeTask(reviewID, reviewID, 40, 0, BillingSourceSubscription, reviewID)
	require.NoError(t, task.Insert())
	RecalculateTaskQuota(context.Background(), task, 80, "legacy task")
	require.Equal(t, 80, task.Quota)
	assert.EqualValues(t, 50, getSubscriptionUsed(t, reviewID))
	assert.Equal(t, 470, getUserQuota(t, reviewID))
	RefundTaskQuota(context.Background(), task, "reverse legacy payment")
	assert.Equal(t, 500, getUserQuota(t, reviewID))
	assert.Zero(t, getSubscriptionUsed(t, reviewID))
}

func TestSubscriptionStaleTaskAdjustmentRollsBack(t *testing.T) {
	task := reviewTask(t, 40, 50)
	stale := *task
	RecalculateTaskQuota(context.Background(), task, 45, "first")
	require.Error(t, taskAdjustFunding(&stale, 40))
	assert.Equal(t, 500, getUserQuota(t, reviewID))
	assert.EqualValues(t, 45, getSubscriptionUsed(t, reviewID))
	assert.EqualValues(t, 40, stale.PrivateData.SubscriptionSplits[0].PaidQuota)
}

func TestSubscriptionRetryRebindsBeforeDispatch(t *testing.T) {
	s, info := reviewBilling(t, "member", 60, 30)
	require.Equal(t, 470, getUserQuota(t, reviewID))
	info.UsingGroup = "outside"
	require.Nil(t, s.RebindGroup())
	assert.Empty(t, info.SubscriptionAllocations)
	assert.Equal(t, 440, getUserQuota(t, reviewID))
	info.UsingGroup = "member"
	require.Nil(t, s.RebindGroup())
	require.NoError(t, s.Settle(20))
	require.Len(t, info.SubscriptionAllocations, 1)
	assert.EqualValues(t, 20, info.SubscriptionAllocations[0].Consumed)
	assert.EqualValues(t, 20, getSubscriptionUsed(t, reviewID))
	assert.Equal(t, 500, getUserQuota(t, reviewID))
}

func TestSubscriptionCascadeRejectsBusySecondContributor(t *testing.T) {
	truncate(t)
	seedUser(t, reviewID, 500)
	seedScopedSubscription(t, reviewID, reviewID, []string{"member"}, model.SubscriptionModelScopeAll, nil,
		[]model.SubscriptionQuotaWindowRule{{Key: "a", Mode: "lifetime", Period: "lifetime", QuotaLimit: 30}}, 1, 0)
	seedScopedSubscription(t, reviewID+1, reviewID, []string{"member", "shared"}, model.SubscriptionModelScopeAll, nil,
		[]model.SubscriptionQuotaWindowRule{{Key: "b", Mode: "lifetime", Period: "lifetime", QuotaLimit: 100}}, 1, 0)
	c, _ := gin.CreateTestContext(nil)
	busy, apiErr := NewBillingSession(c, &relaycommon.RelayInfo{RequestId: "busy", UserId: reviewID, UsingGroup: "shared", IsPlayground: true}, 10)
	require.Nil(t, apiErr)
	defer busy.Settle(10)
	info := &relaycommon.RelayInfo{RequestId: "needs-both", UserId: reviewID, UsingGroup: "member", IsPlayground: true}
	_, apiErr = NewBillingSession(c, info, 40)
	require.NotNil(t, apiErr)
	assert.Equal(t, http.StatusTooManyRequests, apiErr.StatusCode)
	assert.Zero(t, getSubscriptionUsed(t, reviewID))
	assert.EqualValues(t, 10, getSubscriptionUsed(t, reviewID+1))
	require.NoError(t, busy.Settle(10))
	retry, apiErr := NewBillingSession(c, info, 40)
	require.Nil(t, apiErr)
	require.NoError(t, retry.Settle(40))
	assert.Len(t, info.SubscriptionAllocations, 2)
	assert.EqualValues(t, 30, getSubscriptionUsed(t, reviewID))
	assert.EqualValues(t, 20, getSubscriptionUsed(t, reviewID+1))
}

func TestSubscriptionAdmissionRollsBackOtherContributors(t *testing.T) {
	originalRedis, originalDB := common.RedisEnabled, common.RDB
	server := miniredis.RunT(t)
	client := redis.NewClient(&redis.Options{Addr: server.Addr(), MaxRetries: -1})
	common.RedisEnabled, common.RDB = true, client
	t.Cleanup(func() {
		common.RedisEnabled, common.RDB = originalRedis, originalDB
		_ = client.Close()
	})
	subs := []model.UserSubscription{
		{Id: 411, MaxConcurrency: 1, RpmLimit: 1},
		{Id: 412, MaxConcurrency: 1},
	}
	holder := subscriptionLimits{requestID: "holder"}
	require.NoError(t, holder.admit(subs[1:]))
	defer holder.release()
	request := subscriptionLimits{requestID: "both"}
	defer request.release()
	require.Error(t, request.admit(subs))
	holder.release()
	// A denied request must leave both the concurrency and the RPM slot free.
	require.NoError(t, request.admit(subs))
	require.NoError(t, request.admit(subs))
	request.release()
	next := subscriptionLimits{requestID: "rpm-blocked"}
	defer next.release()
	require.Error(t, next.admit(subs[:1]))
}
