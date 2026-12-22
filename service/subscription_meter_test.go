package service

import (
	"context"
	"math"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const meterUser = 921

func issueMeteredPlan(t *testing.T, unit string, limit int64) model.UserSubscription {
	t.Helper()
	plan := &model.SubscriptionPlan{
		Title: unit, BillingUnit: unit, DurationUnit: "month", DurationValue: 1,
		AllowedGroups: []string{"eligible"}, ModelScopeMode: "allowlist", ModelRules: []string{"test-*"},
		QuotaWindows: []model.SubscriptionQuotaWindowRule{
			{Key: "total", Mode: "lifetime", Period: "lifetime", QuotaLimit: limit},
			{Key: "day", Mode: "calendar", Period: "day", QuotaLimit: limit},
		},
	}
	require.NoError(t, model.DB.Create(plan).Error)
	model.InvalidateSubscriptionPlanCache(plan.Id)
	t.Cleanup(func() { model.InvalidateSubscriptionPlanCache(plan.Id) })
	_, err := model.AdminBindSubscription(meterUser, plan.Id, "")
	require.NoError(t, err)
	var sub model.UserSubscription
	require.NoError(t, model.DB.Where("plan_id = ?", plan.Id).First(&sub).Error)
	require.Equal(t, unit, sub.BillingUnit)
	return sub
}

func meteredRequest(id string) *relaycommon.RelayInfo {
	return &relaycommon.RelayInfo{
		UserId: meterUser, RequestId: id, UsingGroup: "eligible", OriginModelName: "test-model", IsPlayground: true,
		RelayFormat: types.RelayFormatOpenAI, ChannelMeta: &relaycommon.ChannelMeta{ChannelId: meterUser},
		PriceData: types.PriceData{ModelRatio: 3, CompletionRatio: 5, CacheRatio: 0.1, GroupRatioInfo: types.GroupRatioInfo{GroupRatio: 2}},
		StartTime: time.Now(),
	}
}

func TestSubscriptionRequestPackCountsOncePerSuccess(t *testing.T) {
	truncate(t)
	seedUser(t, meterUser, 0)
	sub := issueMeteredPlan(t, model.SubscriptionUnitRequests, 500)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	for i, id := range []string{"stream", "short"} {
		info := meteredRequest(id)
		info.IsStream = i == 0
		s, apiErr := NewBillingSession(c, info, 35000)
		require.Nil(t, apiErr)
		require.NoError(t, s.Reserve(50000))
		require.NoError(t, s.Settle([]int{90000, 2}[i]))
		require.NoError(t, s.Settle(12345))
		s.Refund(c)
		assert.Equal(t, BillingSourceSubscription, info.BillingSource)
		assert.EqualValues(t, i+1, getSubscriptionUsed(t, sub.Id))
		other := map[string]any{}
		appendBillingInfo(info, other)
		assert.Equal(t, "requests", other["subscription_billing_unit"])
		assert.EqualValues(t, 1, other["subscription_consumed"])
		assert.EqualValues(t, 499-i, other["subscription_remain"])
	}
	var windows []model.UserSubscriptionWindow
	require.NoError(t, model.DB.Where("user_subscription_id = ?", sub.Id).Find(&windows).Error)
	require.Len(t, windows, 2)
	for _, w := range windows {
		assert.EqualValues(t, 2, w.RequestUsed)
		assert.EqualValues(t, 2, w.QuotaUsed)
	}
	assert.Zero(t, getUserQuota(t, meterUser))
}

func TestSubscriptionRequestFailureRetryAndExhaustion(t *testing.T) {
	truncate(t)
	seedUser(t, meterUser, 100)
	sub := issueMeteredPlan(t, model.SubscriptionUnitRequests, 1)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	failed, apiErr := NewBillingSession(c, meteredRequest("failed"), 300)
	require.Nil(t, apiErr)
	require.NoError(t, failed.funding.Refund())
	require.NoError(t, failed.funding.Refund())
	assert.Zero(t, getSubscriptionUsed(t, sub.Id))

	info := meteredRequest("retry")
	s, apiErr := NewBillingSession(c, info, 30)
	require.Nil(t, apiErr)
	info.UsingGroup = "outside"
	require.Nil(t, s.RebindGroup())
	assert.Zero(t, getSubscriptionUsed(t, sub.Id))
	assert.Equal(t, 70, getUserQuota(t, meterUser))
	info.UsingGroup = "eligible"
	require.Nil(t, s.RebindGroup())
	require.NoError(t, s.Settle(1000))
	assert.Equal(t, 100, getUserQuota(t, meterUser))
	assert.EqualValues(t, 1, getSubscriptionUsed(t, sub.Id))

	next := meteredRequest("overflow")
	s, apiErr = NewBillingSession(c, next, 50)
	require.Nil(t, apiErr)
	require.NoError(t, s.Settle(15))
	assert.Equal(t, BillingSourceWallet, next.BillingSource)
	assert.Equal(t, 85, getUserQuota(t, meterUser))
	assert.EqualValues(t, 1, getSubscriptionUsed(t, sub.Id))
}

func TestSubscriptionTokenPackCountsInclusiveInputOnce(t *testing.T) {
	truncate(t)
	seedUser(t, meterUser, 0)
	seedChannel(t, meterUser)
	sub := issueMeteredPlan(t, model.SubscriptionUnitTokens, 1000000)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest("POST", "/v1/chat/completions", nil)
	openAI := &dto.Usage{PromptTokens: 8000, CompletionTokens: 2000}
	openAI.PromptTokensDetails.CachedTokens = 5000
	openAI.PromptTokensDetails.CachedCreationTokens = 1000
	openAI.CompletionTokenDetails.ReasoningTokens = 500
	claude := &dto.Usage{BillingUsage: dto.NewClaudeMessagesBillingUsage(&dto.ClaudeUsage{
		InputTokens: 2000, CacheReadInputTokens: 5000, CacheCreationInputTokens: 1000, OutputTokens: 2000,
		CacheCreation: &dto.ClaudeCacheCreationUsage{Ephemeral5mInputTokens: 600, Ephemeral1hInputTokens: 400},
	})}
	for _, tc := range []struct {
		id             string
		estimate, used int
		usage          *dto.Usage
	}{
		{"underestimate", 4000, 10000, openAI},
		{"overestimate", 30000, 20000, claude},
	} {
		info := meteredRequest(tc.id)
		info.SubscriptionEstimatedTokens = tc.estimate
		require.Nil(t, PreConsumeBilling(c, 70000, info))
		PostTextConsumeQuota(c, info, tc.usage, nil)
		assert.EqualValues(t, tc.used, getSubscriptionUsed(t, sub.Id))
		require.Len(t, info.SubscriptionAllocations, 1)
		assert.EqualValues(t, 10000, info.SubscriptionAllocations[0].Consumed)
		assert.Zero(t, getUserQuota(t, meterUser))
	}
}

func TestSubscriptionTokenOverflowProratesOnlyUncoveredShare(t *testing.T) {
	truncate(t)
	seedUser(t, meterUser, 500)
	money := issueMeteredPlan(t, model.SubscriptionUnitQuota, 30)
	first := issueMeteredPlan(t, model.SubscriptionUnitTokens, 20)
	second := issueMeteredPlan(t, model.SubscriptionUnitTokens, 10)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	info := meteredRequest("mixed")
	info.SubscriptionEstimatedTokens = 10
	s, apiErr := NewBillingSession(c, info, 50)
	require.Nil(t, apiErr)
	info.SubscriptionActualTokens = 100
	require.NoError(t, s.Settle(200))
	assert.EqualValues(t, 20, getSubscriptionUsed(t, first.Id))
	assert.EqualValues(t, 10, getSubscriptionUsed(t, second.Id))
	assert.EqualValues(t, 30, getSubscriptionUsed(t, money.Id))
	assert.Equal(t, 390, getUserQuota(t, meterUser))
	assert.EqualValues(t, 110, info.WalletQuotaDeducted)
	assert.Equal(t, BillingSourceHybrid, info.BillingSource)
	require.Len(t, info.SubscriptionAllocations, 3)
	assert.EqualValues(t, 40, info.SubscriptionAllocations[0].CoveredQuota)
	assert.EqualValues(t, 20, info.SubscriptionAllocations[1].CoveredQuota)
	other := map[string]any{}
	appendBillingInfo(info, other)
	assert.EqualValues(t, 10, other["subscription_pre_consumed"])
	assert.EqualValues(t, 20, other["subscription_post_delta"])
	assert.EqualValues(t, 30, other["subscription_consumed"])
	assert.EqualValues(t, 0, other["subscription_remain"])
}

func TestSubscriptionTokenReductionAndRequestPackPriority(t *testing.T) {
	truncate(t)
	seedUser(t, meterUser, 500)
	tokens := issueMeteredPlan(t, model.SubscriptionUnitTokens, 100)
	requests := issueMeteredPlan(t, model.SubscriptionUnitRequests, 1)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	info := meteredRequest("one")
	info.SubscriptionEstimatedTokens = 1000
	s, apiErr := NewBillingSession(c, info, 1000)
	require.Nil(t, apiErr)
	info.SubscriptionActualTokens = 1000
	require.NoError(t, s.Settle(2000))
	assert.EqualValues(t, 1, getSubscriptionUsed(t, requests.Id))
	assert.Zero(t, getSubscriptionUsed(t, tokens.Id))
	info = meteredRequest("two")
	info.SubscriptionEstimatedTokens = 200
	s, apiErr = NewBillingSession(c, info, 500)
	require.Nil(t, apiErr)
	assert.Equal(t, 250, getUserQuota(t, meterUser))
	info.SubscriptionActualTokens = 70
	require.NoError(t, s.Settle(500))
	assert.EqualValues(t, 70, getSubscriptionUsed(t, tokens.Id))
	assert.Equal(t, 500, getUserQuota(t, meterUser))
}

func TestSubscriptionRequestTaskRepriceAndFailure(t *testing.T) {
	truncate(t)
	seedUser(t, meterUser, 0)
	seedChannel(t, meterUser)
	sub := issueMeteredPlan(t, model.SubscriptionUnitRequests, 500)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	info := meteredRequest("video")
	info.TaskRelayInfo = &relaycommon.TaskRelayInfo{}
	session, apiErr := NewBillingSession(c, info, 30)
	require.Nil(t, apiErr)
	require.NoError(t, session.Settle(40))
	task := makeTask(meterUser, meterUser, 40, 0, "", 0)
	BindTaskFunding(task, info)
	require.NoError(t, task.Insert())
	RecalculateTaskQuota(context.Background(), task, 130, "duration")
	require.Equal(t, 130, task.Quota)
	assert.EqualValues(t, 1, getSubscriptionUsed(t, sub.Id))
	var stored model.Task
	require.NoError(t, model.DB.First(&stored, task.ID).Error)
	RefundTaskQuota(context.Background(), &stored, "failed")
	require.NoError(t, model.DB.First(&sub, sub.Id).Error)
	assert.Zero(t, sub.AmountUsed)
	assert.Zero(t, sub.LifetimeUsed)
	assert.Zero(t, getUserQuota(t, meterUser))
}

func TestSubscriptionTokenMeterSaturatesInvalidCounters(t *testing.T) {
	info := meteredRequest("large")
	usage := &dto.Usage{PromptTokens: math.MaxInt, CompletionTokens: math.MaxInt}
	meterTextSubscription(info, usage, textQuotaSummary{})
	assert.Equal(t, common.MaxQuota, info.SubscriptionActualTokens)
	require.NotNil(t, info.QuotaClamp)
}

func TestSubscriptionRealtimeReservesCumulativeUsageOnce(t *testing.T) {
	for _, unit := range []string{model.SubscriptionUnitTokens, model.SubscriptionUnitRequests} {
		t.Run(unit, func(t *testing.T) {
			truncate(t)
			seedUser(t, meterUser, 0)
			sub := issueMeteredPlan(t, unit, 500)
			ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
			info := meteredRequest("connection")
			require.Nil(t, PreConsumeBilling(ctx, 30, info))
			frame := &dto.RealtimeUsage{InputTokens: 20, OutputTokens: 10, TotalTokens: 30}
			frame.InputTokenDetails.TextTokens = 20
			frame.OutputTokenDetails.TextTokens = 10
			for i := 1; i <= 2; i++ {
				total := &dto.RealtimeUsage{InputTokens: 20 * i, OutputTokens: 10 * i, TotalTokens: 30 * i}
				total.InputTokenDetails.TextTokens = total.InputTokens
				total.OutputTokenDetails.TextTokens = total.OutputTokens
				require.NoError(t, PreWssConsumeQuota(ctx, info, frame, total))
				want := total.TotalTokens
				if unit == model.SubscriptionUnitRequests {
					want = 1
				}
				assert.EqualValues(t, want, getSubscriptionUsed(t, sub.Id))
			}
			require.NoError(t, info.Billing.Settle(5000))
			assert.EqualValues(t, info.SubscriptionPreConsumed, getSubscriptionUsed(t, sub.Id))
			assert.Zero(t, getUserQuota(t, meterUser))
		})
	}
}
