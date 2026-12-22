package relay

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	appconstant "github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestReviewAutoGroupOnNextWebSocketTurn(t *testing.T) {
	db, err := openInMemoryTestDBForWS(t)
	require.NoError(t, err)
	oldDB, oldLog := model.DB, model.LOG_DB
	oldGroups, oldRatios := setting.AutoGroups2JsonString(), ratio_setting.GroupRatio2JSONString()
	t.Cleanup(func() {
		model.DB, model.LOG_DB = oldDB, oldLog
		_ = setting.UpdateAutoGroupsByJsonString(oldGroups)
		_ = ratio_setting.UpdateGroupRatioByJSONString(oldRatios)
		model.InvalidateUserSubscriptionGroupCache(611)
	})
	model.DB, model.LOG_DB = db, db
	require.NoError(t, setting.UpdateAutoGroupsByJsonString("[\"member\"]"))
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString("{\"default\":1,\"member\":1}"))
	seedTestUserAndToken(t)
	settingText := "{\"responses_websocket_mode\":\"passthrough\"}"
	url := "https://upstream.example"
	ch := &model.Channel{Type: appconstant.ChannelTypeOpenAI, Key: "k", Status: common.ChannelStatusEnabled, Name: "review", Models: "gpt-5.4", Group: "member", BaseURL: &url, Setting: &settingText}
	require.NoError(t, db.Create(ch).Error)
	require.NoError(t, db.Create(&model.Ability{Group: "member", Model: "gpt-5.4", ChannelId: ch.Id, Enabled: true}).Error)
	model.InitChannelCache()
	now := model.GetDBTimestamp()
	require.NoError(t, db.Create(&model.User{Id: 611, Username: "memberuser", AffCode: "review", Group: "default", Quota: 50000}).Error)
	require.NoError(t, db.Create(&model.UserSubscription{UserId: 611, PlanId: 5, Status: "active", StartTime: now - 10, EndTime: now + 3600, GrantGroupAccess: true, AllowedGroups: []string{"member"}}).Error)
	model.InvalidateUserSubscriptionGroupCache(611)
	c, _ := gin.CreateTestContext(nil)
	c.Set("id", 611)
	common.SetContextKey(c, appconstant.ContextKeyUserGroup, "default")
	common.SetContextKey(c, appconstant.ContextKeyUsingGroup, "auto")
	require.NotContains(t, service.GetUserAutoGroup("default"), "member")
	require.Contains(t, service.GetUserAutoGroupForUser(611, "default"), "member")
	require.True(t, model.IsChannelEnabledForGroupModel("member", "gpt-5.4", ch.Id))
	selected, g, err := service.CacheGetRandomSatisfiedChannel(&service.RetryParam{Ctx: c, TokenGroup: "auto", ModelName: "gpt-5.4", RequestPath: "/v1/responses", Retry: common.GetPointer(0)})
	require.NoError(t, err)
	require.NotNil(t, selected)
	require.Equal(t, "member", g)
	s := &responsesWSSession{lockedChannelID: selected.Id, lockedKey: selected.Key, lockedGroup: g, lockedContext: map[appconstant.ContextKey]any{appconstant.ContextKeyChannelBaseUrl: ch.GetBaseURL()}}
	e := s.restoreLockedChannelContext(c, "gpt-5.4")
	if e != nil {
		t.Logf("HTTP %d: %v", e.StatusCode, e)
	}
	assert.Nil(t, e)
}
