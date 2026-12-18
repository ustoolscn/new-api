package controller

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestGroupRoutingStreamProbe(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.GroupRoute{}))
	redis := common.RedisEnabled
	common.RedisEnabled = false
	t.Cleanup(func() { common.RedisEnabled = redis })
	oldDB, logs, timeout := model.DB, common.LogConsumeEnabled, constant.StreamingTimeout
	t.Cleanup(func() { model.DB, common.LogConsumeEnabled, constant.StreamingTimeout = oldDB, logs, timeout })
	model.DB, common.LogConsumeEnabled, constant.StreamingTimeout = db, false, 10
	user := model.User{Username: "root", Role: common.RoleRootUser, Group: "default"}
	require.NoError(t, db.Create(&user).Error)
	service.InitHttpClient()
	ratio_setting.InitRatioSettings()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "/v1/chat/completions", r.URL.Path)
		body, err := io.ReadAll(r.Body)
		assert.NoError(t, err)
		var req struct {
			Stream bool   `json:"stream"`
			Model  string `json:"model"`
		}
		assert.NoError(t, common.Unmarshal(body, &req))
		assert.True(t, req.Stream)
		assert.Equal(t, "gpt-4o-mini", req.Model)
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = io.WriteString(w, `data: {"id":"test","model":"gpt-4o-mini","choices":[{"index":0,"delta":{"content":"ok"}}]}

data: {"id":"test","model":"gpt-4o-mini","choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":2,"completion_tokens":1,"total_tokens":3}}

data: [DONE]

`)
	}))
	t.Cleanup(server.Close)
	channel := &model.Channel{Id: 1, Type: constant.ChannelTypeOpenAI, BaseURL: &server.URL, Key: "mock", Status: common.ChannelStatusEnabled}
	result := runChannelTest(context.Background(), channel, user.Id, "gpt-4o-mini", string(constant.EndpointTypeOpenAI), true, "default", nil)
	require.NoError(t, result.localErr)
	require.Nil(t, result.newAPIError)
	assert.True(t, result.hasTTFT)
	assert.GreaterOrEqual(t, result.ttft, int64(0))
	success, count := probeOutcome(result, nil)
	assert.True(t, success)
	assert.True(t, count)
	images := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "/v1/images/generations", r.URL.Path)
		body, err := io.ReadAll(r.Body)
		assert.NoError(t, err)
		assert.NotContains(t, string(body), `"stream":true`)
		assert.Contains(t, string(body), `"gpt-image-1"`)
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"data":[{"url":"https://example.org/cat.png"}]}`)
	}))
	t.Cleanup(images.Close)
	channel.BaseURL = &images.URL
	channel.Status = common.ChannelStatusManuallyDisabled
	imageResult := runChannelTest(context.Background(), channel, user.Id, "gpt-image-1", string(constant.EndpointTypeImageGeneration), false, "default", nil)
	require.NoError(t, imageResult.localErr)
	success, count = imageProbeOutcome(imageResult, nil)
	require.True(t, success && count)
	require.False(t, imageResult.hasTTFT)
	for _, body := range []string{`{"data":[]}`, `{"task_id":"pending"}`, `{"status":"failed","data":[{"url":"https://example.org/x"}]}`, `{"data":[{"url":"x"}]}`, `{"data":[{"b64_json":"Zm9v"}]}`} {
		success, count = imageProbeOutcome(testResult{responseBody: []byte(body)}, nil)
		require.True(t, count)
		require.False(t, success)
	}
	success, count = imageProbeOutcome(testResult{responseBody: []byte(`{"data":[{"b64_json":"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+sL7sAAAAASUVORK5CYII="}]}`)}, nil)
	require.True(t, success && count)
	for _, tc := range []struct {
		status int
		body   string
		count  bool
	}{
		{400, `{"error":{"type":"invalid_request_error","code":"invalid_parameter","message":"invalid temperature"}}`, false},
		{429, `{"error":{"type":"rate_limit_error","message":"too many requests"}}`, true},
		{503, `{"error":{"type":"server_error","message":"unavailable"}}`, true},
	} {
		upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(tc.status)
			_, _ = io.WriteString(w, tc.body)
		}))
		t.Cleanup(upstream.Close)
		channel.BaseURL = &upstream.URL
		result = runChannelTest(context.Background(), channel, user.Id, "gpt-4o-mini", string(constant.EndpointTypeOpenAI), true, "default", nil)
		require.NotNil(t, result.probeError)
		success, count = probeOutcome(result, nil)
		assert.False(t, success)
		assert.Equal(t, tc.count, count, "status %d", tc.status)
	}
}

func TestGroupRoutingMasterClaims(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.GroupRoute{}))
	old := model.DB
	t.Cleanup(func() { model.DB = old })
	model.DB = db
	s := &model.RouteState{GroupRoute: model.GroupRoute{Name: "g", Revision: "r1"}}
	require.NoError(t, db.Create(&s.GroupRoute).Error)
	assert.True(t, claimRouteAction(s, "next_probe", 100, 60))
	assert.False(t, claimRouteAction(s, "next_probe", 159, 60))
	assert.True(t, claimRouteAction(s, "next_alert", 101, 1800))
	assert.True(t, claimRouteAction(s, "next_probe", 160, 60))
	assert.False(t, claimRouteAction(s, "next_alert", 161, 1800))
	assert.True(t, claimRouteAction(s, "next_fallback_alert", 161, 1800))
	assert.False(t, claimRouteAction(s, "next_fallback_alert", 1960, 1800))
	assert.True(t, claimRouteAction(s, "next_fallback_alert", 1961, 1800))
	s.Revision = "old"
	assert.False(t, claimRouteAction(s, "next_probe", 250, 60))
}

func TestFallbackAlertIncludesModelAndCacheGate(t *testing.T) {
	rate := 57.81
	s := &model.RouteState{
		Policy: model.RoutePolicy{Auto: true, Email: false, Rules: []model.RouteRule{{ID: 2, Priority: 9, Weight: 4}}},
		Health: map[int]model.RouteHealth{2: {Bad: true, CacheBad: true, CacheHitRate: &rate, CacheFloor: 80, CacheSamples: 31, CacheUsers: 7}},
	}
	lines := fallbackAlertLines(s, []string{"chat", "<test>"})
	require.Len(t, lines, 2)
	assert.Contains(t, lines[0], "chat、&lt;test&gt;")
	assert.Contains(t, lines[1], "优先级 9，权重 4")
	assert.Contains(t, lines[1], "57.81%，低于 80.00%")
	assert.Contains(t, lines[1], "7 位用户，31 次有效用户请求")
}

func TestFallbackRetryAfterMissingRootMailbox(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.GroupRoute{}, &model.User{}))
	old := model.DB
	t.Cleanup(func() { model.DB = old })
	model.DB = db
	s := &model.RouteState{GroupRoute: model.GroupRoute{Name: "retry", Revision: "original"}}
	require.NoError(t, db.Create(&s.GroupRoute).Error)
	require.NoError(t, db.Create(&model.User{Role: common.RoleRootUser, Username: "root"}).Error)
	require.True(t, claimRouteAction(s, "next_fallback_alert", 100, 1800))
	sendFallbackAlert(s, []string{"chat"}, 100)
	require.False(t, claimRouteAction(s, "next_fallback_alert", 159, 1800))
	require.True(t, claimRouteAction(s, "next_fallback_alert", 160, 1800))
	sendFallbackAlert(s, []string{"chat"}, 100)
	require.False(t, claimRouteAction(s, "next_fallback_alert", 161, 1800), "old failures cannot release newer claims")
}

func TestRouteIQVisibleOutputOnly(t *testing.T) {
	chat := []byte(`data: {"choices":[{"delta":{"reasoning_content":"wrong","content":"9"}}]}

data: {"choices":[{"delta":{"content":"#"}}]}

data: [DONE]
`)
	verdict, reply := iqVerdict(chat, "nine,9#")
	assert.Equal(t, "pass", verdict)
	assert.Equal(t, &model.RouteIQReply{Text: "9#", Matched: "9#", Keywords: "nine,9#"}, reply)
	verdict, reply = iqVerdict(chat, "wrong")
	assert.Equal(t, "fail", verdict)
	assert.Equal(t, &model.RouteIQReply{Text: "9#", Keywords: "wrong"}, reply)
	verdict, reply = iqVerdict([]byte(`data: {"type":"response.output_text.delta","delta":"  YES\n答复"}`), "no，yes")
	assert.Equal(t, "pass", verdict)
	assert.Equal(t, &model.RouteIQReply{Text: "  YES\n答复", Matched: "yes", Keywords: "no，yes"}, reply)
	verdict, reply = iqVerdict([]byte(`{"choices":[{"message":{"reasoning_content":"9#","content":""}}]}`), "9#")
	assert.Equal(t, "empty", verdict)
	assert.Empty(t, reply.Text)
}

func TestRouteIQGradesBeyondStoredReply(t *testing.T) {
	body := []byte(`{"choices":[{"message":{"content":"` + strings.Repeat("糖", 3000) + `9#"}}]}`)
	verdict, reply := iqVerdict(body, "9#")
	assert.Equal(t, "pass", verdict)
	assert.Equal(t, "9#", reply.Matched)
	assert.True(t, reply.Truncated)
	assert.True(t, utf8.ValidString(reply.Text))
	assert.NotContains(t, reply.Text, "9#")
}
