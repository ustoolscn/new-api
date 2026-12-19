package controller

import (
	"bytes"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestHomeActionsSettings(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.Option{}, &model.Log{}, &model.User{}))
	oldRedis := common.RedisEnabled
	common.RedisEnabled = false
	t.Cleanup(func() { common.RedisEnabled = oldRedis })
	oldDB, oldLogs, options, master := model.DB, model.LOG_DB, common.OptionMap, common.IsMasterNode
	model.DB, model.LOG_DB, common.IsMasterNode = db, db, false
	t.Cleanup(func() {
		model.DB, model.LOG_DB, common.OptionMap, common.IsMasterNode = oldDB, oldLogs, options, master
	})
	model.InitOptionMap()
	status := buildStatusResponse()["data"].(gin.H)
	assert.Equal(t, "whale", status["home_page_style"])
	for _, field := range []string{"home_download_url", "home_qq_group", "home_qq_invite_url"} {
		assert.Equal(t, "", status[field], field)
	}
	var count int64
	require.NoError(t, db.Model(&model.Option{}).Count(&count).Error)
	assert.Zero(t, count)

	for _, tc := range []struct {
		key, field, input, want string
		ok                      bool
	}{
		{"HomePageStyle", "home_page_style", "standard", "standard", true},
		{"HomePageStyle", "home_page_style", "bulls", "bulls", true},
		{"HomePageStyle", "home_page_style", "whale", "whale", true},
		{"HomePageStyle", "home_page_style", "standard", "standard", true},
		{"HomePageStyle", "home_page_style", "unknown", "standard", false},
		{"HomeDownloadURL", "home_download_url", " https://example.org/d?a=1 ", "https://example.org/d?a=1", true},
		{"HomeDownloadURL", "home_download_url", "javascript:alert(1)", "https://example.org/d?a=1", false},
		{"HomeQQInviteURL", "home_qq_invite_url", "https://qm.qq.com/q/demo", "https://qm.qq.com/q/demo", true},
		{"HomeQQInviteURL", "home_qq_invite_url", "https://evil@host.test", "https://qm.qq.com/q/demo", false},
		{"HomeQQGroup", "home_qq_group", " 123456 ", "123456", true},
		{"HomeQQGroup", "home_qq_group", "12abc", "123456", false},
		{"HomeQQGroup", "home_qq_group", "", "", true},
		{"HomeDownloadURL", "home_download_url", "", "", true},
	} {
		body, err := common.Marshal(OptionUpdateRequest{Key: tc.key, Value: tc.input})
		require.NoError(t, err)
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Request = httptest.NewRequest("PUT", "/api/option/", bytes.NewReader(body))
		UpdateOption(c)
		var response struct{ Success bool }
		require.NoError(t, common.Unmarshal(w.Body.Bytes(), &response))
		assert.Equal(t, tc.ok, response.Success, tc.key)
		assert.Equal(t, tc.want, buildStatusResponse()["data"].(gin.H)[tc.field])
		var saved model.Option
		require.NoError(t, db.First(&saved, &model.Option{Key: tc.key}).Error)
		assert.Equal(t, tc.want, saved.Value)
	}
	model.InitOptionMap()
	status = buildStatusResponse()["data"].(gin.H)
	assert.Equal(t, "standard", status["home_page_style"])
	assert.Equal(t, "", status["home_download_url"])
	assert.Equal(t, "", status["home_qq_group"])
	assert.Equal(t, "https://qm.qq.com/q/demo", status["home_qq_invite_url"])
}
