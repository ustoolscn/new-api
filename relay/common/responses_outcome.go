package common

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/types"
)

// ResponsesOutcome validates the protocol result independently of transport EOF.
// The empty event name is used for a non-streaming Responses body.
func ResponsesOutcome(event string, response *dto.OpenAIResponsesResponse) (terminal bool, cancelled bool, err *types.NewAPIError) {
	var status string
	if response != nil {
		status = common.JsonRawMessageToString(response.Status)
		if apiErr := UpstreamBodyError(response.GetOpenAIError()); apiErr != nil {
			return true, false, apiErr
		}
	}
	if event == "error" || event == "response.error" || event == "response.failed" || status == "failed" {
		return true, false, types.NewErrorWithStatusCode(errors.New("upstream Responses request failed"), types.ErrorCodeBadResponse, http.StatusBadGateway, types.ErrOptionWithSkipRetry())
	}
	if event == "response.cancelled" || event == "response.canceled" || status == "cancelled" || status == "canceled" {
		if response == nil || response.Usage == nil || (response.Usage.InputTokens == 0 && response.Usage.OutputTokens == 0) {
			interrupted := ResponsesInterrupted(context.Canceled)
			interrupted.Failure = &types.FailureEvidence{Source: types.FailureUpstream, Reason: "upstream_canceled"}
			return true, true, interrupted
		}
		return true, true, nil
	}
	return event == "response.completed" || event == "response.done" || event == "response.incomplete", false, nil
}

// ResponsesStreamOutcome also checks the top-level error envelope used by SSE providers.
func ResponsesStreamOutcome(event *dto.ResponsesStreamResponse, raw string) (bool, bool, *types.NewAPIError) {
	if event.Type == "error" || event.Type == "response.error" || event.Type == "response.failed" || event.Type == "" {
		if apiErr := streamEnvelopeError(raw); apiErr != nil {
			return true, false, apiErr
		}
	}
	return ResponsesOutcome(event.Type, event.Response)
}

func streamEnvelopeError(raw string) *types.NewAPIError {
	var envelope struct {
		Error   any    `json:"error"`
		Type    string `json:"type"`
		Code    string `json:"code"`
		Message string `json:"message"`
	}
	if common.UnmarshalJsonStr(raw, &envelope) != nil {
		return nil
	}
	if envelope.Error != nil {
		return UpstreamBodyError(dto.GetOpenAIError(envelope.Error))
	}
	if envelope.Type == "error" {
		return UpstreamBodyError(&types.OpenAIError{Type: "error", Code: envelope.Code, Message: envelope.Message})
	}
	return nil
}

var ErrMissingTerminal = errors.New("upstream stream ended before a terminal event")

func ResponsesInterrupted(cause error) *types.NewAPIError {
	if errors.Is(cause, context.Canceled) {
		return types.NewErrorWithStatusCode(context.Canceled, types.ErrorCodeBadResponse, 499, types.ErrOptionWithSkipRetry())
	}
	if errors.Is(cause, context.DeadlineExceeded) {
		return types.NewErrorWithStatusCode(cause, types.ErrorCodeBadResponse, http.StatusGatewayTimeout, types.ErrOptionWithSkipRetry())
	}
	return types.NewErrorWithStatusCode(ErrMissingTerminal, types.ErrorCodeBadResponse, http.StatusBadGateway, types.ErrOptionWithSkipRetry())
}

// UpstreamBodyError handles errors delivered inside a successful HTTP transport.
func UpstreamBodyError(e *types.OpenAIError) *types.NewAPIError {
	if e == nil || (e.Message == "" && e.Type == "" && e.Code == nil) {
		return nil
	}
	status := http.StatusBadGateway
	if e.Type == "invalid_request_error" {
		status = http.StatusBadRequest
	}
	apiErr := types.WithOpenAIError(*e, status, types.ErrOptionWithSkipRetry())
	apiErr.Failure = &types.FailureEvidence{Source: types.FailureUpstream, Reason: "upstream_response"}
	return apiErr
}

// Chat upstreams can end with finish_reason, a final usage chunk, or [DONE].
// A role-only chunk followed by EOF is not sufficient to synthesize a completion.
type ChatStreamOutcome struct {
	finished  bool
	hasChoice bool
	Err       *types.NewAPIError
}

func (o *ChatStreamOutcome) Observe(chunk *dto.ChatCompletionsStreamResponse, raw string) {
	if len(chunk.Choices) > 0 {
		o.hasChoice = true
	}
	if chunk.IsFinished() {
		if *chunk.Choices[0].FinishReason == "error" {
			o.Err = types.NewErrorWithStatusCode(errors.New("upstream chat stream failed"), types.ErrorCodeBadResponse, http.StatusBadGateway, types.ErrOptionWithSkipRetry())
		}
		o.finished = true
	}
	if chunk.Usage != nil && (chunk.Usage.PromptTokens > 0 || chunk.Usage.CompletionTokens > 0) && len(chunk.Choices) == 0 {
		o.finished = true
	}
	if len(chunk.Choices) == 0 || o.Err != nil || strings.Contains(raw, `"error"`) {
		if err := streamEnvelopeError(raw); err != nil {
			o.Err = err
		}
	}
}

func (o *ChatStreamOutcome) Check(ctx context.Context, status *StreamStatus) *types.NewAPIError {
	if o.Err != nil {
		return o.Err
	}
	if o.finished || (o.hasChoice && status != nil && status.EndReason == StreamEndReasonDone) {
		return nil
	}
	return ResponsesInterrupted(ctx.Err())
}
