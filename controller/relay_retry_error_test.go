package controller

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/types"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupRelayErrorLogDB(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	t.Cleanup(func() { _ = sqlDB.Close() })
	require.NoError(t, db.AutoMigrate(&model.Log{}))
	oldDB, enabled := model.LOG_DB, constant.ErrorLogEnabled
	t.Cleanup(func() { model.LOG_DB, constant.ErrorLogEnabled = oldDB, enabled })
	model.LOG_DB, constant.ErrorLogEnabled = db, true
	return db
}

func TestRelayModerationRejections(t *testing.T) {
	db := setupRelayErrorLogDB(t)
	enabled, key, url := setting.ModerationEnabled, setting.ModerationAPIKey, setting.ModerationBaseURL
	mode, categories := setting.ModerationFailureMode, setting.ModerationBlockCategories
	check, prompt, words := setting.CheckSensitiveEnabled, setting.CheckSensitiveOnPromptEnabled, setting.SensitiveWords
	t.Cleanup(func() {
		setting.ModerationEnabled, setting.ModerationAPIKey, setting.ModerationBaseURL = enabled, key, url
		setting.ModerationFailureMode, setting.ModerationBlockCategories = mode, categories
		setting.CheckSensitiveEnabled, setting.CheckSensitiveOnPromptEnabled, setting.SensitiveWords = check, prompt, words
	})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, `{"results":[{"flagged":true,"categories":{"sexual/minors":true,"harassment":true,"hate":true,"custom":true,"sexual":false},"category_scores":{"sexual":0.91}}]}`)
	}))
	t.Cleanup(server.Close)
	setting.ModerationEnabled, setting.ModerationBaseURL, setting.ModerationFailureMode = true, server.URL, "closed"
	setting.CheckSensitiveEnabled, setting.CheckSensitiveOnPromptEnabled = true, true
	setting.SensitiveWords = []string{"test_sensitive", "测试关键词"}

	for _, tc := range []struct {
		name       string
		format     types.RelayFormat
		key        string
		text       string
		categories []string
		want       string
		code       string
	}{
		{
			name: "only blocked categories in stable order", format: types.RelayFormatOpenAI, key: "test", text: "hello",
			categories: []string{"sexual/minors", "harassment", "sexual"},
			want:       "request content rejected by moderation: harassment, sexual/minors (内容审核未通过，命中“骚扰”、“涉及未成年人的色情内容”。当前会话的上下文已被违规内容污染，无法继续使用。请新建会话。)",
			code:       "invalid_request",
		},
		{
			name: "custom category", format: types.RelayFormatClaude, key: "test", text: "hello",
			categories: []string{"custom"},
			want:       "request content rejected by moderation: custom (内容审核未通过，命中“custom”。当前会话的上下文已被违规内容污染，无法继续使用。请新建会话。)",
		},
		{
			name: "closed on service error", format: types.RelayFormatOpenAI, text: "hello",
			want: "moderation check failed (审核服务异常，未能完成内容审核)", code: "invalid_request",
		},
		{
			name: "local sensitive word", format: types.RelayFormatOpenAI, text: "这条消息包含测试关键词。",
			want: "sensitive words detected: 测试关键词 (命中敏感词“测试关键词”，请求已拦截。当前会话的上下文已被违规内容污染，无法继续使用。请新建会话。)", code: "sensitive_words_detected",
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			setting.ModerationAPIKey, setting.ModerationBlockCategories = tc.key, tc.categories
			path := "/v1/chat/completions"
			if tc.format == types.RelayFormatClaude {
				path = "/v1/messages"
			}
			c, recorder := newAuthenticatedContext(t, http.MethodPost, path, gin.H{
				"model": "test", "messages": []gin.H{{"role": "user", "content": tc.text}},
			}, 1)
			defer common.CleanupBodyStorage(c)
			c.Set(common.RequestIdKey, "test-id")
			Relay(c, tc.format)

			require.Equal(t, http.StatusForbidden, recorder.Code, recorder.Body.String())
			var response struct {
				Type  string            `json:"type"`
				Error types.OpenAIError `json:"error"`
			}
			require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
			assert.Equal(t, tc.want+" (request id: test-id)", response.Error.Message)
			if tc.format == types.RelayFormatClaude {
				assert.Equal(t, "error", response.Type)
			} else {
				assert.Equal(t, tc.code, response.Error.Code)
			}
			var log model.Log
			require.NoError(t, db.Last(&log).Error)
			assert.Equal(t, "status_code=403, "+tc.want, log.Content)
		})
	}
}

func TestChannelErrorLogUsesSelectedGroup(t *testing.T) {
	db := setupRelayErrorLogDB(t)

	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", nil)
	for _, tc := range []struct{ group, selected, want string }{
		{"direct", "", "direct"},
		{"auto", "", "auto"},
		{"auto", "GPT【图】", "GPT【图】"},
		{"auto", "fallback", "fallback"},
	} {
		common.SetContextKey(c, constant.ContextKeyUsingGroup, tc.group)
		common.SetContextKey(c, constant.ContextKeyAutoGroup, tc.selected)
		processChannelError(c, types.ChannelError{}, types.WithOpenAIError(types.OpenAIError{
			Code: "upstream_error", Type: "server_error", Message: "The prompt may violate our guardrails around violence.",
		}, http.StatusBadRequest))
		var log model.Log
		require.NoError(t, db.Last(&log).Error)
		require.Equal(t, tc.want, log.Group)
		var other struct {
			AdminInfo map[string]any `json:"admin_info"`
		}
		require.NoError(t, common.UnmarshalJsonStr(log.Other, &other))
		require.Equal(t, "server_error", other.AdminInfo["upstream_error_type"])
		require.Equal(t, tc.group, c.GetString("group"))
	}
}

func TestShouldRetryStopsAfterClientCancellation(t *testing.T) {
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	requestCtx, cancel := context.WithCancel(context.Background())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", nil).WithContext(requestCtx)
	cancel()

	err := types.NewOpenAIError(errors.New("upstream unavailable"), types.ErrorCodeBadResponseStatusCode, http.StatusBadGateway)
	require.False(t, shouldRetry(c, err, 2))
}

func TestKeepLastRelayErrorOnChannelExhausted(t *testing.T) {
	lastErr := types.NewOpenAIError(errors.New("upstream real error"), types.ErrorCodeBadResponseStatusCode, http.StatusBadGateway)
	channelErr := types.NewError(errors.New("group has no available channel"), types.ErrorCodeGetChannelFailed, types.ErrOptionWithSkipRetry())

	got := keepLastRelayErrorOnChannelExhausted(lastErr, channelErr)
	if got != lastErr {
		t.Fatalf("expected last relay error to be preserved, got %v", got)
	}
}

func TestKeepLastRelayErrorOnChannelExhaustedReturnsChannelErrorWithoutLastError(t *testing.T) {
	channelErr := types.NewError(errors.New("group has no available channel"), types.ErrorCodeGetChannelFailed, types.ErrOptionWithSkipRetry())

	got := keepLastRelayErrorOnChannelExhausted(nil, channelErr)
	if got != channelErr {
		t.Fatalf("expected channel error when no previous relay error exists, got %v", got)
	}
}

func TestUpstream499IsPreservedInAdminLogOnly(t *testing.T) {
	db := setupRelayErrorLogDB(t)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest("POST", "/v1/messages", nil)
	c.Set("token_id", 178)
	c.Set("channel_id", 7)
	response := &http.Response{StatusCode: 499, Body: http.NoBody}
	apiErr := service.RelayErrorHandler(c.Request.Context(), response, false)
	service.ResetStatusCode(apiErr, `{"499":"502"}`)
	processChannelError(c, types.ChannelError{ChannelId: 7}, apiErr)
	var row model.Log
	require.NoError(t, db.Last(&row).Error)
	var other struct {
		Status int `json:"status_code"`
		Admin  struct {
			Failure *types.FailureEvidence `json:"failure"`
		} `json:"admin_info"`
	}
	require.NoError(t, common.UnmarshalJsonStr(row.Other, &other))
	require.NotNil(t, other.Admin.Failure)
	assert.Equal(t, 502, other.Status)
	assert.Equal(t, types.FailureUpstream, other.Admin.Failure.Source)
	assert.Equal(t, 499, other.Admin.Failure.UpstreamStatus)
	logs, err := model.GetLogByTokenId(178)
	require.NoError(t, err)
	require.Len(t, logs, 1)
	assert.NotContains(t, logs[0].Other, "admin_info")
	assert.NotContains(t, logs[0].Other, "upstream_http")
}

func TestTaskRelayFailurePreservesHTTPAndDownstreamCancellation(t *testing.T) {
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	ctx, cancel := context.WithCancel(context.Background())
	c.Request = httptest.NewRequest("POST", "/v1/videos", nil).WithContext(ctx)
	upstream := service.TaskErrorWrapper(errors.New("upstream canceled"), "fail_to_fetch_task", 499)
	cause := taskRelayFailure(c, upstream).Failure
	require.Equal(t, types.FailureUpstream, cause.Source)
	require.Equal(t, 499, cause.UpstreamStatus)
	_, recorded := c.Get(service.FinalRelayFailureKey)
	require.False(t, recorded)
	unknown := service.TaskErrorWrapper(errors.New("unknown"), "unknown", 499)
	require.Equal(t, types.FailureUnknown, taskRelayFailure(c, unknown).Failure.Source)

	cancel()
	assert.Equal(t, types.FailureUpstream, taskRelayFailure(c, upstream).Failure.Source)
	disconnected := service.TaskErrorWrapper(ctx.Err(), "do_request_failed", 500)
	require.False(t, shouldRetryTaskRelay(c, 1, disconnected, 2))
	respondTaskError(c, disconnected)
	assert.Equal(t, 499, c.Writer.Status())
	failure, _ := c.Get(service.FinalRelayFailureKey)
	require.Equal(t, &types.FailureEvidence{Source: types.FailureClient, Reason: "request_canceled"}, failure)
}
