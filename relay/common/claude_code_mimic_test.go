package common

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/setting/model_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func makeClaudeMimicRelayInfo(channelTest bool) *RelayInfo {
	return &RelayInfo{
		IsChannelTest: channelTest,
		UserId:        42,
		TokenId:       7,
		ChannelMeta: &ChannelMeta{
			ChannelId:   148,
			ChannelType: constant.ChannelTypeAnthropic,
			ApiType:     constant.APITypeAnthropic,
			ChannelOtherSettings: dto.ChannelOtherSettings{
				ClaudeCodeMimic: true,
			},
		},
	}
}

func TestApplyClaudeCodeMimicHeaders_NonCCClientNormalized(t *testing.T) {
	model_setting.ResetClaudeCodeClientProfile()
	t.Cleanup(model_setting.ResetClaudeCodeClientProfile)
	gin.SetMode(gin.TestMode)

	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	c.Request.Header.Set("User-Agent", "OpenAI/Python 1.50.0")
	c.Request.Header.Set("X-Stainless-Lang", "python")
	c.Request.Header.Set("anthropic-beta", "context-1m-2025-08-07")

	info := makeClaudeMimicRelayInfo(false)
	outReq := httptest.NewRequest(http.MethodPost, "https://upstream.example/v1/messages?beta=true", nil)
	// Simulate wildcard passthrough having already copied non-CC headers
	outReq.Header.Set("User-Agent", "OpenAI/Python 1.50.0")
	outReq.Header.Set("X-Stainless-Lang", "python")
	outReq.Header.Set("anthropic-beta", "context-1m-2025-08-07")

	ApplyClaudeCodeMimicHeaders(outReq, c, info)

	require.Equal(t, model_setting.GetClaudeCodeClientProfile().UserAgent(), outReq.Header.Get("User-Agent"))
	require.Equal(t, "cli", outReq.Header.Get("x-app"))
	require.Equal(t, "2023-06-01", outReq.Header.Get("anthropic-version"))
	require.Equal(t, "true", outReq.Header.Get("anthropic-dangerous-direct-browser-access"))
	require.Equal(t, "js", outReq.Header.Get("X-Stainless-Lang"))
	require.Equal(t, "node", outReq.Header.Get("X-Stainless-Runtime"))
	require.NotEmpty(t, outReq.Header.Get("X-Claude-Code-Session-Id"))
	require.Contains(t, outReq.Header.Get("anthropic-beta"), "context-1m-2025-08-07")
	require.Contains(t, outReq.Header.Get("anthropic-beta"), "claude-code-20250219")
	require.Contains(t, outReq.Header.Get("anthropic-beta"), "interleaved-thinking-2025-05-14")
}

func TestApplyClaudeCodeMimicHeaders_NativeCCClientPreserved(t *testing.T) {
	model_setting.ResetClaudeCodeClientProfile()
	t.Cleanup(model_setting.ResetClaudeCodeClientProfile)
	gin.SetMode(gin.TestMode)

	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/messages?beta=true", nil)
	c.Request.Header.Set("User-Agent", "claude-cli/2.1.400 (external, claude-desktop-3p)")
	c.Request.Header.Set("x-app", "cli")
	c.Request.Header.Set("anthropic-beta", "claude-code-20250219,effort-2025-11-24")
	c.Request.Header.Set("X-Stainless-OS", "Windows")
	c.Request.Header.Set("X-Claude-Code-Session-Id", "11111111-2222-4333-8444-555555555555")

	info := makeClaudeMimicRelayInfo(false)
	outReq := httptest.NewRequest(http.MethodPost, "https://upstream.example/v1/messages?beta=true", nil)

	ApplyClaudeCodeMimicHeaders(outReq, c, info)

	require.Equal(t, "claude-cli/2.1.400 (external, claude-desktop-3p)", outReq.Header.Get("User-Agent"))
	require.Equal(t, "cli", outReq.Header.Get("x-app"))
	require.Equal(t, "claude-code-20250219,effort-2025-11-24", outReq.Header.Get("anthropic-beta"))
	require.Equal(t, "Windows", outReq.Header.Get("X-Stainless-OS"))
	require.Equal(t, "11111111-2222-4333-8444-555555555555", outReq.Header.Get("X-Claude-Code-Session-Id"))
}

func TestApplyClaudeCodeMimicBody_PreservesUserSystemAndAlignsSession(t *testing.T) {
	gin.SetMode(gin.TestMode)
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/messages", nil)

	info := makeClaudeMimicRelayInfo(true)
	input := []byte(`{"model":"claude-sonnet-5-5","max_tokens":16,"stream":true,"system":"Reply concisely.","messages":[{"role":"user","content":"hi"}]}`)

	out, err := ApplyClaudeCodeMimicBody(input, c, info)
	require.NoError(t, err)

	var parsed map[string]any
	require.NoError(t, json.Unmarshal(out, &parsed))

	sys, ok := parsed["system"].([]any)
	require.True(t, ok)
	require.Len(t, sys, 2)
	require.Equal(t, ClaudeCodeDefaultSystemPrompt, sys[0].(map[string]any)["text"])
	require.Equal(t, "Reply concisely.", sys[1].(map[string]any)["text"])

	meta, ok := parsed["metadata"].(map[string]any)
	require.True(t, ok)
	uidRaw, ok := meta["user_id"].(string)
	require.True(t, ok)
	require.True(t, isValidClaudeCodeMetadataUserID(uidRaw))

	var uidObj struct {
		DeviceID  string `json:"device_id"`
		SessionID string `json:"session_id"`
	}
	require.NoError(t, json.Unmarshal([]byte(uidRaw), &uidObj))
	require.Len(t, uidObj.DeviceID, 64)
	require.Equal(t, info.ClaudeCodeSessionID, uidObj.SessionID)

	// Header applied after body reuses the exact same session_id
	outReq := httptest.NewRequest(http.MethodPost, "https://upstream.example/v1/messages?beta=true", nil)
	ApplyClaudeCodeMimicHeaders(outReq, c, info)
	require.Equal(t, uidObj.SessionID, outReq.Header.Get("X-Claude-Code-Session-Id"))
}

func TestApplyClaudeCodeMimicBody_PreservesExistingCCSystemAndMetadata(t *testing.T) {
	gin.SetMode(gin.TestMode)
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/messages", nil)

	info := makeClaudeMimicRelayInfo(false)
	legacyUID := "user_0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef_account__session_11111111-2222-4333-8444-555555555555"
	input := []byte(`{"model":"claude-sonnet-5-5","max_tokens":100,"system":[{"type":"text","text":"x-anthropic-billing-header: cc_version=2.1.353; cc_entrypoint=cli"}],"metadata":{"user_id":"` + legacyUID + `","custom":"keep"},"messages":[{"role":"user","content":"hi"}]}`)

	out, err := ApplyClaudeCodeMimicBody(input, c, info)
	require.NoError(t, err)

	var parsed map[string]any
	require.NoError(t, json.Unmarshal(out, &parsed))

	sys := parsed["system"].([]any)
	require.Len(t, sys, 1)
	meta := parsed["metadata"].(map[string]any)
	require.Equal(t, legacyUID, meta["user_id"])
	require.Equal(t, "keep", meta["custom"])
}
