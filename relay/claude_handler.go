package relay

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/relay/claudethread"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/model_setting"
	"github.com/QuantumNous/new-api/setting/reasoning"
	"github.com/QuantumNous/new-api/types"

	"github.com/gin-gonic/gin"
)

func ClaudeHelper(c *gin.Context, info *relaycommon.RelayInfo) (newAPIError *types.NewAPIError) {

	info.InitChannelMeta(c)

	passthrough := model_setting.GetGlobalSettings().PassThroughRequestEnabled || info.ChannelSetting.PassThroughBodyEnabled
	viaResponses := !passthrough && service.ShouldChatCompletionsUseResponsesGlobal(info.ChannelId, info.ChannelType, info.OriginModelName)
	thread := claudethread.FromContext(c)
	nativeMessages := thread != nil && !viaResponses && claudethread.MessagesUpstream(info)
	if thread != nil {
		thread.BeginAttempt()
		c.Set("claude_thread_mode", "bridge")
	}

	claudeReq, ok := info.Request.(*dto.ClaudeRequest)

	if !ok {
		return types.NewErrorWithStatusCode(fmt.Errorf("invalid request type, expected *dto.ClaudeRequest, got %T", info.Request), types.ErrorCodeInvalidRequest, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
	}

	// The native adaptor maps model and reasoning options. Keep the raw
	// history out of its DTO copies, especially on a small continuation.
	input := *claudeReq
	if nativeMessages {
		input.Messages = nil
	}
	request, err := common.DeepCopy(&input)
	if err != nil {
		return types.NewError(fmt.Errorf("failed to copy request to ClaudeRequest: %w", err), types.ErrorCodeInvalidRequest, types.ErrOptionWithSkipRetry())
	}

	err = helper.ModelMappedHelper(c, info, request)
	if err != nil {
		return types.NewError(err, types.ErrorCodeChannelModelMappedError, types.ErrOptionWithSkipRetry())
	}

	adaptor := GetAdaptor(info.ApiType)
	if adaptor == nil {
		return types.NewError(fmt.Errorf("invalid api type: %d", info.ApiType), types.ErrorCodeInvalidApiType, types.ErrOptionWithSkipRetry())
	}
	adaptor.Init(info)

	if info.ApiType != constant.APITypeAnthropic {
		if request.MaxTokens == nil || *request.MaxTokens == 0 {
			defaultMaxTokens := uint(model_setting.GetClaudeSettings().GetDefaultMaxTokens(request.Model))
			request.MaxTokens = &defaultMaxTokens
		}

		if baseModel, effortLevel, ok := reasoning.TrimEffortSuffix(request.Model); ok && effortLevel != "" &&
			(strings.HasPrefix(request.Model, "claude-opus-4-6") ||
				strings.HasPrefix(request.Model, "claude-opus-4-7") ||
				strings.HasPrefix(request.Model, "claude-opus-4-8")) {
			request.Model = baseModel
			request.Thinking = &dto.Thinking{
				Type: "adaptive",
			}
			request.OutputConfig = json.RawMessage(fmt.Sprintf(`{"effort":"%s"}`, effortLevel))
			if strings.HasPrefix(request.Model, "claude-opus-4-7") ||
				strings.HasPrefix(request.Model, "claude-opus-4-8") {
				// Opus 4.7/4.8 reject non-default temperature/top_p/top_k with 400
				// and defaults display to "omitted"; restore the 4.6 visible summary.
				request.Thinking.Display = "summarized"
				request.Temperature = nil
				request.TopP = nil
				request.TopK = nil
			} else {
				request.Temperature = common.GetPointer[float64](1.0)
			}
			info.UpstreamModelName = request.Model
		} else if model_setting.GetClaudeSettings().ThinkingAdapterEnabled &&
			strings.HasSuffix(request.Model, "-thinking") {
			if request.Thinking == nil {
				baseModel := strings.TrimSuffix(request.Model, "-thinking")
				if strings.HasPrefix(baseModel, "claude-opus-4-7") ||
					strings.HasPrefix(baseModel, "claude-opus-4-8") {
					// Opus 4.7/4.8 reject thinking.type="enabled"; use adaptive at high effort.
					request.Thinking = &dto.Thinking{Type: "adaptive", Display: "summarized"}
					request.OutputConfig = json.RawMessage(`{"effort":"high"}`)
					request.Temperature = nil
					request.TopP = nil
					request.TopK = nil
				} else {
					// 因为BudgetTokens 必须大于1024
					if request.MaxTokens == nil || *request.MaxTokens < 1280 {
						request.MaxTokens = common.GetPointer[uint](1280)
					}

					// BudgetTokens 为 max_tokens 的 80%
					request.Thinking = &dto.Thinking{
						Type:         "enabled",
						BudgetTokens: common.GetPointer[int](int(float64(*request.MaxTokens) * model_setting.GetClaudeSettings().ThinkingAdapterBudgetTokensPercentage)),
					}
					// TODO: 临时处理
					// https://docs.anthropic.com/en/docs/build-with-claude/extended-thinking#important-considerations-when-using-extended-thinking
					request.Temperature = common.GetPointer[float64](1.0)
				}
			}
			if !model_setting.ShouldPreserveThinkingSuffix(info.OriginModelName) {
				request.Model = strings.TrimSuffix(request.Model, "-thinking")
			}
			info.UpstreamModelName = request.Model
		}

	}

	if info.ChannelSetting.SystemPrompt != "" {
		if request.System == nil {
			request.SetStringSystem(info.ChannelSetting.SystemPrompt)
		} else if info.ChannelSetting.SystemPromptOverride {
			common.SetContextKey(c, constant.ContextKeySystemPromptOverride, true)
			if request.IsStringSystem() {
				existing := strings.TrimSpace(request.GetStringSystem())
				if existing == "" {
					request.SetStringSystem(info.ChannelSetting.SystemPrompt)
				} else {
					request.SetStringSystem(info.ChannelSetting.SystemPrompt + "\n" + existing)
				}
			} else {
				systemContents := request.ParseSystem()
				newSystem := dto.ClaudeMediaMessage{Type: dto.ContentTypeText}
				newSystem.SetText(info.ChannelSetting.SystemPrompt)
				if len(systemContents) == 0 {
					request.System = []dto.ClaudeMediaMessage{newSystem}
				} else {
					request.System = append([]dto.ClaudeMediaMessage{newSystem}, systemContents...)
				}
			}
		}
	}

	if viaResponses {
		result, convErr := service.ConvertRequest(c, info, types.RelayFormatOpenAI, request)
		if convErr != nil {
			return types.NewError(convErr, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
		}
		openAIRequest, ok := result.Value.(*dto.GeneralOpenAIRequest)
		if !ok {
			return types.NewError(fmt.Errorf("expected OpenAI chat completions request, got %T", result.Value), types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
		}

		usage, newApiErr := chatCompletionsViaResponses(c, info, adaptor, openAIRequest)
		if newApiErr != nil {
			return newApiErr
		}

		if thread != nil && !thread.Complete() {
			return thread.Interrupted(c.Request.Context())
		}
		service.PostTextConsumeQuota(c, info, usage, nil)
		return nil
	}

	var requestBody io.Reader
	var jsonData []byte
	if passthrough {
		storage, err := common.GetBodyStorage(c)
		if err != nil {
			return types.NewErrorWithStatusCode(err, types.ErrorCodeReadRequestBodyFailed, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
		}
		mimic := relaycommon.ShouldMimicClaudeCode(info) && !relaycommon.IsIncomingClaudeCodeRequest(c, info)
		if mimic || thread != nil {
			rawBytes, bErr := storage.Bytes()
			if bErr != nil {
				return types.NewErrorWithStatusCode(bErr, types.ErrorCodeReadRequestBodyFailed, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
			}
			jsonData = rawBytes
			if thread != nil {
				jsonData, err = thread.PatchPassthrough(jsonData, nativeMessages)
				if err != nil {
					return types.NewError(err, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
				}
			}
			if mimic {
				jsonData, err = relaycommon.ApplyClaudeCodeMimicBody(jsonData, c, info)
				if err != nil {
					return types.NewError(err, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
				}
			}
		} else {
			info.UpstreamRequestBodySize = storage.Size()
			requestBody = common.ReaderOnly(storage)
		}
	} else {
		convertedRequest, err := adaptor.ConvertClaudeRequest(c, info, request)
		if err != nil {
			return types.NewError(err, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
		}
		relaycommon.AppendRequestConversionFromRequest(info, convertedRequest)
		jsonData, err = common.Marshal(convertedRequest)
		if err != nil {
			return types.NewError(err, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
		}
		// remove disabled fields for Claude API
		jsonData, err = relaycommon.RemoveDisabledFields(jsonData, info.ChannelOtherSettings, info.ChannelSetting.PassThroughBodyEnabled)
		if err != nil {
			return types.NewError(err, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
		}

		if relaycommon.ShouldMimicClaudeCode(info) {
			jsonData, err = relaycommon.ApplyClaudeCodeMimicBody(jsonData, c, info)
			if err != nil {
				return types.NewError(err, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
			}
		}

		// apply param override
		if len(info.ParamOverride) > 0 {
			if nativeMessages {
				jsonData, err = thread.WithMessages(jsonData)
				if err != nil {
					return types.NewError(err, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
				}
			}
			jsonData, err = relaycommon.ApplyParamOverrideWithRelayInfo(jsonData, info)
			if err != nil {
				return newAPIErrorFromParamOverride(err)
			}
		}
	}

	if nativeMessages {
		requestBody = thread.Body(jsonData, !passthrough && len(info.ParamOverride) > 0)
	} else if jsonData != nil {
		if thread == nil {
			logger.LogDebug(c, "requestBody: %s", jsonData)
		}
		body, size, closer, err := relaycommon.NewOutboundJSONBody(jsonData)
		if err != nil {
			return types.NewError(err, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
		}
		defer closer.Close()
		jsonData = nil
		info.UpstreamRequestBodySize = size
		requestBody = body
	}

	statusCodeMappingStr := c.GetString("status_code_mapping")
	var httpResp *http.Response
	resp, err := adaptor.DoRequest(c, info, requestBody)
	if err != nil {
		return types.NewOpenAIError(err, types.ErrorCodeDoRequestFailed, http.StatusInternalServerError)
	}

	if resp != nil {
		httpResp = resp.(*http.Response)
		info.IsStream = info.IsStream || strings.HasPrefix(httpResp.Header.Get("Content-Type"), "text/event-stream")
		if httpResp.StatusCode != http.StatusOK {
			newAPIError = service.RelayErrorHandler(c.Request.Context(), httpResp, false)
			// reset status code 重置状态码
			service.ResetStatusCode(newAPIError, statusCodeMappingStr)
			return newAPIError
		}
	}

	if err := service.PrepareUsageAdjustment(httpResp, info); err != nil {
		if httpResp != nil && httpResp.Body != nil {
			httpResp.Body.Close()
		}
		return types.NewError(err, types.ErrorCodeBadResponseBody, types.ErrOptionWithSkipRetry())
	}

	usage, newAPIError := adaptor.DoResponse(c, httpResp, info)
	if newAPIError != nil {
		// reset status code 重置状态码
		service.ResetStatusCode(newAPIError, statusCodeMappingStr)
		return newAPIError
	}

	if thread != nil && !thread.Complete() {
		return thread.Interrupted(c.Request.Context())
	}
	service.PostTextConsumeQuota(c, info, usage.(*dto.Usage), nil)
	return nil
}
