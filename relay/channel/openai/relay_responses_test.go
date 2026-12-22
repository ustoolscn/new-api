package openai

import (
	"io"
	"net/http"
	"testing"
	"testing/iotest"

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

func TestResponsesCacheMeasurementRequiresExplicitReadCount(t *testing.T) {
	for _, tc := range []struct {
		name, details string
		unavailable   bool
	}{
		{"missing", "", true},
		{"unrelated detail", `,"input_tokens_details":{"text_tokens":100}`, true},
		{"null", `,"input_tokens_details":{"cached_tokens":null}`, true},
		{"zero", `,"input_tokens_details":{"cached_tokens":0}`, false},
		{"positive", `,"input_tokens_details":{"cached_tokens":90}`, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			body := `{"usage":{"input_tokens":100,"output_tokens":10` + tc.details + `}}`
			ctx, _, resp, info := newResponsesChatTestContext(t, body, false)
			usage, apiErr := OaiResponsesHandler(ctx, info, resp)
			require.Nil(t, apiErr)
			assert.Equal(t, tc.unavailable, usage.CacheReadUnavailable)
			assert.Equal(t, 100, usage.PromptTokens)
			event := `data: {"type":"response.completed","response":` + body + "}\n\n"
			ctx, _, resp, info = newResponsesChatTestContext(t, event, true)
			usage, apiErr = OaiResponsesStreamHandler(ctx, info, resp)
			require.Nil(t, apiErr)
			assert.Equal(t, tc.unavailable, usage.CacheReadUnavailable)
			assert.Equal(t, 100, usage.PromptTokens)
		})
	}
}

func TestOaiResponsesStreamUsageSettlement(t *testing.T) {
	service.InitTokenEncoders()
	oldMode := gin.Mode()
	gin.SetMode(gin.TestMode)
	t.Cleanup(func() { gin.SetMode(oldMode) })

	const created = `data: {"type":"response.created","response":{"id":"resp_test"}}` + "\n\n"
	const toolDelta = `data: {"type":"response.function_call_arguments.delta","delta":"lookup value"}` + "\n\n"
	tests := []struct {
		name         string
		body         string
		interrupted  bool
		failed       bool
		clientCancel bool
		adjusted     bool
		prompt       int
		completion   int
		cached       int
		estimated    bool
	}{
		{name: "interrupted after first event", body: created, interrupted: true, failed: true},
		{name: "interrupted after tool delta", body: created + toolDelta, interrupted: true, failed: true},
		{name: "clean EOF after created", body: created, failed: true},
		{name: "bare DONE after partial output", body: created + toolDelta + "data: [DONE]\n\n", failed: true},
		{name: "failed status on done", body: created + "data: {\"type\":\"response.done\",\"response\":{\"status\":\"failed\"}}\n\n", failed: true},
		{name: "one token zero cache", body: created + "data: {\"type\":\"response.completed\",\"response\":{\"usage\":{\"input_tokens\":84522,\"output_tokens\":1,\"input_tokens_details\":{\"cached_tokens\":0}}}}\n\n", prompt: 84522, completion: 1},
		{name: "completed tool delta", body: created + toolDelta + "data: {\"type\":\"response.done\"}\n\n", prompt: 42, completion: -1, estimated: true},
		{name: "cancel without usage", body: created + toolDelta + "data: {\"type\":\"response.cancelled\"}\n\n", clientCancel: true},
		{name: "cancel with real usage", body: created + toolDelta + "data: {\"type\":\"response.cancelled\",\"response\":{\"usage\":{\"input_tokens\":10,\"output_tokens\":0}}}\n\n", prompt: 10},
		{name: "empty stream", interrupted: true, failed: true},
		{name: "explicit upstream failure without usage", failed: true, body: created + `data: {"type":"response.failed","response":{"status":"failed"}}` + "\n\n"},
		{
			name:   "incomplete terminal with usage",
			body:   created + `data: {"type":"response.incomplete","response":{"status":"incomplete","usage":{"input_tokens":60,"output_tokens":17,"input_tokens_details":{"cached_tokens":22}}}}` + "\n\n",
			prompt: 60, completion: 17, cached: 22,
		},
		{
			name:   "failed terminal with usage",
			body:   created + `data: {"type":"response.failed","response":{"status":"failed","usage":{"input_tokens":51,"output_tokens":0}}}` + "\n\n",
			failed: true,
		},
		{
			name:   "completed usage takes precedence over local count",
			body:   created + toolDelta + `data: {"type":"response.completed","response":{"usage":{"input_tokens":19,"output_tokens":8}}}` + "\n\n",
			prompt: 19, completion: 8,
		},
		{
			name:     "adjusted output remains zero",
			body:     created + toolDelta + `data: {"type":"response.completed","response":{"usage":{"input_tokens":19,"output_tokens":0}}}` + "\n\n",
			adjusted: true, prompt: 19,
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			ctx, _, resp, info := newResponsesChatTestContext(t, test.body, true)
			ctx.Request.URL.Path = "/v1/responses"
			info.SetEstimatePromptTokens(42)
			if test.adjusted {
				info.UsageAdjustment = &dto.UsageAdjustmentAudit{Status: "applied"}
			}
			if test.interrupted {
				resp.Body = io.NopCloser(io.MultiReader(resp.Body, iotest.ErrReader(io.ErrUnexpectedEOF)))
			}

			usage, apiErr := OaiResponsesStreamHandler(ctx, info, resp)

			if test.failed || test.clientCancel {
				require.NotNil(t, apiErr)
				require.Nil(t, usage)
				require.Equal(t, test.failed, service.IsUpstreamAvailabilityError(apiErr))
				require.True(t, types.IsSkipRetryError(apiErr))
				require.False(t, common.GetContextKeyBool(ctx, constant.ContextKeyLocalCountTokens))
				return
			}
			require.Nil(t, apiErr)
			require.Equal(t, test.prompt, usage.PromptTokens)
			if test.completion < 0 {
				require.Positive(t, usage.CompletionTokens)
			} else {
				require.Equal(t, test.completion, usage.CompletionTokens)
			}
			require.Equal(t, test.cached, usage.PromptTokensDetails.CachedTokens)
			require.Equal(t, usage.PromptTokens+usage.CompletionTokens, usage.TotalTokens)
			require.Equal(t, test.estimated, common.GetContextKeyBool(ctx, constant.ContextKeyLocalCountTokens))
		})
	}
}

func TestHTTP200ResponsesFailures(t *testing.T) {
	for _, tc := range []struct {
		name, body           string
		stream, availability bool
	}{
		{"failed JSON with usage", `{"status":"failed","usage":{"input_tokens":42,"output_tokens":1}}`, false, true},
		{"failed event", "data: {\"type\":\"error\",\"error\":{\"type\":\"server_error\",\"message\":\"overloaded\"}}\n\n", true, true},
		{"invalid input", "data: {\"type\":\"error\",\"error\":{\"type\":\"invalid_request_error\",\"message\":\"bad input\"}}\n\n", true, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c, _, resp, info := newResponsesChatTestContext(t, tc.body, tc.stream)
			handler := OaiResponsesHandler
			if tc.stream {
				handler = OaiResponsesStreamHandler
			}
			usage, err := handler(c, info, resp)
			require.Nil(t, usage)
			require.NotNil(t, err)
			require.GreaterOrEqual(t, err.StatusCode, 400)
			require.Equal(t, tc.availability, service.IsUpstreamAvailabilityError(err))
		})
	}
}

func TestChatStreamSettlementMarkers(t *testing.T) {
	const delta = "data: {\"choices\":[{\"delta\":{\"content\":\"a\"}}]}\n\n"
	for _, tc := range []struct {
		name, body string
		success    bool
	}{
		{"truncated", delta, false},
		{"failed after delta", delta + "data: {\"error\":{\"type\":\"server_error\",\"message\":\"broken\"}}\n\n", false},
		{"one token with done", delta + "data: [DONE]\n\n", true},
		{"finish without done", delta + "data: {\"choices\":[{\"delta\":{},\"finish_reason\":\"stop\"}]}\n\n", true},
		{"final usage", delta + "data: {\"choices\":[],\"usage\":{\"prompt_tokens\":42,\"completion_tokens\":1,\"total_tokens\":43}}\n\n", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			for _, handler := range []func(*gin.Context, *relaycommon.RelayInfo, *http.Response) (*dto.Usage, *types.NewAPIError){OaiStreamHandler, OaiChatToResponsesStreamHandler} {
				c, _, resp, info := newResponsesChatTestContext(t, tc.body, true)
				info.RelayMode = relayconstant.RelayModeChatCompletions
				info.SetEstimatePromptTokens(42)
				usage, err := handler(c, info, resp)
				if tc.success {
					require.Nil(t, err)
					require.NotNil(t, usage)
				} else {
					require.Nil(t, usage)
					require.True(t, service.IsUpstreamAvailabilityError(err))
				}
			}
		})
	}
}
