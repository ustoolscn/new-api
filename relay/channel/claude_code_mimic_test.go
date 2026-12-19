package channel_test

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/relay/channel"
	"github.com/QuantumNous/new-api/relay/channel/claude"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/model_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestDoApiRequest_ClaudeCodeMimicHeaderPrecedence(t *testing.T) {
	model_setting.ResetClaudeCodeClientProfile()
	t.Cleanup(model_setting.ResetClaudeCodeClientProfile)
	service.InitHttpClient()
	gin.SetMode(gin.TestMode)

	var capturedReq *http.Request
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		capturedReq = r.Clone(r.Context())
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{}`))
	}))
	defer srv.Close()

	// 1. Wildcard header passthrough + non-CC client -> mimicry overrides curl UA and appends ?beta=true
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", bytes.NewReader([]byte(`{}`)))
	c.Request.Header.Set("Content-Type", "application/json")
	c.Request.Header.Set("User-Agent", "curl/8.5.0")
	c.Request.Header.Set("X-Stainless-Lang", "python")

	info := &relaycommon.RelayInfo{
		ChannelMeta: &relaycommon.ChannelMeta{
			ChannelId:      148,
			ChannelType:    constant.ChannelTypeAnthropic,
			ApiType:        constant.APITypeAnthropic,
			ChannelBaseUrl: srv.URL,
			ApiKey:         "sk-test",
			HeadersOverride: map[string]any{
				"*": true,
			},
			ChannelOtherSettings: dto.ChannelOtherSettings{
				ClaudeCodeMimic: true,
			},
		},
	}
	adaptor := &claude.Adaptor{}
	resp, err := channel.DoApiRequest(adaptor, c, info, bytes.NewReader([]byte(`{"model":"claude-sonnet-5-5"}`)))
	require.NoError(t, err)
	_ = resp.Body.Close()

	require.Equal(t, "/v1/messages", capturedReq.URL.Path)
	require.Equal(t, "true", capturedReq.URL.Query().Get("beta"))
	require.Equal(t, model_setting.GetClaudeCodeClientProfile().UserAgent(), capturedReq.Header.Get("User-Agent"))
	require.Equal(t, "cli", capturedReq.Header.Get("x-app"))
	require.Equal(t, "js", capturedReq.Header.Get("X-Stainless-Lang"))
	require.Contains(t, capturedReq.Header.Get("anthropic-beta"), "claude-code-20250219")

	// 2. Explicit header_override takes highest precedence over mimic defaults
	c2, _ := gin.CreateTestContext(httptest.NewRecorder())
	c2.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", bytes.NewReader([]byte(`{}`)))
	c2.Request.Header.Set("Content-Type", "application/json")
	info.IsChannelTest = true
	info.HeadersOverride = map[string]any{
		"*":          true,
		"User-Agent": "claude-cli/9.9.9 (external, cli)",
	}
	resp2, err := channel.DoApiRequest(adaptor, c2, info, bytes.NewReader([]byte(`{"model":"claude-sonnet-5-5"}`)))
	require.NoError(t, err)
	_ = resp2.Body.Close()

	require.Equal(t, "claude-cli/9.9.9 (external, cli)", capturedReq.Header.Get("User-Agent"))
	require.Equal(t, "cli", capturedReq.Header.Get("x-app"))
}
