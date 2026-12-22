package relay

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestUpstreamResponseModelInAdminLogs(t *testing.T) {
	const claudeStream = `data: {"type":"message_start","message":{"id":"msg_1","role":"assistant","model":"gpt-5.6-sol","usage":{"input_tokens":7}}}
data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}
data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"ok"}}
data: {"type":"content_block_stop","index":0}
data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":2}}
data: {"type":"message_stop"}
`
	const chatStream = `data: {"id":"c1","model":"gpt-5.6-sol","choices":[{"index":0,"delta":{"role":"assistant","content":"ok"}}]}
data: {"id":"c1","choices":[],"usage":{"prompt_tokens":7,"completion_tokens":2,"total_tokens":9}}
data: [DONE]
`
	tests := []struct {
		name    string
		channel int
		mode    int
		format  types.RelayFormat
		body    string
		want    string
	}{
		{"chat JSON", constant.ChannelTypeOpenAI, relayconstant.RelayModeChatCompletions, types.RelayFormatOpenAI,
			`{"model":"gpt-5.6-sol","choices":[],"usage":{"prompt_tokens":7,"completion_tokens":2}}`, "gpt-5.6-sol"},
		{"chat SSE with model only on first chunk", constant.ChannelTypeOpenAI, relayconstant.RelayModeChatCompletions, types.RelayFormatOpenAI, chatStream, "gpt-5.6-sol"},
		{"chat SSE converted to messages", constant.ChannelTypeOpenAI, relayconstant.RelayModeUnknown, types.RelayFormatClaude, chatStream, "gpt-5.6-sol"},
		{"Cloudflare JSON before rewriting the client model", constant.ChannelCloudflare, relayconstant.RelayModeChatCompletions, types.RelayFormatOpenAI,
			`{"model":"cf-snapshot","choices":[]}`, "cf-snapshot"},
		{"Cloudflare SSE before rewriting the client model", constant.ChannelCloudflare, relayconstant.RelayModeChatCompletions, types.RelayFormatOpenAI, chatStream, "gpt-5.6-sol"},
		{"messages JSON", constant.ChannelTypeAnthropic, relayconstant.RelayModeUnknown, types.RelayFormatClaude,
			`{"type":"message","role":"assistant","model":"gpt-5.6-sol","usage":{"input_tokens":7,"output_tokens":2}}`, "gpt-5.6-sol"},
		{"messages SSE", constant.ChannelTypeAnthropic, relayconstant.RelayModeUnknown, types.RelayFormatClaude, claudeStream, "gpt-5.6-sol"},
		{"messages SSE converted to chat", constant.ChannelTypeAnthropic, relayconstant.RelayModeChatCompletions, types.RelayFormatOpenAI, claudeStream, "gpt-5.6-sol"},
		{"messages SSE converted to responses", constant.ChannelTypeAnthropic, relayconstant.RelayModeResponses, types.RelayFormatOpenAIResponses, claudeStream, "gpt-5.6-sol"},
		{"responses JSON matching mapping", constant.ChannelTypeOpenAI, relayconstant.RelayModeResponses, types.RelayFormatOpenAIResponses,
			`{"model":"mapped-model","usage":{"input_tokens":7,"output_tokens":2}}`, "mapped-model"},
		{"responses final event refines model", constant.ChannelTypeOpenAI, relayconstant.RelayModeResponses, types.RelayFormatOpenAIResponses,
			`data: {"type":"response.created","response":{"model":"mapped-model"}}
data: {"type":"response.completed","response":{"model":"gpt-5.6-sol","usage":{"input_tokens":7,"output_tokens":2}}}`, "gpt-5.6-sol"},
		{"Gemini version before chat conversion", constant.ChannelTypeGemini, relayconstant.RelayModeChatCompletions, types.RelayFormatOpenAI,
			`{"modelVersion":"gemini-snapshot","candidates":[{"content":{"role":"model","parts":[{"text":"ok"}]}}],"usageMetadata":{"promptTokenCount":7,"candidatesTokenCount":2,"totalTokenCount":9}}`, "gemini-snapshot"},
		{"native Gemini SSE", constant.ChannelTypeGemini, relayconstant.RelayModeGemini, types.RelayFormatGemini,
			`data: {"modelVersion":"gemini-snapshot","candidates":[{"content":{"role":"model","parts":[{"text":"ok"}]}}],"usageMetadata":{"promptTokenCount":7,"candidatesTokenCount":2,"totalTokenCount":9}}`, "gemini-snapshot"},
		{"no inference from converted model", constant.ChannelTypeGemini, relayconstant.RelayModeChatCompletions, types.RelayFormatOpenAI,
			`{"candidates":[{"content":{"role":"model","parts":[{"text":"ok"}]}}],"usageMetadata":{"promptTokenCount":7,"candidatesTokenCount":2,"totalTokenCount":9}}`, ""},
		{"image JSON", constant.ChannelTypeOpenAI, relayconstant.RelayModeImagesGenerations, types.RelayFormatOpenAIImage,
			`{"model":"image-snapshot","data":[{"url":"https://example.com/img"}]}`, "image-snapshot"},
		{"ignore nested model", constant.ChannelTypeOpenAI, relayconstant.RelayModeImagesGenerations, types.RelayFormatOpenAIImage,
			`{"data":[{"model":"unrelated","url":"https://example.com/img"}]}`, ""},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			rec := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(rec)
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/test", nil)
			c.Set(common.RequestIdKey, "response-model-test")
			apiType, ok := common.ChannelType2APIType(tc.channel)
			require.True(t, ok)
			adaptor := GetAdaptor(apiType)
			require.NotNil(t, adaptor)
			info := &relaycommon.RelayInfo{
				OriginModelName: "claude-opus-4-8",
				RelayMode:       tc.mode,
				RelayFormat:     tc.format,
				DisablePing:     true,
				ChannelMeta: &relaycommon.ChannelMeta{
					ChannelType:       tc.channel,
					ApiType:           apiType,
					IsModelMapped:     true,
					UpstreamModelName: "mapped-model",
				},
				ClaudeConvertInfo: &relaycommon.ClaudeConvertInfo{},
			}
			info.IsStream = strings.HasPrefix(tc.body, "data:")
			resp := &http.Response{StatusCode: http.StatusOK, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(tc.body))}
			resp.Header.Set("Content-Type", "application/json")
			if info.IsStream {
				resp.Header.Set("Content-Type", "text/event-stream")
			}
			info.BeginAttempt()
			adaptor.Init(info)
			_, apiErr := adaptor.DoResponse(c, resp, info)
			require.Nil(t, apiErr)
			if tc.channel == constant.ChannelCloudflare {
				assert.Contains(t, rec.Body.String(), `"model":"mapped-model"`)
				assert.NotContains(t, rec.Body.String(), tc.want)
			}

			other := service.GenerateTextOtherInfo(c, info, 1, 1, 1, 0, 0, 0, 1)
			assert.Equal(t, "claude-opus-4-8", info.OriginModelName)
			assert.Equal(t, "mapped-model", other["upstream_model_name"])
			assert.NotContains(t, other, "response_model_name")
			admin, ok := other["admin_info"].(map[string]any)
			require.True(t, ok)
			if tc.want == "" {
				assert.NotContains(t, admin, "response_model_name")
			} else {
				assert.Equal(t, tc.want, admin["response_model_name"])
			}
		})
	}
}

func TestResponseModelIsScopedToUpstreamAttempt(t *testing.T) {
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	info := &relaycommon.RelayInfo{
		OriginModelName: "chat-thinking",
		ChannelMeta:     &relaycommon.ChannelMeta{UpstreamModelName: "chat"},
	}
	info.BeginAttempt()
	info.ObserveOutboundModel("chat")
	info.ObserveResponseModel("  snapshot  ")
	info.ObserveResponseModel(" ")
	info.ObserveResponseModel("invalid\nmodel")
	info.ObserveResponseModel(strings.Repeat("x", 1024))
	first := service.GenerateTextOtherInfo(c, info, 1, 1, 1, 0, 0, 0, 1)
	admin, ok := first["admin_info"].(map[string]any)
	require.True(t, ok)
	assert.Equal(t, "snapshot", admin["response_model_name"])
	assert.Equal(t, "chat", admin["upstream_model_name"])
	assert.NotContains(t, first, "upstream_model_name")

	info.BeginAttempt()
	retry := service.GenerateTextOtherInfo(c, info, 1, 1, 1, 0, 0, 0, 1)
	assert.NotContains(t, retry["admin_info"], "response_model_name")
	info.UpstreamModelName = "chat-thinking"
	info.ObserveResponseModel("chat-thinking")
	retry = service.GenerateTextOtherInfo(c, info, 1, 1, 1, 0, 0, 0, 1)
	assert.NotContains(t, retry["admin_info"], "upstream_model_name")
}

func TestResponseModelComparedWithFinalOutboundRequest(t *testing.T) {
	for _, tc := range []struct {
		name     string
		override map[string]any
		want     string
	}{
		{"reasoning suffix stripped", nil, "gpt-5"},
		{"parameter override wins", map[string]any{"model": "custom-deployment"}, "custom-deployment"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			info := &relaycommon.RelayInfo{
				OriginModelName: "alias",
				ChannelMeta: &relaycommon.ChannelMeta{
					UpstreamModelName: "gpt-5-high",
					IsModelMapped:     true,
					ParamOverride:     tc.override,
				},
			}
			info.BeginAttempt()
			request := dto.OpenAIResponsesRequest{Model: info.UpstreamModelName}
			converted, err := GetAdaptor(constant.APITypeOpenAI).ConvertOpenAIResponsesRequest(c, info, request)
			require.NoError(t, err)
			body, err := common.Marshal(converted)
			require.NoError(t, err)
			body, err = relaycommon.ApplyParamOverrideWithRelayInfo(body, info)
			require.NoError(t, err)
			var outbound dto.OpenAIResponsesRequest
			require.NoError(t, common.Unmarshal(body, &outbound))
			require.Equal(t, tc.want, outbound.Model)
			info.ObserveResponseModel(outbound.Model)
			other := service.GenerateTextOtherInfo(c, info, 1, 1, 1, 0, 0, 0, 1)
			assert.Equal(t, "alias", info.OriginModelName)
			assert.Equal(t, "high", other["reasoning_effort"])
			assert.Equal(t, "gpt-5-high", other["upstream_model_name"])
			admin, ok := other["admin_info"].(map[string]any)
			require.True(t, ok)
			assert.Equal(t, tc.want, admin["upstream_model_name"])
			assert.Equal(t, tc.want, admin["response_model_name"])
		})
	}
}

func TestLogReasoningEffortWhenConversionIsSkipped(t *testing.T) {
	tests := []struct {
		name    string
		request dto.Request
		want    string
	}{
		{"chat", &dto.GeneralOpenAIRequest{ReasoningEffort: "medium"}, "medium"},
		{"nested chat", &dto.GeneralOpenAIRequest{Reasoning: []byte(`{"effort":"low"}`)}, "low"},
		{"Codex responses", &dto.OpenAIResponsesRequest{Reasoning: &dto.Reasoning{Effort: "xhigh"}}, "xhigh"},
		{"compaction", &dto.OpenAIResponsesCompactionRequest{Reasoning: &dto.Reasoning{Effort: "none"}}, "none"},
		{"Claude", &dto.ClaudeRequest{OutputConfig: []byte(`{"effort":"max"}`)}, "max"},
		{"Gemini", &dto.GeminiChatRequest{GenerationConfig: dto.GeminiChatGenerationConfig{
			ThinkingConfig: &dto.GeminiThinkingConfig{ThinkingLevel: "HIGH"},
		}}, "HIGH"},
		{"missing", &dto.OpenAIResponsesRequest{}, ""},
		{"no guessing from budget", &dto.ClaudeRequest{Thinking: &dto.Thinking{Type: "enabled", BudgetTokens: common.GetPointer(1024)}}, ""},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			info := &relaycommon.RelayInfo{
				Request: tc.request, ChannelMeta: &relaycommon.ChannelMeta{},
				ReasoningEffort: "high",
			}
			converted := service.GenerateTextOtherInfo(c, info, 1, 1, 1, 0, 0, 0, 1)
			assert.Equal(t, "high", converted["reasoning_effort"])
			info.BeginAttempt()
			other := service.GenerateTextOtherInfo(c, info, 1, 1, 1, 0, 0, 0, 1)
			if tc.want == "" {
				assert.NotContains(t, other, "reasoning_effort")
			} else {
				assert.Equal(t, tc.want, other["reasoning_effort"])
			}
		})
	}
}
