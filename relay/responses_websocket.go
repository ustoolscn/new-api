package relay

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"reflect"
	"runtime/debug"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/QuantumNous/new-api/common"
	appconstant "github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	perfmetrics "github.com/QuantumNous/new-api/pkg/perf_metrics"
	"github.com/QuantumNous/new-api/pkg/wsmanager"
	relaychannel "github.com/QuantumNous/new-api/relay/channel"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/service/relayconvert"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/model_setting"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/QuantumNous/new-api/types"

	"github.com/gin-gonic/gin"
	"github.com/gorilla/websocket"
	"github.com/tidwall/gjson"
	"github.com/tidwall/sjson"
)

const (
	responsesWSEventTypeResponseCreate    = "response.create"
	responsesWSEventTypeResponseCancel    = "response.cancel"
	responsesWSEventTypeResponseInterrupt = "response.interrupt"

	responsesWSWriteTimeout         = 30 * time.Second
	responsesWSKeepaliveInterval    = 20 * time.Second
	responsesWSKeepaliveWriteTimout = 5 * time.Second
	responsesWSUpstreamHTTPOnlyTTL  = 10 * time.Minute
)

type responsesWSTransportMode int

const (
	responsesWSTransportUnbound responsesWSTransportMode = iota
	responsesWSTransportPassthrough
	responsesWSTransportHTTPBridge
)

// ResponsesWSRequestRunner executes standard auth, rate-limit, concurrency-limit
// and cleanup middleware around a single response.create turn.
type ResponsesWSRequestRunner func(req *http.Request, requestID string, handle func(*gin.Context) *types.NewAPIError) *types.NewAPIError

// ResponsesWSDeps provides controller-layer hooks (channel context setup and
// error processing) without introducing a circular import between relay and
// controller/middleware.
type ResponsesWSDeps struct {
	SetupChannelContext func(c *gin.Context, ch *model.Channel, modelName string) *types.NewAPIError
	ProcessChannelError func(c *gin.Context, chErr types.ChannelError, apiErr *types.NewAPIError)
	ShouldRetry         func(c *gin.Context, apiErr *types.NewAPIError, remaining int) bool
}

type responsesWSCreateEnvelope struct {
	Type     string          `json:"type"`
	EventID  string          `json:"event_id,omitempty"`
	StreamID json.RawMessage `json:"stream_id,omitempty"`
	Generate json.RawMessage `json:"generate,omitempty"`
	Response json.RawMessage `json:"response,omitempty"`
}

type responsesWSCreateRequest struct {
	Request  dto.OpenAIResponsesRequest
	Body     []byte
	Generate json.RawMessage
	StreamID string
	EventID  string
}

type responsesWSErrorEvent struct {
	Type       string             `json:"type"`
	Status     int                `json:"status,omitempty"`
	EventID    string             `json:"event_id,omitempty"`
	StreamID   string             `json:"stream_id,omitempty"`
	ResponseID string             `json:"response_id,omitempty"`
	Error      *types.OpenAIError `json:"error"`
}

type responsesWSMessage struct {
	kind int
	body []byte
	err  error
}

type responsesWSControl struct {
	eventType string
	body      []byte
	eventID   string
	streamID  string
}

type responsesWSCallState struct {
	inbox       chan responsesWSMessage
	controls    chan responsesWSControl
	done        chan struct{}
	terminal    *responsesWSMessage
	closeCode   int
	closeReason string

	cancelMu       sync.Mutex
	httpTurnCancel context.CancelFunc
	httpCancelled  bool
}

func (st *responsesWSCallState) setHTTPTurnCancel(cancel context.CancelFunc) {
	st.cancelMu.Lock()
	st.httpTurnCancel = cancel
	alreadyCancelled := st.httpCancelled
	st.cancelMu.Unlock()
	if alreadyCancelled && cancel != nil {
		cancel()
	}
}

func (st *responsesWSCallState) cancelRequested() bool {
	st.cancelMu.Lock()
	defer st.cancelMu.Unlock()
	return st.httpCancelled
}

func (st *responsesWSCallState) cancelHTTPTurn() bool {
	st.cancelMu.Lock()
	st.httpCancelled = true
	cancel := st.httpTurnCancel
	st.cancelMu.Unlock()
	if cancel != nil {
		cancel()
		return true
	}
	return false
}

type responsesWSSession struct {
	ctx            context.Context
	cancel         context.CancelFunc
	client         *websocket.Conn
	runner         ResponsesWSRequestRunner
	deps           ResponsesWSDeps
	request        *http.Request
	requestID      string
	nextEventIndex int
	workers        sync.WaitGroup
	closeOnce      sync.Once

	clientWriteMu sync.Mutex
	turnRespBytes atomic.Int64
	targetWriteMu sync.Mutex
	connectionMu  sync.Mutex
	target        *websocket.Conn
	unregister    func()
	// Protected by connectionMu: snapshot of whether idle/channel-close disconnects
	// can detach the upstream socket without killing the client WebSocket.
	hotFallbackEligible          bool
	hotFallbackAllowChannelClose bool
	passthroughDetached          bool
	detachedReason               string
	detachedExcludeChannel       bool
	detachedAllowSameHTTP        bool

	stateMu sync.Mutex
	current *responsesWSCallState

	// Fields below are owned exclusively by the serial turn worker.
	transport                responsesWSTransportMode
	bridge                   *responsesWSBridgeState
	preferredBridgeChannelID int

	lastResponseID        string
	lockedModel           string
	lockedChannelID       int
	lockedGroup           string
	lockedKey             string
	lockedKeyIndex        int
	lockedWSMode          string
	lockedSpecificChannel bool
	lockedContext         map[appconstant.ContextKey]any
}

// ResponsesWebSocketHelper manages a persistent /v1/responses WebSocket session,
// transparently supporting both native upstream WS passthrough and cloud-side
// incremental-to-HTTP bridging (http_bridge) with automatic capability fallback.
func ResponsesWebSocketHelper(c *gin.Context, client *websocket.Conn, runner ResponsesWSRequestRunner, deps ResponsesWSDeps) *types.NewAPIError {
	ctx, cancel := context.WithCancel(c.Request.Context())
	s := &responsesWSSession{
		ctx:       ctx,
		cancel:    cancel,
		client:    client,
		runner:    runner,
		deps:      deps,
		request:   c.Request.Clone(ctx),
		requestID: c.GetString(common.RequestIdKey),
		bridge:    newResponsesWSBridgeState(),
	}
	if s.requestID == "" {
		s.requestID = common.NewRequestId()
	}

	maxMB := appconstant.MaxRequestBodyMB
	if maxMB <= 0 {
		maxMB = 128
	}
	client.SetReadLimit(int64(maxMB) << 20)
	client.SetPongHandler(func(string) error {
		return nil
	})

	s.startClientKeepalive()

	defer func() {
		s.shutdown(websocket.CloseNormalClosure, "")
		s.workers.Wait()
		s.bridge.Close()
	}()

	for {
		_, message, err := client.ReadMessage()
		if err != nil {
			return nil
		}
		envelope, streamID, err := parseResponsesWSEnvelope(message)
		if err != nil {
			s.sendError(envelope.EventID, streamID, newResponsesWSInvalidRequestError(err))
			continue
		}

		switch envelope.Type {
		case responsesWSEventTypeResponseCreate:
			state := &responsesWSCallState{
				inbox:    make(chan responsesWSMessage, 16),
				controls: make(chan responsesWSControl, 1),
				done:     make(chan struct{}),
			}
			if !s.tryReserveCurrent(state) {
				s.sendError(envelope.EventID, streamID, types.NewErrorWithStatusCode(
					errors.New("another response.create is already in progress on this websocket connection"),
					types.ErrorCodeInvalidRequest,
					http.StatusConflict,
					types.ErrOptionWithSkipRetry(),
				))
				continue
			}
			turnRequestID := fmt.Sprintf("%s-ws-%d", s.requestID, s.nextEventIndex)
			s.nextEventIndex++
			s.workers.Add(1)
			go func() {
				defer s.workers.Done()
				s.runTurn(state, message, envelope, streamID, turnRequestID)
			}()

		case responsesWSEventTypeResponseCancel, responsesWSEventTypeResponseInterrupt:
			state := s.getCurrent()
			if state == nil {
				s.sendError(envelope.EventID, streamID, newResponsesWSInvalidRequestError(
					fmt.Errorf("no active response to %s", envelope.Type),
				))
				continue
			}
			// If an HTTP bridge turn is active, cancel its upstream HTTP context right away.
			state.cancelHTTPTurn()
			select {
			case state.controls <- responsesWSControl{
				eventType: envelope.Type,
				body:      bytes.Clone(message),
				eventID:   envelope.EventID,
				streamID:  streamID,
			}:
			case <-state.done:
			case <-s.ctx.Done():
				return nil
			default:
				s.sendError(envelope.EventID, streamID, newResponsesWSInvalidRequestError(errors.New("a response control event is already pending")))
			}

		default:
			s.sendError(envelope.EventID, streamID, newResponsesWSInvalidRequestError(
				fmt.Errorf("unsupported websocket event %q", envelope.Type),
			))
		}
	}
}

func (s *responsesWSSession) startClientKeepalive() {
	s.workers.Add(1)
	go func() {
		defer s.workers.Done()
		ticker := time.NewTicker(responsesWSKeepaliveInterval)
		defer ticker.Stop()
		for {
			select {
			case <-ticker.C:
				if err := s.writeClientPing(); err != nil {
					s.shutdown(websocket.CloseGoingAway, "client keepalive failed")
					return
				}
			case <-s.ctx.Done():
				return
			}
		}
	}()
}

func (s *responsesWSSession) runTurn(state *responsesWSCallState, message []byte, envelope responsesWSCreateEnvelope, streamID string, requestID string) {
	create, parseErr := normalizeResponsesWSCreateEvent(message, envelope, streamID)
	var apiErr *types.NewAPIError

	defer func() {
		if recovered := recover(); recovered != nil {
			common.SysError(fmt.Sprintf("responses websocket turn panic: %v\n%s", recovered, debug.Stack()))
			apiErr = types.NewError(fmt.Errorf("responses websocket turn panic: %v", recovered), types.ErrorCodeBadResponse, types.ErrOptionWithSkipRetry())
			state.closeCode = websocket.CloseInternalServerErr
		}

		outgoing := state.terminal
		if apiErr != nil {
			if body, err := buildResponsesWSErrorPayload(envelope.EventID, streamID, apiErr); err == nil {
				outgoing = &responsesWSMessage{kind: websocket.TextMessage, body: body}
			}
		}

		// Hold both locks while writing the terminal event and releasing s.current
		// so a fast follow-up response.create cannot race turn completion.
		s.clientWriteMu.Lock()
		s.stateMu.Lock()
		if outgoing != nil {
			if err := s.client.SetWriteDeadline(time.Now().Add(responsesWSWriteTimeout)); err != nil {
				state.closeCode = websocket.CloseInternalServerErr
			} else if err := s.client.WriteMessage(outgoing.kind, outgoing.body); err != nil {
				state.closeCode = websocket.CloseInternalServerErr
			}
		}
		if state.closeCode != 0 {
			s.shutdown(state.closeCode, state.closeReason)
		}
		s.current = nil
		close(state.done)
		s.stateMu.Unlock()
		s.clientWriteMu.Unlock()
	}()

	s.turnRespBytes.Store(0)
	req := s.request.Clone(s.ctx)
	reqBodyBytes := message
	if parseErr == nil && len(create.Body) > 0 {
		reqBodyBytes = create.Body
	}
	req.Body = io.NopCloser(bytes.NewReader(reqBodyBytes))
	req.ContentLength = int64(len(reqBodyBytes))
	req.Header.Set("Content-Type", "application/json")

	apiErr = s.runner(req, requestID, func(c *gin.Context) *types.NewAPIError {
		common.SetRequestTrafficBytes(c, int64(len(message)))
		if parseErr != nil {
			return newResponsesWSInvalidRequestError(parseErr)
		}
		return s.runCall(c, state, create)
	})
	if apiErr != nil && (apiErr.StatusCode == http.StatusUnauthorized || apiErr.StatusCode == http.StatusForbidden) {
		state.closeCode = websocket.ClosePolicyViolation
	}
}

func (s *responsesWSSession) runCall(c *gin.Context, state *responsesWSCallState, create responsesWSCreateRequest) (apiErr *types.NewAPIError) {
	modelName := strings.TrimSpace(create.Request.Model)
	if modelName == "" {
		return newResponsesWSInvalidRequestError(errors.New("model is required"))
	}
	if s.transport == responsesWSTransportPassthrough && s.lockedModel != "" && modelName != s.lockedModel {
		return newResponsesWSInvalidRequestError(fmt.Errorf("responses websocket connection is locked to model %q", s.lockedModel))
	}

	if err := checkResponsesWSModelAccess(c, modelName); err != nil {
		return err
	}

	common.SetContextKey(c, appconstant.ContextKeyOriginalModel, modelName)
	common.SetContextKey(c, appconstant.ContextKeyRequestStartTime, time.Now())
	common.SetContextKey(c, appconstant.ContextKeyIsStream, true)
	c.Set("relay_mode", relayconstant.RelayModeResponses)

	// Mandatory prompt sensitive-word / moderation checks MUST run before any branch
	// (including local generate=false prewarm) so disallowed text or images can never
	// be smuggled into bridge replay history or forwarded over WebSocket.
	needSensitiveCheck := setting.ShouldCheckPromptSensitive()
	needModerationCheck := setting.ModerationEnabled
	var meta *types.TokenCountMeta
	if needSensitiveCheck || needModerationCheck || appconstant.CountToken {
		meta = create.Request.GetTokenCountMeta()
	} else {
		meta = &types.TokenCountMeta{TokenType: types.TokenTypeTokenizer}
	}

	if needSensitiveCheck && meta != nil {
		if contains, words := service.CheckSensitiveText(meta.CombineText); contains {
			logger.LogWarn(c, fmt.Sprintf("user sensitive words detected: %s", strings.Join(words, ", ")))
			rejectErr := types.NewErrorWithStatusCode(service.SensitiveWordsError(words), types.ErrorCodeSensitiveWordsDetected, http.StatusForbidden, types.ErrOptionWithSkipRetry())
			recordResponsesWSPrecheckErrorLog(c, modelName, rejectErr, map[string]any{
				"reject_reason":   "sensitive_words_detected",
				"sensitive_words": words,
			})
			return rejectErr
		}
	}
	if needModerationCheck {
		modResult, modErr := service.ModerateRelayRequest(c.Request.Context(), &create.Request, meta)
		if modErr != nil {
			diagnostics := responsesWSModerationDiagnostics(modelName, meta)
			modResult = service.NewModerationErrorResultWithDiagnostics(modErr, diagnostics)
			logger.LogError(c, fmt.Sprintf("moderation check failed: %s, diagnostics=%s", modErr.Error(), service.FormatModerationDiagnostics(diagnostics)))
			if service.ModerationFailureModeClosed() {
				rejectErr := types.NewErrorWithStatusCode(errors.New("moderation check failed (审核服务异常，未能完成内容审核)"), types.ErrorCodeInvalidRequest, http.StatusForbidden, types.ErrOptionWithSkipRetry())
				recordResponsesWSModerationErrorLog(c, modelName, rejectErr, modResult, modErr)
				return rejectErr
			}
			c.Set("moderation_result", modResult)
		} else if modResult != nil && modResult.Action == "block" {
			logger.LogWarn(c, fmt.Sprintf("moderation blocked request: %s", strings.Join(modResult.BlockedCategories, ", ")))
			rejectErr := types.NewErrorWithStatusCode(modResult.BlockError(), types.ErrorCodeInvalidRequest, http.StatusForbidden, types.ErrOptionWithSkipRetry())
			recordResponsesWSModerationErrorLog(c, modelName, rejectErr, modResult, nil)
			return rejectErr
		} else if modResult != nil && modResult.Action == "warn" {
			c.Set("moderation_result", modResult)
			logger.LogWarn(c, fmt.Sprintf("moderation flagged request: %s", strings.Join(modResult.FlaggedCategories, ", ")))
		} else if modResult != nil {
			c.Set("moderation_result", modResult)
		}
	}

	// Fast local prewarm if session is already in http_bridge mode and generate=false.
	if s.transport == responsesWSTransportHTTPBridge && isResponsesWSGenerateFalse(create.Generate) {
		return s.handleLocalPrewarm(state, create)
	}

	// Dispatch based on current session transport binding.
	switch s.transport {
	case responsesWSTransportPassthrough:
		return s.runLockedPassthroughTurn(c, state, create, meta)
	case responsesWSTransportHTTPBridge:
		return s.runHTTPBridgeTurn(c, state, create, meta, nil)
	default:
		return s.runInitialTurn(c, state, create, meta)
	}
}

func (s *responsesWSSession) prepareTurnBilling(c *gin.Context, req *dto.OpenAIResponsesRequest, meta *types.TokenCountMeta) (*relaycommon.RelayInfo, *types.NewAPIError) {
	info := relaycommon.GenRelayInfoResponses(c, req)
	info.IsStream = true
	info.InitChannelMeta(c)

	tokens, err := service.EstimateRequestToken(c, meta, info)
	if err != nil {
		return nil, types.NewError(err, types.ErrorCodeCountTokenFailed, types.ErrOptionWithSkipRetry())
	}
	info.SetEstimatePromptTokens(tokens)

	priceData, err := helper.ModelPriceHelper(c, info, tokens, meta)
	if err != nil {
		return nil, types.NewError(err, types.ErrorCodeModelPriceError, types.ErrOptionWithStatusCode(http.StatusBadRequest), types.ErrOptionWithSkipRetry())
	}
	if !priceData.FreeModel {
		if apiErr := service.PreConsumeBilling(c, priceData.QuotaToPreConsume, info); apiErr != nil {
			return nil, apiErr
		}
	}
	return info, nil
}

func (s *responsesWSSession) refundBillingOnError(c *gin.Context, info *relaycommon.RelayInfo, apiErr *types.NewAPIError) *types.NewAPIError {
	if apiErr == nil || info == nil {
		return apiErr
	}
	apiErr = service.NormalizeViolationFeeError(apiErr)
	if info.Billing != nil {
		info.Billing.Refund(c)
	}
	service.ChargeViolationFeeIfNeeded(c, info, apiErr)
	return apiErr
}

// runInitialTurn handles the first turn on an unbound WebSocket connection.
// It inspects the selected channel's ResponsesWebSocketMode (auto / passthrough
// / http_bridge / off) and automatically falls back from passthrough to
// http_bridge when an upstream does not support Responses WebSocket upgrades.
func (s *responsesWSSession) runInitialTurn(c *gin.Context, state *responsesWSCallState, create responsesWSCreateRequest, meta *types.TokenCountMeta) (apiErr *types.NewAPIError) {
	modelName := create.Request.Model
	usingGroup := common.GetContextKeyString(c, appconstant.ContextKeyUsingGroup)
	retryParam := &service.RetryParam{
		Ctx:               c,
		TokenGroup:        usingGroup,
		ModelName:         modelName,
		RequestPath:       "/v1/responses",
		Retry:             common.GetPointer(0),
		ExcludeChannelIds: map[int]bool{},
	}

	var info *relaycommon.RelayInfo
	defer func() {
		if apiErr != nil {
			apiErr = s.refundBillingOnError(c, info, apiErr)
		}
	}()

	var lastErr *types.NewAPIError
	maxAttempts := common.RetryTimes + 1
	// Allow skipping channels configured with mode="off" without consuming retries.
	offSkips := 0
	const maxOffSkips = 32

	for retryParam.GetRetry() < maxAttempts {
		ch, selectErr := s.selectChannelForWS(c, modelName, retryParam)
		if selectErr != nil {
			if lastErr != nil {
				return lastErr
			}
			return selectErr
		}

		wsMode := ch.GetSetting().EffectiveResponsesWebSocketMode()
		if wsMode == dto.ResponsesWebSocketModeOff {
			retryParam.ExcludeChannelIds[ch.Id] = true
			offSkips++
			if offSkips >= maxOffSkips {
				return types.NewErrorWithStatusCode(
					fmt.Errorf("no channel enabled for Responses WebSocket for model %s", modelName),
					types.ErrorCodeGetChannelFailed,
					http.StatusServiceUnavailable,
					types.ErrOptionWithSkipRetry(),
				)
			}
			continue
		}

		if err := s.setupChannelContext(c, ch, modelName); err != nil {
			return err
		}
		retryParam.ExcludeChannelIds[ch.Id] = true
		appendUsedChannel(c, ch.Id)

		if info == nil {
			var billErr *types.NewAPIError
			info, billErr = s.prepareTurnBilling(c, &create.Request, meta)
			if billErr != nil {
				return billErr
			}
		} else {
			info.InitChannelMeta(c)
			info.PriceData.GroupRatioInfo = helper.HandleGroupRatio(c, info)
		}
		info.RetryIndex = retryParam.GetRetry()

		shouldTryPassthrough := false
		switch wsMode {
		case dto.ResponsesWebSocketModePassthrough:
			shouldTryPassthrough = true
		case dto.ResponsesWebSocketModeHTTPBridge:
			shouldTryPassthrough = false
		default: // auto
			shouldTryPassthrough = channelSupportsNativeResponsesWS(ch.Type, ch.GetOtherSettings(), "/v1/responses", modelName) &&
				!wsmanager.IsUpstreamHTTPOnly(ch.Id, ch.GetBaseURL()) &&
				int64(len(create.Body)) < responsesWSHTTPBridgeThresholdBytes()
		}

		if !shouldTryPassthrough {
			// Bind this connection to http_bridge and execute immediately on this channel.
			s.transport = responsesWSTransportHTTPBridge
			s.preferredBridgeChannelID = ch.Id
			if isResponsesWSGenerateFalse(create.Generate) {
				if info != nil && info.Billing != nil {
					info.Billing.Refund(c)
					info.Billing = nil
				}
				return s.handleLocalPrewarm(state, create)
			}
			// Hand off prepared billing ownership to runHTTPBridgeTurnWithPreparedBilling.
			handOffInfo := info
			info = nil
			return s.runHTTPBridgeTurnWithPreparedBilling(c, state, create, handOffInfo, ch, retryParam, 0)
		}

		// Try dialing upstream WebSocket (passthrough).
		info.BeginAttempt()
		adaptor := GetAdaptor(info.ApiType)
		if adaptor == nil {
			return types.NewError(fmt.Errorf("invalid api type: %d", info.ApiType), types.ErrorCodeInvalidApiType, types.ErrOptionWithSkipRetry())
		}
		adaptor.Init(info)

		payload, buildErr := buildResponsesWSPassthroughPayload(c, info, adaptor, create)
		if buildErr != nil {
			return buildErr
		}

		target, handshakeResp, dialErr := relaychannel.DoResponsesWssRequest(adaptor, c, info)
		if dialErr != nil {
			if handshakeResp != nil && handshakeResp.Body != nil {
				_ = handshakeResp.Body.Close()
			}
			// In auto mode, if the upstream clearly does not support WebSocket upgrades,
			// cache this fact and seamlessly switch to http_bridge on the same channel!
			if wsMode == dto.ResponsesWebSocketModeAuto && isUnsupportedWebSocketHandshake(handshakeResp, dialErr) {
				wsmanager.MarkUpstreamHTTPOnly(ch.Id, ch.GetBaseURL(), responsesWSUpstreamHTTPOnlyTTL)
				logger.LogInfo(c, fmt.Sprintf("responses ws auto-fallback to http_bridge for channel #%d (%s): %v", ch.Id, ch.Name, dialErr))
				info.RequestConversionChain = nil
				info.InitRequestConversionChain()
				handOffInfo := info
				info = nil
				return s.fallbackToHTTPBridge(c, state, create, handOffInfo, ch, retryParam)
			}

			// Otherwise treat as a normal upstream failure and allow channel failover.
			statusCode := http.StatusBadGateway
			if handshakeResp != nil && handshakeResp.StatusCode >= 400 {
				statusCode = handshakeResp.StatusCode
			}
			callErr := types.NewErrorWithStatusCode(dialErr, types.ErrorCodeDoRequestFailed, statusCode)
			if handshakeResp != nil && handshakeResp.StatusCode >= 400 {
				callErr.Failure = &types.FailureEvidence{Source: types.FailureUpstream, Reason: "upstream_http", UpstreamStatus: handshakeResp.StatusCode}
			}
			service.ResetStatusCode(callErr, c.GetString("status_code_mapping"))
			lastErr = callErr
			info.LastError = callErr
			if service.IsUpstreamAvailabilityError(callErr) {
				perfmetrics.RecordFailedAttempt(info, ch.Id)
			}
			s.notifyChannelError(c, ch, info, callErr)
			if s.canRetry(c, callErr, common.RetryTimes-retryParam.GetRetry()) {
				retryParam.IncreaseRetry()
				continue
			}
			return callErr
		}

		// Handshake succeeded — tentatively bind upstream WS and stream the first turn.
		if !s.setTarget(target) {
			return types.NewError(context.Canceled, types.ErrorCodeBadResponse, types.ErrOptionWithSkipRetry())
		}
		if err := s.writeTarget(websocket.TextMessage, payload); err != nil {
			s.detachTarget(target)
			s.resetPassthroughBinding()
			info.StreamStatus = nil
			info.RequestConversionChain = nil
			info.InitRequestConversionChain()
			c.Set("responses_ws_mode", "")
			if wsMode == dto.ResponsesWebSocketModeAuto {
				wsmanager.MarkUpstreamHTTPOnly(ch.Id, ch.GetBaseURL(), responsesWSUpstreamHTTPOnlyTTL)
				logger.LogInfo(c, fmt.Sprintf("responses ws auto-fallback to http_bridge for channel #%d (%s) after initial write failure: %v", ch.Id, ch.Name, err))
				handOffInfo := info
				info = nil
				return s.fallbackToHTTPBridge(c, state, create, handOffInfo, ch, retryParam)
			}
			callErr := types.NewErrorWithStatusCode(err, types.ErrorCodeDoRequestFailed, http.StatusBadGateway)
			service.ResetStatusCode(callErr, c.GetString("status_code_mapping"))
			lastErr = callErr
			info.LastError = callErr
			if service.IsUpstreamAvailabilityError(callErr) {
				perfmetrics.RecordFailedAttempt(info, ch.Id)
			}
			s.notifyChannelError(c, ch, info, callErr)
			if s.canRetry(c, callErr, common.RetryTimes-retryParam.GetRetry()) {
				retryParam.IncreaseRetry()
				continue
			}
			return callErr
		}

		s.transport = responsesWSTransportPassthrough
		s.lockedModel = modelName
		s.lockedChannelID = ch.Id
		s.lockedGroup = info.UsingGroup
		s.lockedKey = info.ApiKey
		s.lockedKeyIndex = info.ChannelMultiKeyIndex
		s.lockedWSMode = wsMode
		_, s.lockedSpecificChannel = common.GetContextKey(c, appconstant.ContextKeyTokenSpecificChannelId)
		s.lockedContext = captureLockedChannelContext(c)
		s.refreshHotFallbackEligibility()
		s.registerChannelClose(ch.Id)
		s.startTargetReader(target)

		if !info.IsChannelTest {
			model.MarkRouteActivity(info.UsingGroup, ch.Id)
		}

		var shadowTurn *responsesWSPreparedBridgeTurn
		if wsMode == dto.ResponsesWebSocketModeAuto {
			shadowTurn = s.preparePassthroughShadowTurn(create)
		}

		c.Set("responses_ws_mode", dto.ResponsesWebSocketModePassthrough)
		res := s.streamPassthroughTurn(c, state, info, create, shadowTurn)
		if !res.earlyFailure {
			return res.apiErr
		}

		// Upstream closed or rejected the turn before sending any response.* event.
		// Detach the failed upstream WS without closing the client connection so we
		// can seamlessly fall back to http_bridge (in auto mode) or fail over to
		// another channel without recording a bogus $0 consumption log.
		s.detachTarget(target)
		drainStateInbox(state)
		s.resetPassthroughBinding()
		info.StreamStatus = nil
		info.RequestConversionChain = nil
		info.InitRequestConversionChain()
		c.Set("responses_ws_mode", "")

		if wsMode == dto.ResponsesWebSocketModeAuto && res.fallbackToBridge {
			wsmanager.MarkUpstreamHTTPOnly(ch.Id, ch.GetBaseURL(), responsesWSUpstreamHTTPOnlyTTL)
			logger.LogInfo(c, fmt.Sprintf("responses ws auto-fallback to http_bridge for channel #%d (%s) after early upstream failure: %s", ch.Id, ch.Name, res.fallbackReason))
			handOffInfo := info
			info = nil
			return s.fallbackToHTTPBridge(c, state, create, handOffInfo, ch, retryParam)
		}

		callErr := res.apiErr
		if callErr == nil {
			callErr = types.NewErrorWithStatusCode(errors.New("upstream websocket closed before response started"), types.ErrorCodeDoRequestFailed, http.StatusBadGateway)
		}
		service.ResetStatusCode(callErr, c.GetString("status_code_mapping"))
		lastErr = callErr
		info.LastError = callErr
		if service.IsUpstreamAvailabilityError(callErr) {
			perfmetrics.RecordFailedAttempt(info, ch.Id)
		}
		s.notifyChannelError(c, ch, info, callErr)
		if s.canRetry(c, callErr, common.RetryTimes-retryParam.GetRetry()) {
			retryParam.IncreaseRetry()
			continue
		}
		return callErr
	}

	if lastErr != nil {
		if info != nil && service.IsUpstreamAvailabilityError(lastErr) {
			perfmetrics.RecordFinalFailure(info)
		}
		return lastErr
	}
	return types.NewErrorWithStatusCode(
		fmt.Errorf("failed to select available channel for model %s", modelName),
		types.ErrorCodeGetChannelFailed,
		http.StatusServiceUnavailable,
		types.ErrOptionWithSkipRetry(),
	)
}

func (s *responsesWSSession) fallbackToHTTPBridge(
	c *gin.Context,
	state *responsesWSCallState,
	create responsesWSCreateRequest,
	info *relaycommon.RelayInfo,
	ch *model.Channel,
	retryParam *service.RetryParam,
) *types.NewAPIError {
	s.transport = responsesWSTransportHTTPBridge
	s.preferredBridgeChannelID = ch.Id
	if isResponsesWSGenerateFalse(create.Generate) {
		if info != nil && info.Billing != nil {
			info.Billing.Refund(c)
			info.Billing = nil
		}
		return s.handleLocalPrewarm(state, create)
	}
	return s.runHTTPBridgeTurnWithPreparedBilling(c, state, create, info, ch, retryParam, 0)
}

type passthroughDetachedError struct {
	reason           string
	fromChannelClose bool
	excludeChannel   bool
	allowSameHTTP    bool
	cause            error
}

func (e *passthroughDetachedError) Error() string {
	if e.reason != "" {
		return e.reason
	}
	if e.cause != nil {
		return e.cause.Error()
	}
	return "upstream websocket detached"
}

func (e *passthroughDetachedError) Unwrap() error {
	return e.cause
}

func (s *responsesWSSession) preparePassthroughShadowTurn(create responsesWSCreateRequest) *responsesWSPreparedBridgeTurn {
	if s.bridge == nil {
		return nil
	}
	shadowTurn, err := s.bridge.PrepareShadowTurn(create.Body, create.Generate)
	if err != nil {
		// Do not discard existing committed history yet; only mark history lost if
		// this turn actually succeeds upstream without a shadow snapshot.
		return nil
	}
	return shadowTurn
}

func (s *responsesWSSession) canHotFallbackToBridge(create responsesWSCreateRequest) bool {
	if s.lockedWSMode != dto.ResponsesWebSocketModeAuto {
		return false
	}
	return s.bridge != nil && s.bridge.CanPrepareTurn(create.Body)
}

func (s *responsesWSSession) refreshHotFallbackEligibility() {
	eligible := s.transport == responsesWSTransportPassthrough &&
		s.lockedWSMode == dto.ResponsesWebSocketModeAuto &&
		s.bridge != nil && s.bridge.HasReplayableHistory()
	allowChannelClose := eligible && !s.lockedSpecificChannel
	s.connectionMu.Lock()
	s.hotFallbackEligible = eligible
	s.hotFallbackAllowChannelClose = allowChannelClose
	s.connectionMu.Unlock()
}

func (s *responsesWSSession) takePassthroughDetachedState() (detached bool, reason string, excludeChannel bool, allowSameHTTP bool) {
	s.connectionMu.Lock()
	defer s.connectionMu.Unlock()
	if !s.passthroughDetached {
		return false, "", false, false
	}
	detached = true
	reason = s.detachedReason
	excludeChannel = s.detachedExcludeChannel
	allowSameHTTP = s.detachedAllowSameHTTP
	s.passthroughDetached = false
	s.detachedReason = ""
	s.detachedExcludeChannel = false
	s.detachedAllowSameHTTP = false
	return detached, reason, excludeChannel, allowSameHTTP
}

func (s *responsesWSSession) hotFallbackFromPassthroughToHTTPBridge(
	c *gin.Context,
	state *responsesWSCallState,
	create responsesWSCreateRequest,
	info *relaycommon.RelayInfo,
	oldChannelID int,
	excludeOldChannel bool,
	allowOldChannelHTTPFallback bool,
	reason string,
) *types.NewAPIError {
	s.detachTarget(nil)
	drainStateInbox(state)
	s.resetPassthroughBinding()
	if info != nil {
		info.StreamStatus = nil
		info.RequestConversionChain = nil
		info.InitRequestConversionChain()
	}
	c.Set("responses_ws_mode", "")

	s.transport = responsesWSTransportHTTPBridge
	if !excludeOldChannel && oldChannelID > 0 {
		s.preferredBridgeChannelID = oldChannelID
	} else {
		s.preferredBridgeChannelID = 0
	}

	logger.LogInfo(c, fmt.Sprintf("responses ws hot-fallback from passthrough (channel #%d) to http_bridge: %s", oldChannelID, reason))

	if isResponsesWSGenerateFalse(create.Generate) {
		if info != nil && info.Billing != nil {
			info.Billing.Refund(c)
			info.Billing = nil
		}
		return s.handleLocalPrewarm(state, create)
	}

	usingGroup := common.GetContextKeyString(c, appconstant.ContextKeyUsingGroup)
	retryParam := &service.RetryParam{
		Ctx:               c,
		TokenGroup:        usingGroup,
		ModelName:         create.Request.Model,
		RequestPath:       "/v1/responses",
		Retry:             common.GetPointer(0),
		ExcludeChannelIds: map[int]bool{},
	}
	fallbackChannelID := 0
	if excludeOldChannel && oldChannelID > 0 {
		retryParam.ExcludeChannelIds[oldChannelID] = true
		if allowOldChannelHTTPFallback {
			fallbackChannelID = oldChannelID
		}
	}
	return s.runHTTPBridgeTurnWithPreparedBilling(c, state, create, info, nil, retryParam, fallbackChannelID)
}

func (s *responsesWSSession) runLockedPassthroughTurn(c *gin.Context, state *responsesWSCallState, create responsesWSCreateRequest, meta *types.TokenCountMeta) (apiErr *types.NewAPIError) {
	oldChannelID := s.lockedChannelID
	detached, detachedReason, detachedExclude, detachedAllowSameHTTP := s.takePassthroughDetachedState()
	if detached || s.getTarget() == nil {
		if detachedReason == "" {
			detachedReason = "upstream websocket connection lost while idle"
		}
		if s.canHotFallbackToBridge(create) {
			return s.hotFallbackFromPassthroughToHTTPBridge(c, state, create, nil, oldChannelID, detachedExclude, detachedAllowSameHTTP, detachedReason)
		}
		s.detachTarget(nil)
		state.closeCode = websocket.CloseInternalServerErr
		state.closeReason = detachedReason
		return types.NewErrorWithStatusCode(errors.New(detachedReason), types.ErrorCodeDoRequestFailed, http.StatusBadGateway, types.ErrOptionWithSkipRetry())
	}

	if err := s.restoreLockedChannelContext(c, create.Request.Model); err != nil {
		if s.canHotFallbackToBridge(create) {
			// If the locked channel is still enabled and bridgeable (e.g. key/URL/proxy
			// updated or switched to http_bridge), allow re-selecting it with fresh config;
			// otherwise exclude it so we fail over to another healthy pool channel.
			excludeOld := true
			if _, ok := s.getBridgeableChannelByID(c, create.Request.Model, oldChannelID); ok {
				excludeOld = false
			}
			return s.hotFallbackFromPassthroughToHTTPBridge(c, state, create, nil, oldChannelID, excludeOld, false, err.Error())
		}
		state.closeCode = websocket.ClosePolicyViolation
		state.closeReason = err.Error()
		return err
	}
	appendUsedChannel(c, s.lockedChannelID)

	info, billErr := s.prepareTurnBilling(c, &create.Request, meta)
	if billErr != nil {
		return billErr
	}
	defer func() {
		if apiErr != nil {
			apiErr = s.refundBillingOnError(c, info, apiErr)
		}
	}()

	info.BeginAttempt()
	adaptor := GetAdaptor(info.ApiType)
	if adaptor == nil {
		return types.NewError(fmt.Errorf("invalid api type: %d", info.ApiType), types.ErrorCodeInvalidApiType, types.ErrOptionWithSkipRetry())
	}
	adaptor.Init(info)

	payload, buildErr := buildResponsesWSPassthroughPayload(c, info, adaptor, create)
	if buildErr != nil {
		return buildErr
	}
	if err := s.writeTarget(websocket.TextMessage, payload); err != nil {
		callErr := types.NewErrorWithStatusCode(err, types.ErrorCodeDoRequestFailed, http.StatusBadGateway)
		if ch, chErr := model.CacheGetChannel(oldChannelID); chErr == nil && ch != nil {
			if service.IsUpstreamAvailabilityError(callErr) {
				perfmetrics.RecordFailedAttempt(info, ch.Id)
			}
			s.notifyChannelError(c, ch, info, callErr)
		}
		if s.canHotFallbackToBridge(create) {
			handOffInfo := info
			info = nil
			return s.hotFallbackFromPassthroughToHTTPBridge(c, state, create, handOffInfo, oldChannelID, true, true, "upstream websocket write failed: "+err.Error())
		}
		state.closeCode = websocket.CloseInternalServerErr
		state.closeReason = "upstream websocket write failed"
		return types.NewError(err, types.ErrorCodeBadResponse, types.ErrOptionWithSkipRetry())
	}
	if !info.IsChannelTest {
		model.MarkRouteActivity(info.UsingGroup, s.lockedChannelID)
	}

	var shadowTurn *responsesWSPreparedBridgeTurn
	if s.lockedWSMode == dto.ResponsesWebSocketModeAuto {
		shadowTurn = s.preparePassthroughShadowTurn(create)
	}

	c.Set("responses_ws_mode", dto.ResponsesWebSocketModePassthrough)
	res := s.streamPassthroughTurn(c, state, info, create, shadowTurn)
	if !res.earlyFailure {
		return res.apiErr
	}

	if !res.fromChannelClose {
		if ch, err := model.CacheGetChannel(oldChannelID); err == nil && ch != nil {
			if res.fallbackToBridge && ch.GetSetting().EffectiveResponsesWebSocketMode() == dto.ResponsesWebSocketModeAuto {
				wsmanager.MarkUpstreamHTTPOnly(ch.Id, ch.GetBaseURL(), responsesWSUpstreamHTTPOnlyTTL)
				logger.LogInfo(c, fmt.Sprintf("responses ws marked channel #%d (%s) HTTP-only after locked turn early failure: %s", ch.Id, ch.Name, res.fallbackReason))
			}
			// Do not auto-ban or penalize availability when an upstream pool merely rotated
			// accounts and returned previous_response_not_found.
			if res.apiErr != nil && !res.previousResponseMissing {
				if service.IsUpstreamAvailabilityError(res.apiErr) {
					perfmetrics.RecordFailedAttempt(info, ch.Id)
				}
				s.notifyChannelError(c, ch, info, res.apiErr)
			}
		}
	}

	shouldHotFallback := (res.connectionDead || res.fallbackToBridge || res.previousResponseMissing || res.retryableUpstream) &&
		s.canHotFallbackToBridge(create)
	if shouldHotFallback {
		excludeOld := true
		allowSameHTTP := false
		if res.fromChannelClose {
			excludeOld = res.detachedExcludeOld
			allowSameHTTP = res.detachedAllowSameHTTP
		} else if res.previousResponseMissing {
			// Upstream rotated accounts and lost stateful previous_response_id;
			// stateless HTTP with reconstructed full history can usually succeed on the
			// same channel immediately (and will fail over automatically if it does not).
			excludeOld = false
			allowSameHTTP = true
		} else if res.fallbackToBridge || res.connectionDead {
			// Prefer failing over to another pool channel; if none exist, fall back
			// to this channel's HTTP endpoint.
			excludeOld = true
			allowSameHTTP = true
		}
		reason := res.fallbackReason
		if reason == "" && res.apiErr != nil {
			reason = res.apiErr.Error()
		}
		handOffInfo := info
		info = nil
		return s.hotFallbackFromPassthroughToHTTPBridge(c, state, create, handOffInfo, oldChannelID, excludeOld, allowSameHTTP, reason)
	}

	if res.connectionDead {
		s.detachTarget(nil)
		state.closeCode = websocket.CloseInternalServerErr
		state.closeReason = "upstream connection closed"
	}
	return res.apiErr
}

type passthroughTurnResult struct {
	apiErr                  *types.NewAPIError
	earlyFailure            bool
	connectionDead          bool
	fallbackToBridge        bool
	previousResponseMissing bool
	retryableUpstream       bool
	fromChannelClose        bool
	detachedExcludeOld      bool
	detachedAllowSameHTTP   bool
	fallbackReason          string
}

func (s *responsesWSSession) streamPassthroughTurn(
	c *gin.Context,
	state *responsesWSCallState,
	info *relaycommon.RelayInfo,
	create responsesWSCreateRequest,
	shadowTurn *responsesWSPreparedBridgeTurn,
) passthroughTurnResult {
	usage := &dto.Usage{CacheReadUnavailable: true}
	var responseTextBuilder strings.Builder
	info.StreamStatus = relaycommon.NewStreamStatus()
	var shadowCollector *responsesWSOutputCollector
	if shadowTurn != nil {
		shadowCollector = &responsesWSOutputCollector{}
	}

	timeout := time.Duration(appconstant.StreamingTimeout) * time.Second
	if timeout <= 0 {
		timeout = 300 * time.Second
	}
	idle := time.NewTimer(timeout)
	defer idle.Stop()

	accepted := false
	var pendingControl []byte
	var sentControl []byte

	// After accepting a turn we cannot replay it. Return the error to the billing
	// owner for refund, and account for this attempt outside the early retry loop.
	fail := func(apiErr *types.NewAPIError) passthroughTurnResult {
		if s.ctx.Err() != nil || state.cancelRequested() || errors.Is(apiErr, context.Canceled) {
			s.noteInterruptedTurn(c, info, state, apiErr, false)
			if info.Billing != nil {
				info.Billing.Refund(c)
			}
			if s.ctx.Err() == nil {
				s.emitBridgeCancelledEvent(state, info.OriginModelName)
			}
			return passthroughTurnResult{}
		}
		service.IdentifyRelayFailure(c, info, apiErr)
		info.LastError = apiErr
		if service.IsUpstreamAvailabilityError(apiErr) {
			perfmetrics.RecordFailedAttempt(info, info.ChannelId)
			perfmetrics.RecordFinalFailure(info)
		}
		if ch, err := model.CacheGetChannel(info.ChannelId); err == nil {
			s.notifyChannelError(c, ch, info, apiErr)
		}
		return passthroughTurnResult{apiErr: apiErr}
	}

	settle := func(cancelled bool) {
		if !cancelled && !service.HasAdjustedUsage(info) {
			if usage.CompletionTokens == 0 && responseTextBuilder.Len() > 0 {
				usage.CompletionTokens = service.CountTextToken(responseTextBuilder.String(), info.UpstreamModelName)
				common.SetContextKey(c, appconstant.ContextKeyLocalCountTokens, true)
			}
			if usage.PromptTokens == 0 && (usage.CompletionTokens != 0 || c.GetBool("image_generation_call")) {
				usage.PromptTokens = info.GetEstimatePromptTokens()
				if usage.PromptTokens > 0 {
					common.SetContextKey(c, appconstant.ContextKeyLocalCountTokens, true)
				}
			}
		}
		usage.TotalTokens = usage.PromptTokens + usage.CompletionTokens
		s.consumeTurnQuota(c, state, info, usage)
	}

	for {
		select {
		case incoming := <-state.inbox:
			idle.Reset(timeout)
			if incoming.err != nil {
				if s.ctx.Err() != nil || state.cancelRequested() {
					return fail(relaycommon.ResponsesInterrupted(context.Canceled))
				}
				if !accepted {
					var detachedErr *passthroughDetachedError
					if errors.As(incoming.err, &detachedErr) && detachedErr.fromChannelClose {
						return passthroughTurnResult{
							apiErr:                upstreamWSCloseToAPIError(incoming.err),
							earlyFailure:          true,
							connectionDead:        true,
							retryableUpstream:     true,
							fromChannelClose:      true,
							detachedExcludeOld:    detachedErr.excludeChannel,
							detachedAllowSameHTTP: detachedErr.allowSameHTTP,
							fallbackReason:        detachedErr.reason,
						}
					}
					return passthroughTurnResult{
						apiErr:            upstreamWSCloseToAPIError(incoming.err),
						earlyFailure:      true,
						connectionDead:    true,
						fallbackToBridge:  true,
						retryableUpstream: true,
						fallbackReason:    incoming.err.Error(),
					}
				}
				info.StreamStatus.SetEndReason(relaycommon.StreamEndReasonScannerErr, incoming.err)
				state.closeCode, state.closeReason = websocket.CloseInternalServerErr, "upstream connection closed"
				return fail(relaycommon.ResponsesInterrupted(nil))
			}

			var event struct {
				dto.ResponsesStreamResponse
				StreamID string `json:"stream_id"`
			}
			if err := common.Unmarshal(incoming.body, &event); err == nil {
				if event.Type != "error" && event.StreamID != "" && create.StreamID != "" && event.StreamID != create.StreamID {
					if err := s.writeClient(incoming.kind, incoming.body); err != nil {
						s.shutdown(websocket.CloseInternalServerErr, "")
					}
					continue
				}
				if event.Response != nil && event.Response.ID != "" && event.Response.ID == s.lastResponseID {
					continue
				}

				if event.Type == "error" {
					var rejection responsesWSErrorEvent
					_ = common.Unmarshal(incoming.body, &rejection)
					if rejection.ResponseID != "" && rejection.ResponseID == s.lastResponseID {
						continue
					}
					errObj := rejection.Error
					if errObj == nil {
						errObj = &types.OpenAIError{
							Type:    "invalid_request_error",
							Message: gjson.GetBytes(incoming.body, "error.message").String(),
						}
					}
					status := rejection.Status
					prevMissing := isPreviousResponseNotFoundError(errObj)
					canFallback := !prevMissing && isEarlyPassthroughFallbackErrorEvent(status, errObj)
					if status < 400 || status > 599 {
						if canFallback || (accepted && errObj.Type != "invalid_request_error") {
							status = http.StatusServiceUnavailable
						} else {
							status = http.StatusBadRequest
						}
					}
					retryableUpstream := prevMissing || canFallback ||
						status == http.StatusTooManyRequests ||
						status == http.StatusUnauthorized ||
						status == http.StatusForbidden ||
						status >= http.StatusInternalServerError
					var apiErr *types.NewAPIError
					if canFallback || status == http.StatusTooManyRequests || status >= http.StatusInternalServerError {
						apiErr = types.WithOpenAIError(*errObj, status)
					} else {
						apiErr = types.WithOpenAIError(*errObj, status, types.ErrOptionWithSkipRetry())
					}
					if accepted {
						info.StreamStatus.SetEndReason(relaycommon.StreamEndReasonHandlerStop, apiErr)
						if rejection.Error == nil && rejection.Status == 0 {
							_, _, apiErr = relaycommon.ResponsesStreamOutcome(&event.ResponsesStreamResponse, string(incoming.body))
						}
						return fail(apiErr)
					}
					reason := errObj.Message
					if reason == "" {
						reason = fmt.Sprintf("upstream websocket error status %d", status)
					}
					return passthroughTurnResult{
						apiErr:                  apiErr,
						earlyFailure:            true,
						fallbackToBridge:        canFallback,
						previousResponseMissing: prevMissing,
						retryableUpstream:       retryableUpstream,
						fallbackReason:          reason,
					}
				}

				info.ObserveStreamData(string(incoming.body))

				if strings.HasPrefix(event.Type, "response.") {
					if !accepted {
						service.RecordChannelAffinity(c, s.lockedChannelID)
					}
					accepted = true
				}
				terminal, cancelled, apiErr := relaycommon.ResponsesOutcome(event.Type, event.Response)
				if apiErr != nil {
					info.StreamStatus.SetEndReason(relaycommon.StreamEndReasonHandlerStop, apiErr)
					return fail(apiErr)
				}

				if shadowCollector != nil {
					shadowCollector.ObserveEvent(incoming.body)
				}
				observeResponsesStreamEventForUsage(c, info, &event.ResponsesStreamResponse, incoming.body, usage, &responseTextBuilder)

				if terminal {
					if event.Response != nil && event.Response.ID != "" {
						s.lastResponseID = event.Response.ID
					}
					if event.Type == "response.completed" || event.Type == "response.done" || event.Type == "response.incomplete" {
						if shadowTurn != nil && shadowCollector != nil {
							commitID := s.lastResponseID
							if commitID == "" {
								commitID = shadowCollector.ResponseID()
							}
							if commitID != "" {
								s.bridge.CommitTurn(commitID, shadowTurn, shadowCollector.Items())
							} else {
								s.bridge.MarkHistoryLost()
							}
						} else if s.lockedWSMode == dto.ResponsesWebSocketModeAuto {
							// Upstream advanced conversation state without a matching shadow snapshot.
							s.bridge.MarkHistoryLost()
						}
						s.refreshHotFallbackEligibility()
					}
					info.StreamStatus.SetEndReason(relaycommon.StreamEndReasonDone, nil)
					state.terminal = &incoming
					settle(cancelled)
					return passthroughTurnResult{}
				}
			} else {
				info.ObserveStreamData(string(incoming.body))
			}

			if err := s.writeClient(incoming.kind, incoming.body); err != nil {
				s.shutdown(websocket.CloseInternalServerErr, "")
				info.StreamStatus.SetEndReason(relaycommon.StreamEndReasonClientGone, err)
				return fail(relaycommon.ResponsesInterrupted(context.Canceled))
			}
			if accepted && pendingControl != nil {
				if err := s.writeTarget(websocket.TextMessage, pendingControl); err != nil {
					s.shutdown(websocket.CloseInternalServerErr, "")
				}
				sentControl = pendingControl
				pendingControl = nil
			}

		case ctrl := <-state.controls:
			if pendingControl != nil || sentControl != nil {
				continue
			}
			if !accepted {
				pendingControl = ctrl.body
				continue
			}
			if err := s.writeTarget(websocket.TextMessage, ctrl.body); err != nil {
				s.shutdown(websocket.CloseInternalServerErr, "")
			}
			sentControl = ctrl.body

		case <-idle.C:
			if !accepted {
				return passthroughTurnResult{
					apiErr:            types.NewErrorWithStatusCode(context.DeadlineExceeded, types.ErrorCodeDoRequestFailed, http.StatusGatewayTimeout),
					earlyFailure:      true,
					connectionDead:    true,
					retryableUpstream: true,
					fallbackReason:    "upstream response timed out before first event",
				}
			}
			info.StreamStatus.SetEndReason(relaycommon.StreamEndReasonTimeout, context.DeadlineExceeded)
			state.closeCode, state.closeReason = websocket.CloseInternalServerErr, "upstream response timed out"
			return fail(relaycommon.ResponsesInterrupted(nil))

		case <-s.ctx.Done():
			info.StreamStatus.SetEndReason(relaycommon.StreamEndReasonClientGone, s.ctx.Err())
			return fail(relaycommon.ResponsesInterrupted(context.Canceled))
		}
	}
}

func (s *responsesWSSession) handleLocalPrewarm(state *responsesWSCallState, create responsesWSCreateRequest) *types.NewAPIError {
	prepared, err := s.bridge.PrepareTurn(create.Body, create.Generate)
	if err != nil {
		return mapBridgePrepareError(state, err)
	}
	responseID := "resp_ws_prewarm_" + common.GetUUID()
	created, completed, err := buildSyntheticPrewarmEvents(create.Request.Model, responseID)
	if err != nil {
		return types.NewError(err, types.ErrorCodeBadResponse, types.ErrOptionWithSkipRetry())
	}
	if err := s.writeClient(websocket.TextMessage, created); err != nil {
		state.closeCode = websocket.CloseInternalServerErr
		return nil
	}
	s.bridge.CommitTurn(responseID, prepared, nil)
	s.lastResponseID = responseID
	state.terminal = &responsesWSMessage{kind: websocket.TextMessage, body: completed}
	return nil
}

func (s *responsesWSSession) runHTTPBridgeTurn(c *gin.Context, state *responsesWSCallState, create responsesWSCreateRequest, meta *types.TokenCountMeta, firstChannel *model.Channel) *types.NewAPIError {
	modelName := create.Request.Model
	usingGroup := common.GetContextKeyString(c, appconstant.ContextKeyUsingGroup)
	retryParam := &service.RetryParam{
		Ctx:               c,
		TokenGroup:        usingGroup,
		ModelName:         modelName,
		RequestPath:       "/v1/responses",
		Retry:             common.GetPointer(0),
		ExcludeChannelIds: map[int]bool{},
	}

	return s.runHTTPBridgeTurnWithPreparedBilling(c, state, create, nil, firstChannel, retryParam, 0)
}

func (s *responsesWSSession) runHTTPBridgeTurnWithPreparedBilling(
	c *gin.Context,
	state *responsesWSCallState,
	create responsesWSCreateRequest,
	info *relaycommon.RelayInfo,
	firstChannel *model.Channel,
	retryParam *service.RetryParam,
	fallbackChannelID int,
) (apiErr *types.NewAPIError) {
	defer func() {
		if apiErr != nil {
			apiErr = s.refundBillingOnError(c, info, apiErr)
		}
	}()

	prepared, prepErr := s.bridge.PrepareTurn(create.Body, create.Generate)
	if prepErr != nil {
		return mapBridgePrepareError(state, prepErr)
	}

	var bridgedReq dto.OpenAIResponsesRequest
	if err := common.Unmarshal(prepared.HTTPBody, &bridgedReq); err != nil {
		return newResponsesWSInvalidRequestError(fmt.Errorf("invalid bridged responses request: %w", err))
	}
	streamTrue := true
	bridgedReq.Stream = &streamTrue
	modelName := bridgedReq.Model
	if modelName == "" {
		modelName = create.Request.Model
		bridgedReq.Model = modelName
	}

	// Provide a lightweight meta without decoding large base64 blobs on every turn.
	var meta *types.TokenCountMeta
	if appconstant.CountToken {
		meta = bridgedReq.GetTokenCountMeta()
	} else {
		meta = &types.TokenCountMeta{TokenType: types.TokenTypeTokenizer}
	}

	var lastErr *types.NewAPIError
	maxAttempts := common.RetryTimes + 1
	skippedIncompatible := 0
	const maxSkips = 32

	for retryParam.GetRetry() < maxAttempts {
		var ch *model.Channel
		if firstChannel != nil {
			ch = firstChannel
			firstChannel = nil
		} else {
			var selErr *types.NewAPIError
			ch, selErr = s.selectChannelForHTTPBridge(c, modelName, retryParam)
			if selErr != nil && fallbackChannelID > 0 {
				fbID := fallbackChannelID
				fallbackChannelID = 0
				delete(retryParam.ExcludeChannelIds, fbID)
				if fbCh, ok := s.getBridgeableChannelByID(c, modelName, fbID); ok {
					ch = fbCh
					selErr = nil
				}
			}
			if selErr != nil {
				if lastErr != nil {
					return lastErr
				}
				return selErr
			}
			wsMode := ch.GetSetting().EffectiveResponsesWebSocketMode()
			if wsMode == dto.ResponsesWebSocketModeOff || wsMode == dto.ResponsesWebSocketModePassthrough {
				retryParam.ExcludeChannelIds[ch.Id] = true
				skippedIncompatible++
				if skippedIncompatible >= maxSkips {
					if lastErr != nil {
						return lastErr
					}
					return types.NewErrorWithStatusCode(
						fmt.Errorf("no HTTP-bridgeable channel available for model %s", modelName),
						types.ErrorCodeGetChannelFailed,
						http.StatusServiceUnavailable,
						types.ErrOptionWithSkipRetry(),
					)
				}
				continue
			}
			if err := s.setupChannelContext(c, ch, modelName); err != nil {
				return err
			}
			retryParam.ExcludeChannelIds[ch.Id] = true
			appendUsedChannel(c, ch.Id)
		}

		if info == nil {
			var billErr *types.NewAPIError
			info, billErr = s.prepareTurnBilling(c, &bridgedReq, meta)
			if billErr != nil {
				return billErr
			}
		} else {
			info.InitChannelMeta(c)
			info.PriceData.GroupRatioInfo = helper.HandleGroupRatio(c, info)
			info.Request = &bridgedReq
		}
		info.IsStream = true
		info.RetryIndex = retryParam.GetRetry()
		info.BeginAttempt()

		if !info.IsChannelTest {
			model.MarkRouteActivity(info.UsingGroup, ch.Id)
		}
		c.Set("responses_ws_mode", dto.ResponsesWebSocketModeHTTPBridge)

		wroteAnyEvent, turnErr := s.executeHTTPBridgeAttempt(c, state, info, ch, &bridgedReq, prepared)
		if turnErr == nil {
			s.preferredBridgeChannelID = ch.Id
			service.RecordChannelAffinity(c, ch.Id)
			return nil
		}

		turnErr = service.NormalizeViolationFeeError(turnErr)
		service.IdentifyRelayFailure(c, info, turnErr)
		lastErr = turnErr
		info.LastError = turnErr

		if service.IsUpstreamAvailabilityError(turnErr) {
			perfmetrics.RecordFailedAttempt(info, ch.Id)
		}
		s.notifyChannelError(c, ch, info, turnErr)

		// Never retry once events have already streamed to the client for this turn.
		if !wroteAnyEvent && s.canRetry(c, turnErr, common.RetryTimes-retryParam.GetRetry()) {
			retryParam.IncreaseRetry()
			continue
		}
		break
	}

	if lastErr != nil && service.IsUpstreamAvailabilityError(lastErr) {
		perfmetrics.RecordFinalFailure(info)
	}
	return lastErr
}

func (s *responsesWSSession) executeHTTPBridgeAttempt(
	c *gin.Context,
	state *responsesWSCallState,
	info *relaycommon.RelayInfo,
	ch *model.Channel,
	bridgedReq *dto.OpenAIResponsesRequest,
	prepared *responsesWSPreparedBridgeTurn,
) (bool, *types.NewAPIError) {
	adaptor := GetAdaptor(info.ApiType)
	if adaptor == nil {
		return false, types.NewError(fmt.Errorf("invalid api type: %d", info.ApiType), types.ErrorCodeInvalidApiType, types.ErrOptionWithSkipRetry())
	}
	adaptor.Init(info)

	// Build outbound HTTP JSON body using the adaptor's native conversion and overrides.
	var requestBody io.Reader
	var bodyCloser io.Closer
	passThrough := (model_setting.GetGlobalSettings().PassThroughRequestEnabled || info.ChannelSetting.PassThroughBodyEnabled) && !relaycommon.ShouldMimicClaudeCode(info)
	if passThrough {
		modelOnly := &dto.OpenAIResponsesRequest{Model: bridgedReq.Model}
		if err := helper.ModelMappedHelper(c, info, modelOnly); err != nil {
			return false, types.NewError(err, types.ErrorCodeChannelModelMappedError, types.ErrOptionWithSkipRetry())
		}
		bodyBytes := prepared.HTTPBody
		if info.UpstreamModelName != "" && info.UpstreamModelName != info.OriginModelName {
			if updated, sErr := sjson.SetBytes(bodyBytes, "model", info.UpstreamModelName); sErr == nil {
				bodyBytes = updated
			}
		}
		body, size, closer, bErr := relaycommon.NewOutboundJSONBody(bodyBytes)
		if bErr != nil {
			return false, types.NewError(bErr, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
		}
		bodyCloser = closer
		info.UpstreamRequestBodySize = size
		requestBody = body
	} else {
		reqCopy, err := common.DeepCopy(bridgedReq)
		if err != nil {
			return false, types.NewError(fmt.Errorf("failed to copy bridged responses request: %w", err), types.ErrorCodeInvalidRequest, types.ErrOptionWithSkipRetry())
		}
		if err := helper.ModelMappedHelper(c, info, reqCopy); err != nil {
			return false, types.NewError(err, types.ErrorCodeChannelModelMappedError, types.ErrOptionWithSkipRetry())
		}
		convertedRequest, convErr := adaptor.ConvertOpenAIResponsesRequest(c, info, *reqCopy)
		if convErr != nil {
			return false, types.NewError(convErr, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
		}
		relaycommon.AppendRequestConversionFromRequest(info, convertedRequest)
		jsonData, mErr := common.Marshal(convertedRequest)
		if mErr != nil {
			return false, types.NewError(mErr, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
		}
		jsonData, mErr = relaycommon.RemoveDisabledFields(jsonData, info.ChannelOtherSettings, info.ChannelSetting.PassThroughBodyEnabled)
		if mErr != nil {
			return false, types.NewError(mErr, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
		}
		if relaycommon.ShouldMimicClaudeCode(info) {
			jsonData, mErr = relaycommon.ApplyClaudeCodeMimicBody(jsonData, c, info)
			if mErr != nil {
				return false, types.NewError(mErr, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
			}
		}
		if len(info.ParamOverride) > 0 {
			jsonData, mErr = relaycommon.ApplyParamOverrideWithRelayInfo(jsonData, info)
			if mErr != nil {
				return false, newAPIErrorFromParamOverride(mErr)
			}
		}
		body, size, closer, bErr := relaycommon.NewOutboundJSONBody(jsonData)
		if bErr != nil {
			return false, types.NewError(bErr, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
		}
		bodyCloser = closer
		jsonData = nil
		info.UpstreamRequestBodySize = size
		requestBody = body
	}
	if bodyCloser != nil {
		defer bodyCloser.Close()
	}

	// Build a per-attempt sub-context wired with our SSE-to-WS streaming writer
	// and a turn-scoped cancel func so response.cancel aborts the HTTP request.
	turnCtx, turnCancel := context.WithCancel(c.Request.Context())
	defer turnCancel()
	state.setHTTPTurnCancel(turnCancel)
	defer state.setHTTPTurnCancel(nil)

	collector := &responsesWSOutputCollector{}
	wroteAnyEvent := false
	var terminalEvent []byte
	var sawTerminalEvent bool
	var writeFailed bool

	sseWriter := newResponsesSSEToWSWriter(func(eventJSON []byte) error {
		// The HTTP stream scanner already measures the original upstream events.
		collector.ObserveEvent(eventJSON)
		eventType := strings.TrimSpace(gjson.GetBytes(eventJSON, "type").String())
		switch eventType {
		case "response.completed", "response.done", "response.incomplete", "response.failed", "response.cancelled", "response.canceled", "error", "response.error":
			terminalEvent = bytes.Clone(eventJSON)
			sawTerminalEvent = true
			return nil
		}
		wroteAnyEvent = true
		if err := s.writeClient(websocket.TextMessage, eventJSON); err != nil {
			writeFailed = true
			turnCancel()
			return err
		}
		return nil
	})

	subCtx := c.Copy()
	subCtx.Writer = sseWriter
	subReq := c.Request.Clone(turnCtx)
	subReq.Method = http.MethodPost
	subReq.URL.Path = "/v1/responses"
	subReq.Header.Set("Content-Type", "application/json")
	subReq.Header.Set("Accept", "text/event-stream")
	subReq.Body = io.NopCloser(bytes.NewReader(prepared.HTTPBody))
	subCtx.Request = subReq

	resp, doErr := adaptor.DoRequest(subCtx, info, requestBody)
	if doErr != nil {
		if turnCtx.Err() != nil && state.cancelRequested() {
			s.noteInterruptedTurn(c, info, state, nil, false)
			if info.Billing != nil {
				info.Billing.Refund(c)
			}
			s.emitBridgeCancelledEvent(state, info.OriginModelName)
			return true, nil
		}
		return false, types.NewOpenAIError(doErr, types.ErrorCodeDoRequestFailed, http.StatusInternalServerError)
	}

	statusCodeMappingStr := c.GetString("status_code_mapping")
	httpResp, ok := resp.(*http.Response)
	if !ok || httpResp == nil {
		return false, types.NewError(errors.New("unexpected nil upstream http response"), types.ErrorCodeBadResponse)
	}

	if httpResp.StatusCode != http.StatusOK {
		apiErr := service.RelayErrorHandler(turnCtx, httpResp, false)
		service.ResetStatusCode(apiErr, statusCodeMappingStr)
		return false, apiErr
	}

	if err := service.PrepareUsageAdjustment(httpResp, info); err != nil {
		if httpResp.Body != nil {
			_ = httpResp.Body.Close()
		}
		return false, types.NewError(err, types.ErrorCodeBadResponseBody, types.ErrOptionWithSkipRetry())
	}

	// Keep IsStream accurate if an upstream ignored stream=true and returned JSON.
	ct := strings.ToLower(strings.TrimSpace(httpResp.Header.Get("Content-Type")))
	if strings.HasPrefix(ct, "application/json") {
		info.IsStream = false
	} else {
		info.IsStream = true
	}

	usageAny, respErr := adaptor.DoResponse(subCtx, httpResp, info)
	if flushErr := sseWriter.FlushFinal(); flushErr != nil && respErr == nil && !writeFailed {
		respErr = types.NewError(flushErr, types.ErrorCodeBadResponse, types.ErrOptionWithSkipRetry())
	}

	if writeFailed || (respErr != nil && (state.cancelRequested() || errors.Is(respErr, context.Canceled))) {
		s.noteInterruptedTurn(c, info, state, respErr, writeFailed)
		if info.Billing != nil {
			info.Billing.Refund(c)
		}
		if writeFailed {
			state.closeCode = websocket.CloseInternalServerErr
		} else {
			s.emitBridgeCancelledEvent(state, info.OriginModelName)
		}
		return true, nil
	}
	if respErr != nil {
		service.ResetStatusCode(respErr, statusCodeMappingStr)
		return wroteAnyEvent || sawTerminalEvent, respErr
	}

	if !sawTerminalEvent {
		return wroteAnyEvent, relaycommon.ResponsesInterrupted(turnCtx.Err())
	}
	if common.GetContextKeyBool(subCtx, appconstant.ContextKeyLocalCountTokens) {
		common.SetContextKey(c, appconstant.ContextKeyLocalCountTokens, true)
	}
	// Copy image generation metadata set on subCtx back to c for billing.
	for _, key := range []string{"image_generation_call", "image_generation_call_quality", "image_generation_call_size"} {
		if val, exists := subCtx.Get(key); exists {
			c.Set(key, val)
		}
	}

	eventType := strings.TrimSpace(gjson.GetBytes(terminalEvent, "type").String())
	if eventType == "response.failed" || eventType == "error" || eventType == "response.error" || gjson.GetBytes(terminalEvent, "response.status").String() == "failed" {
		_, _, failure := relaycommon.ResponsesOutcome("response.failed", nil)
		return true, failure
	}
	if eventType == "response.completed" || eventType == "response.done" || eventType == "response.incomplete" {
		// Commit incremental history before emitting the terminal frame.
		respID := collector.ResponseID()
		if respID == "" {
			respID = "resp_bridge_" + common.GetUUID()
		}
		s.bridge.CommitTurn(respID, prepared, collector.Items())
		s.lastResponseID = respID
	}
	state.terminal = &responsesWSMessage{kind: websocket.TextMessage, body: terminalEvent}
	if usageDto, ok := usageAny.(*dto.Usage); ok && usageDto != nil {
		s.consumeTurnQuota(c, state, info, usageDto)
	}
	return true, nil
}

func (s *responsesWSSession) emitBridgeCancelledEvent(state *responsesWSCallState, modelName string) {
	body, err := common.Marshal(map[string]any{
		"type":            "response.cancelled",
		"sequence_number": 0,
		"response": map[string]any{
			"id":         "resp_cancelled_" + common.GetUUID(),
			"object":     "response",
			"created_at": time.Now().Unix(),
			"status":     "cancelled",
			"model":      modelName,
			"output":     []any{},
		},
	})
	if err == nil {
		state.terminal = &responsesWSMessage{kind: websocket.TextMessage, body: body}
	}
}

func (s *responsesWSSession) consumeTurnQuota(c *gin.Context, state *responsesWSCallState, info *relaycommon.RelayInfo, usage *dto.Usage) {
	if info == nil || usage == nil {
		return
	}
	respBytes := s.turnRespBytes.Load()
	if state != nil && state.terminal != nil {
		respBytes += int64(len(state.terminal.body))
	}
	common.SetResponseTrafficBytes(c, respBytes)
	if strings.HasPrefix(info.OriginModelName, "gpt-4o-audio") {
		service.PostAudioConsumeQuota(c, info, usage, "")
	} else {
		service.PostTextConsumeQuota(c, info, usage, nil)
	}
}

func (s *responsesWSSession) selectChannelForWS(c *gin.Context, modelName string, retryParam *service.RetryParam) (*model.Channel, *types.NewAPIError) {
	if specificID, ok := common.GetContextKey(c, appconstant.ContextKeyTokenSpecificChannelId); ok {
		id, err := strconv.Atoi(fmt.Sprint(specificID))
		if err != nil {
			return nil, types.NewErrorWithStatusCode(errors.New("invalid specific channel id"), types.ErrorCodeInvalidRequest, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
		}
		if retryParam.ExcludeChannelIds[id] {
			return nil, types.NewErrorWithStatusCode(errors.New("specific channel exhausted or disabled for responses websocket"), types.ErrorCodeGetChannelFailed, http.StatusServiceUnavailable, types.ErrOptionWithSkipRetry())
		}
		ch, err := model.GetChannelById(id, true)
		if err != nil || ch == nil {
			return nil, types.NewErrorWithStatusCode(errors.New("specific channel not found"), types.ErrorCodeGetChannelFailed, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
		}
		if ch.Status != common.ChannelStatusEnabled {
			return nil, types.NewErrorWithStatusCode(errors.New("specific channel is disabled"), types.ErrorCodeGetChannelFailed, http.StatusForbidden, types.ErrOptionWithSkipRetry())
		}
		return ch, nil
	}

	ch, selectGroup, err := service.CacheGetRandomSatisfiedChannel(retryParam)
	if err != nil {
		return nil, types.NewErrorWithStatusCode(
			fmt.Errorf("failed to get channel for group %s model %s: %w", selectGroup, modelName, err),
			types.ErrorCodeModelNotFound,
			http.StatusServiceUnavailable,
			types.ErrOptionWithSkipRetry(),
		)
	}
	if ch == nil {
		return nil, types.NewErrorWithStatusCode(
			fmt.Errorf("no available channel for group %s model %s", selectGroup, modelName),
			types.ErrorCodeModelNotFound,
			http.StatusServiceUnavailable,
			types.ErrOptionWithSkipRetry(),
		)
	}
	return ch, nil
}

func (s *responsesWSSession) selectChannelForHTTPBridge(c *gin.Context, modelName string, retryParam *service.RetryParam) (*model.Channel, *types.NewAPIError) {
	// Prefer the previous turn's channel when still healthy/enabled to preserve upstream prompt cache.
	if s.preferredBridgeChannelID > 0 && !retryParam.ExcludeChannelIds[s.preferredBridgeChannelID] {
		if ch, ok := s.getBridgeableChannelByID(c, modelName, s.preferredBridgeChannelID); ok {
			return ch, nil
		}
	}
	return s.selectChannelForWS(c, modelName, retryParam)
}

func (s *responsesWSSession) getBridgeableChannelByID(c *gin.Context, modelName string, channelID int) (*model.Channel, bool) {
	if channelID <= 0 {
		return nil, false
	}
	var (
		ch  *model.Channel
		err error
	)
	if specificID, ok := common.GetContextKey(c, appconstant.ContextKeyTokenSpecificChannelId); ok {
		id, convErr := strconv.Atoi(fmt.Sprint(specificID))
		if convErr != nil || id != channelID {
			return nil, false
		}
		ch, err = model.GetChannelById(channelID, true)
		if err != nil || ch == nil || ch.Status != common.ChannelStatusEnabled {
			return nil, false
		}
		wsMode := ch.GetSetting().EffectiveResponsesWebSocketMode()
		if wsMode == dto.ResponsesWebSocketModeOff || wsMode == dto.ResponsesWebSocketModePassthrough {
			return nil, false
		}
		return ch, true
	}
	ch, err = model.CacheGetChannel(channelID)
	if err != nil || ch == nil || ch.Status != common.ChannelStatusEnabled {
		return nil, false
	}
	wsMode := ch.GetSetting().EffectiveResponsesWebSocketMode()
	if wsMode == dto.ResponsesWebSocketModeOff || wsMode == dto.ResponsesWebSocketModePassthrough {
		return nil, false
	}
	usingGroup := common.GetContextKeyString(c, appconstant.ContextKeyUsingGroup)
	if !isChannelAllowedForGroupModel(c, usingGroup, modelName, ch.Id) {
		return nil, false
	}
	return ch, true
}

func isChannelAllowedForGroupModel(c *gin.Context, usingGroup, modelName string, channelID int) bool {
	if usingGroup == "auto" {
		userGroup := common.GetContextKeyString(c, appconstant.ContextKeyUserGroup)
		for _, g := range service.GetUserAutoGroupForUser(c.GetInt("id"), userGroup) {
			if model.IsChannelEnabledForGroupModel(g, modelName, channelID) {
				common.SetContextKey(c, appconstant.ContextKeyAutoGroup, g)
				return true
			}
		}
		return false
	}
	return model.IsChannelEnabledForGroupModel(usingGroup, modelName, channelID)
}

func (s *responsesWSSession) setupChannelContext(c *gin.Context, ch *model.Channel, modelName string) *types.NewAPIError {
	if s.deps.SetupChannelContext != nil {
		return s.deps.SetupChannelContext(c, ch, modelName)
	}
	return types.NewError(errors.New("SetupChannelContext hook is not configured"), types.ErrorCodeGetChannelFailed, types.ErrOptionWithSkipRetry())
}

// A canceled turn returns nil to keep the socket usable. Still record the
// interruption locally, without retrying or disabling its channel.
func (s *responsesWSSession) noteInterruptedTurn(c *gin.Context, info *relaycommon.RelayInfo, state *responsesWSCallState, apiErr *types.NewAPIError, writeFailed bool) {
	if apiErr == nil {
		apiErr = relaycommon.ResponsesInterrupted(context.Canceled)
	}
	if state.cancelRequested() {
		apiErr.Failure = &types.FailureEvidence{Source: types.FailureClient, Reason: "client_cancel_event"}
	} else if writeFailed {
		apiErr.Failure = &types.FailureEvidence{Source: types.FailureClient, Reason: "downstream_write"}
	}
	cause := service.IdentifyRelayFailure(c, info, apiErr)
	service.RecordFinalRelayFailure(c, cause)
	if info != nil && info.ChannelMeta != nil && s.deps.ProcessChannelError != nil {
		s.deps.ProcessChannelError(c, *types.NewChannelError(info.ChannelId, info.ChannelType, c.GetString("channel_name"), false, "", false), apiErr)
	}
}

func (s *responsesWSSession) notifyChannelError(c *gin.Context, ch *model.Channel, info *relaycommon.RelayInfo, apiErr *types.NewAPIError) {
	if s.deps.ProcessChannelError == nil || ch == nil || apiErr == nil {
		return
	}
	key := ""
	if info != nil {
		key = info.ApiKey
	}
	service.IdentifyRelayFailure(c, info, apiErr)
	s.deps.ProcessChannelError(c, *types.NewChannelError(ch.Id, ch.Type, ch.Name, ch.ChannelInfo.IsMultiKey, key, ch.GetAutoBan()), apiErr)
}

func (s *responsesWSSession) canRetry(c *gin.Context, apiErr *types.NewAPIError, remaining int) bool {
	if s.deps.ShouldRetry != nil {
		return s.deps.ShouldRetry(c, apiErr, remaining)
	}
	if apiErr == nil || remaining <= 0 || types.IsSkipRetryError(apiErr) {
		return false
	}
	return operation_setting.ShouldRetryByStatusCode(apiErr.StatusCode)
}

func (s *responsesWSSession) restoreLockedChannelContext(c *gin.Context, modelName string) *types.NewAPIError {
	ch, err := model.CacheGetChannel(s.lockedChannelID)
	if err != nil || ch == nil || ch.Status != common.ChannelStatusEnabled {
		return types.NewErrorWithStatusCode(errors.New("the pinned upstream channel is no longer enabled"), types.ErrorCodeAccessDenied, http.StatusForbidden, types.ErrOptionWithSkipRetry())
	}
	wsMode := ch.GetSetting().EffectiveResponsesWebSocketMode()
	if wsMode == dto.ResponsesWebSocketModeOff {
		return types.NewErrorWithStatusCode(errors.New("Responses WebSocket is disabled for this channel"), types.ErrorCodeAccessDenied, http.StatusForbidden, types.ErrOptionWithSkipRetry())
	}
	if wsMode == dto.ResponsesWebSocketModeHTTPBridge {
		return types.NewErrorWithStatusCode(errors.New("channel switched to HTTP bridge mode"), types.ErrorCodeAccessDenied, http.StatusForbidden, types.ErrOptionWithSkipRetry())
	}
	keyEnabled := ch.Key == s.lockedKey
	if ch.ChannelInfo.IsMultiKey {
		keys := ch.GetKeys()
		status := ch.ChannelInfo.MultiKeyStatusList[s.lockedKeyIndex]
		keyEnabled = s.lockedKeyIndex >= 0 && s.lockedKeyIndex < len(keys) && keys[s.lockedKeyIndex] == s.lockedKey && (status == 0 || status == common.ChannelStatusEnabled)
	}
	if !keyEnabled {
		return types.NewErrorWithStatusCode(errors.New("the upstream credential is no longer enabled; reconnect required"), types.ErrorCodeAccessDenied, http.StatusForbidden, types.ErrOptionWithSkipRetry())
	}
	if ch.GetBaseURL() != s.lockedContext[appconstant.ContextKeyChannelBaseUrl] ||
		!headerOverridesEqual(ch.GetHeaderOverride(), s.lockedContext[appconstant.ContextKeyChannelHeaderOverride]) {
		return types.NewErrorWithStatusCode(errors.New("upstream connection settings changed; reconnect required"), types.ErrorCodeAccessDenied, http.StatusForbidden, types.ErrOptionWithSkipRetry())
	}
	if prev, ok := s.lockedContext[appconstant.ContextKeyChannelSetting].(dto.ChannelSettings); ok && prev.Proxy != ch.GetSetting().Proxy {
		return types.NewErrorWithStatusCode(errors.New("upstream proxy changed; reconnect required"), types.ErrorCodeAccessDenied, http.StatusForbidden, types.ErrOptionWithSkipRetry())
	}

	usingGroup := common.GetContextKeyString(c, appconstant.ContextKeyUsingGroup)
	if usingGroup == "auto" {
		userGroup := common.GetContextKeyString(c, appconstant.ContextKeyUserGroup)
		if !slices.Contains(service.GetUserAutoGroupForUser(c.GetInt("id"), userGroup), s.lockedGroup) {
			return types.NewErrorWithStatusCode(errors.New("the connection group is no longer allowed"), types.ErrorCodeAccessDenied, http.StatusForbidden, types.ErrOptionWithSkipRetry())
		}
		common.SetContextKey(c, appconstant.ContextKeyAutoGroup, s.lockedGroup)
		usingGroup = s.lockedGroup
	}
	if _, specific := common.GetContextKey(c, appconstant.ContextKeyTokenSpecificChannelId); !specific {
		if !model.IsChannelEnabledForGroupModel(usingGroup, modelName, s.lockedChannelID) {
			return types.NewErrorWithStatusCode(errors.New("the connection channel is no longer allowed for this group and model"), types.ErrorCodeAccessDenied, http.StatusForbidden, types.ErrOptionWithSkipRetry())
		}
	}

	for key, value := range s.lockedContext {
		c.Set(string(key), value)
	}
	common.SetContextKey(c, appconstant.ContextKeyChannelSetting, ch.GetSetting())
	common.SetContextKey(c, appconstant.ContextKeyChannelOtherSetting, ch.GetOtherSettings())
	common.SetContextKey(c, appconstant.ContextKeyChannelParamOverride, ch.GetParamOverride())
	common.SetContextKey(c, appconstant.ContextKeyChannelModelMapping, ch.GetModelMapping())
	common.SetContextKey(c, appconstant.ContextKeyChannelStatusCodeMapping, ch.GetStatusCodeMapping())
	return nil
}

func headerOverridesEqual(a map[string]any, b any) bool {
	var bm map[string]any
	if b != nil {
		bm, _ = b.(map[string]any)
	}
	if len(a) == 0 && len(bm) == 0 {
		return true
	}
	return reflect.DeepEqual(a, bm)
}

func captureLockedChannelContext(c *gin.Context) map[appconstant.ContextKey]any {
	locked := make(map[appconstant.ContextKey]any)
	for _, key := range []appconstant.ContextKey{
		appconstant.ContextKeyChannelId,
		appconstant.ContextKeyChannelName,
		appconstant.ContextKeyChannelType,
		appconstant.ContextKeyChannelCreateTime,
		appconstant.ContextKeyChannelSetting,
		appconstant.ContextKeyChannelOtherSetting,
		appconstant.ContextKeyChannelParamOverride,
		appconstant.ContextKeyChannelHeaderOverride,
		appconstant.ContextKeyChannelOrganization,
		appconstant.ContextKeyChannelAutoBan,
		appconstant.ContextKeyChannelModelMapping,
		appconstant.ContextKeyChannelStatusCodeMapping,
		appconstant.ContextKeyChannelIsMultiKey,
		appconstant.ContextKeyChannelMultiKeyIndex,
		appconstant.ContextKeyChannelKey,
		appconstant.ContextKeyChannelBaseUrl,
	} {
		if val, ok := c.Get(string(key)); ok {
			locked[key] = val
		}
	}
	if apiVersion := c.GetString("api_version"); apiVersion != "" {
		locked["api_version"] = apiVersion
	}
	return locked
}

func (s *responsesWSSession) startTargetReader(target *websocket.Conn) {
	limit := int64(helper.DefaultMaxScannerBufferSize)
	if appconstant.StreamScannerMaxBufferMB > 0 {
		limit = int64(appconstant.StreamScannerMaxBufferMB) << 20
	}
	target.SetReadLimit(limit)
	s.workers.Add(1)
	go func() {
		defer s.workers.Done()
		for {
			kind, body, err := target.ReadMessage()
			// If this upstream connection was detached during early fallback or failover,
			// exit silently without injecting stale frames or closing the client session.
			if s.getTarget() != target {
				return
			}
			incoming := responsesWSMessage{kind: kind, body: body, err: err}
			if state := s.getCurrent(); state != nil {
				select {
				case state.inbox <- incoming:
					if err != nil {
						return
					}
					continue
				case <-state.done:
				case <-s.ctx.Done():
					return
				}
			}
			if s.getTarget() != target {
				return
			}
			if err != nil {
				if s.tryDetachTargetForHotFallback(target, fmt.Sprintf("upstream websocket closed while idle: %v", err), false, err) {
					return
				}
				code := websocket.CloseInternalServerErr
				var closeErr *websocket.CloseError
				if errors.As(err, &closeErr) && (closeErr.Code == websocket.CloseNormalClosure || closeErr.Code == websocket.CloseGoingAway) {
					code = closeErr.Code
				}
				s.shutdown(code, "upstream connection closed")
				return
			}
			if writeErr := s.writeClient(kind, body); writeErr != nil {
				s.shutdown(websocket.CloseInternalServerErr, "")
				return
			}
		}
	}()
}

func (s *responsesWSSession) getCurrent() *responsesWSCallState {
	s.stateMu.Lock()
	defer s.stateMu.Unlock()
	return s.current
}

func (s *responsesWSSession) tryReserveCurrent(state *responsesWSCallState) bool {
	s.stateMu.Lock()
	defer s.stateMu.Unlock()
	if s.current != nil {
		return false
	}
	s.current = state
	return true
}

func (s *responsesWSSession) getTarget() *websocket.Conn {
	s.connectionMu.Lock()
	defer s.connectionMu.Unlock()
	return s.target
}

func (s *responsesWSSession) setTarget(target *websocket.Conn) bool {
	s.connectionMu.Lock()
	defer s.connectionMu.Unlock()
	if s.ctx.Err() != nil {
		_ = target.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.CloseNormalClosure, ""), time.Now().Add(time.Second))
		_ = target.Close()
		return false
	}
	s.target = target
	return true
}

func (s *responsesWSSession) detachTarget(target *websocket.Conn) {
	s.connectionMu.Lock()
	var unregister func()
	toClose := target
	if target == nil || s.target == target {
		if toClose == nil {
			toClose = s.target
		}
		s.target = nil
		unregister = s.unregister
		s.unregister = nil
	}
	s.connectionMu.Unlock()
	if unregister != nil {
		unregister()
	}
	if toClose != nil {
		_ = toClose.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.CloseNormalClosure, ""), time.Now().Add(time.Second))
		_ = toClose.Close()
	}
}

func (s *responsesWSSession) tryDetachTargetForHotFallback(target *websocket.Conn, reason string, fromChannelClose bool, cause error) bool {
	s.connectionMu.Lock()
	if target != nil && s.target != target {
		s.connectionMu.Unlock()
		return true
	}
	eligible := s.hotFallbackEligible
	if fromChannelClose {
		eligible = s.hotFallbackAllowChannelClose
	}
	if !eligible || s.target == nil {
		s.connectionMu.Unlock()
		return false
	}
	toClose := s.target
	unregister := s.unregister
	s.target = nil
	s.unregister = nil
	s.passthroughDetached = true
	s.detachedReason = reason
	excludeChannel := true
	allowSameHTTP := true
	if fromChannelClose {
		isUpdated := strings.EqualFold(strings.TrimSpace(reason), "channel updated")
		excludeChannel = !isUpdated
		allowSameHTTP = isUpdated
	}
	s.detachedExcludeChannel = excludeChannel
	s.detachedAllowSameHTTP = allowSameHTTP
	s.connectionMu.Unlock()

	if unregister != nil {
		unregister()
	}
	if toClose != nil {
		_ = toClose.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.CloseNormalClosure, ""), time.Now().Add(time.Second))
		_ = toClose.Close()
	}
	// If a turn started concurrently while we detached the upstream socket, wake its
	// inbox immediately so it can hot-fallback cleanly instead of waiting for timeout.
	if state := s.getCurrent(); state != nil {
		notifyErr := &passthroughDetachedError{
			reason:           reason,
			fromChannelClose: fromChannelClose,
			excludeChannel:   excludeChannel,
			allowSameHTTP:    allowSameHTTP,
			cause:            cause,
		}
		select {
		case state.inbox <- responsesWSMessage{err: notifyErr}:
		default:
		}
	}
	return true
}

func (s *responsesWSSession) resetPassthroughBinding() {
	s.transport = responsesWSTransportUnbound
	s.lockedModel = ""
	s.lockedChannelID = 0
	s.lockedGroup = ""
	s.lockedKey = ""
	s.lockedKeyIndex = 0
	s.lockedWSMode = ""
	s.lockedSpecificChannel = false
	s.lockedContext = nil
	s.connectionMu.Lock()
	s.hotFallbackEligible = false
	s.hotFallbackAllowChannelClose = false
	s.passthroughDetached = false
	s.detachedReason = ""
	s.detachedExcludeChannel = false
	s.detachedAllowSameHTTP = false
	s.connectionMu.Unlock()
}

func drainStateInbox(state *responsesWSCallState) {
	if state == nil || state.inbox == nil {
		return
	}
	for {
		select {
		case <-state.inbox:
		default:
			return
		}
	}
}

func upstreamWSCloseToAPIError(err error) *types.NewAPIError {
	status := http.StatusBadGateway
	var closeErr *websocket.CloseError
	if errors.As(err, &closeErr) && closeErr.Code == websocket.CloseTryAgainLater {
		status = http.StatusServiceUnavailable
	}
	apiErr := types.NewErrorWithStatusCode(err, types.ErrorCodeDoRequestFailed, status)
	apiErr.Failure = &types.FailureEvidence{Source: types.FailureUpstream, Reason: "upstream_ws_close"}
	var detached *passthroughDetachedError
	if errors.As(err, &detached) && detached.fromChannelClose {
		apiErr.Failure = &types.FailureEvidence{Source: types.FailureGateway, Reason: "channel_detached"}
	}
	return apiErr
}

func isPreviousResponseNotFoundError(errObj *types.OpenAIError) bool {
	if errObj == nil {
		return false
	}
	code := strings.ToLower(strings.TrimSpace(fmt.Sprint(errObj.Code)))
	switch code {
	case "previous_response_not_found", "response_not_found", "invalid_previous_response_id":
		return true
	}
	combined := strings.ToLower(fmt.Sprintf("%s %v %s", errObj.Type, errObj.Code, errObj.Message))
	if strings.Contains(combined, "previous_response_not_found") || strings.Contains(combined, "response_not_found") {
		return true
	}
	if strings.Contains(combined, "previous_response_id") || strings.Contains(combined, "previous response") {
		if strings.Contains(combined, "not found") ||
			strings.Contains(combined, "does not exist") ||
			strings.Contains(combined, "not exist") ||
			strings.Contains(combined, "cannot be resolved") ||
			strings.Contains(combined, "cannot be found") ||
			strings.Contains(combined, "expired") ||
			strings.Contains(combined, "unknown") ||
			strings.Contains(combined, "invalid") {
			return true
		}
	}
	return false
}

func isEarlyPassthroughFallbackErrorEvent(status int, errObj *types.OpenAIError) bool {
	switch status {
	case http.StatusNotFound,
		http.StatusMethodNotAllowed,
		http.StatusUpgradeRequired,
		http.StatusNotImplemented,
		http.StatusBadGateway,
		http.StatusServiceUnavailable,
		http.StatusGatewayTimeout:
		return true
	}
	if errObj == nil {
		return false
	}
	combined := strings.ToLower(fmt.Sprintf("%s %v %s", errObj.Type, errObj.Code, errObj.Message))
	if strings.Contains(combined, "no available account") || strings.Contains(combined, "no_available_account") {
		return true
	}
	if strings.Contains(combined, "websocket") &&
		(strings.Contains(combined, "not supported") ||
			strings.Contains(combined, "unsupported") ||
			strings.Contains(combined, "unavailable") ||
			strings.Contains(combined, "disabled") ||
			strings.Contains(combined, "not implemented")) {
		return true
	}
	return false
}

func (s *responsesWSSession) writeTarget(kind int, message []byte) error {
	s.targetWriteMu.Lock()
	defer s.targetWriteMu.Unlock()
	target := s.getTarget()
	if target == nil {
		return errors.New("responses websocket upstream is not connected")
	}
	if err := target.SetWriteDeadline(time.Now().Add(responsesWSWriteTimeout)); err != nil {
		return err
	}
	return target.WriteMessage(kind, message)
}

func (s *responsesWSSession) writeClient(kind int, message []byte) error {
	s.clientWriteMu.Lock()
	defer s.clientWriteMu.Unlock()
	if err := s.client.SetWriteDeadline(time.Now().Add(responsesWSWriteTimeout)); err != nil {
		return err
	}
	if err := s.client.WriteMessage(kind, message); err != nil {
		return err
	}
	s.turnRespBytes.Add(int64(len(message)))
	return nil
}

func (s *responsesWSSession) writeClientPing() error {
	s.clientWriteMu.Lock()
	defer s.clientWriteMu.Unlock()
	return s.client.WriteControl(websocket.PingMessage, nil, time.Now().Add(responsesWSKeepaliveWriteTimout))
}

func (s *responsesWSSession) sendError(eventID, streamID string, apiErr *types.NewAPIError) {
	if apiErr == nil {
		return
	}
	payload, err := buildResponsesWSErrorPayload(eventID, streamID, apiErr)
	if err == nil {
		_ = s.writeClient(websocket.TextMessage, payload)
	}
}

func (s *responsesWSSession) shutdown(code int, reason string) {
	s.closeOnce.Do(func() {
		s.cancel()
		s.connectionMu.Lock()
		target, unregister := s.target, s.unregister
		s.target, s.unregister = nil, nil
		s.connectionMu.Unlock()
		if unregister != nil {
			unregister()
		}
		closeMsg := websocket.FormatCloseMessage(code, reason)
		_ = s.client.WriteControl(websocket.CloseMessage, closeMsg, time.Now().Add(time.Second))
		if target != nil {
			_ = target.WriteControl(websocket.CloseMessage, closeMsg, time.Now().Add(time.Second))
			_ = target.Close()
		}
		_ = s.client.Close()
	})
}

func (s *responsesWSSession) registerChannelClose(channelID int) {
	unreg := wsmanager.Register(channelID, wsmanager.KindResponses, func(reason string) {
		if s.tryDetachTargetForHotFallback(nil, reason, true, errors.New(reason)) {
			return
		}
		s.shutdown(websocket.ClosePolicyViolation, reason)
	})
	s.connectionMu.Lock()
	if s.ctx.Err() != nil {
		s.connectionMu.Unlock()
		unreg()
		return
	}
	s.unregister = unreg
	s.connectionMu.Unlock()
}

func channelSupportsNativeResponsesWS(channelType int, otherSettings dto.ChannelOtherSettings, requestPath, modelName string) bool {
	switch channelType {
	case appconstant.ChannelTypeOpenAI,
		appconstant.ChannelTypeAzure,
		appconstant.ChannelTypeCodex,
		appconstant.ChannelTypeCustom,
		appconstant.ChannelTypeXai:
		return true
	case appconstant.ChannelTypeAdvancedCustom:
		if otherSettings.AdvancedCustom == nil {
			return false
		}
		route, ok := otherSettings.AdvancedCustom.MatchPathForModel(requestPath, modelName)
		if !ok {
			return false
		}
		conv := strings.TrimSpace(route.Converter)
		return conv == "" || conv == "none"
	default:
		return false
	}
}

func isUnsupportedWebSocketHandshake(resp *http.Response, dialErr error) bool {
	if resp != nil {
		switch resp.StatusCode {
		case http.StatusOK,
			http.StatusBadRequest,
			http.StatusNotFound,
			http.StatusMethodNotAllowed,
			http.StatusUpgradeRequired,
			http.StatusNotImplemented,
			http.StatusMovedPermanently,
			http.StatusFound,
			http.StatusTemporaryRedirect,
			http.StatusPermanentRedirect:
			return true
		case http.StatusUnauthorized,
			http.StatusForbidden,
			http.StatusTooManyRequests,
			http.StatusInternalServerError,
			http.StatusBadGateway,
			http.StatusServiceUnavailable,
			http.StatusGatewayTimeout:
			return false
		}
	}
	return errors.Is(dialErr, websocket.ErrBadHandshake)
}

func mapBridgePrepareError(state *responsesWSCallState, err error) *types.NewAPIError {
	switch {
	case errors.Is(err, ErrResponsesWSBridgeHistoryLimit):
		state.closeCode = websocket.CloseTryAgainLater
		state.closeReason = "bridge replay history unavailable; reconnect and send full input"
		return types.WithOpenAIError(types.OpenAIError{
			Type:    "invalid_request_error",
			Code:    "previous_response_not_found",
			Message: err.Error(),
		}, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
	case errors.Is(err, ErrResponsesWSPreviousResponseNotFound):
		return types.WithOpenAIError(types.OpenAIError{
			Type:    "invalid_request_error",
			Code:    "previous_response_not_found",
			Message: err.Error(),
		}, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
	default:
		return newResponsesWSInvalidRequestError(err)
	}
}

func buildResponsesWSPassthroughPayload(c *gin.Context, info *relaycommon.RelayInfo, adaptor relaychannel.Adaptor, create responsesWSCreateRequest) ([]byte, *types.NewAPIError) {
	var jsonData []byte
	passThrough := (model_setting.GetGlobalSettings().PassThroughRequestEnabled || info.ChannelSetting.PassThroughBodyEnabled) && !relaycommon.ShouldMimicClaudeCode(info)
	if passThrough {
		modelOnly := &dto.OpenAIResponsesRequest{Model: create.Request.Model}
		if err := helper.ModelMappedHelper(c, info, modelOnly); err != nil {
			return nil, types.NewError(err, types.ErrorCodeChannelModelMappedError, types.ErrOptionWithSkipRetry())
		}
		jsonData = bytes.Clone(create.Body)
		if info.UpstreamModelName != "" && info.UpstreamModelName != info.OriginModelName {
			if updated, sErr := sjson.SetBytes(jsonData, "model", info.UpstreamModelName); sErr == nil {
				jsonData = updated
			}
		}
	} else {
		reqCopy, err := common.DeepCopy(&create.Request)
		if err != nil {
			return nil, types.NewError(err, types.ErrorCodeInvalidRequest, types.ErrOptionWithSkipRetry())
		}
		if err := helper.ModelMappedHelper(c, info, reqCopy); err != nil {
			return nil, types.NewError(err, types.ErrorCodeChannelModelMappedError, types.ErrOptionWithSkipRetry())
		}
		converted, convErr := adaptor.ConvertOpenAIResponsesRequest(c, info, *reqCopy)
		if convErr != nil {
			return nil, types.NewError(convErr, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
		}
		relaycommon.AppendRequestConversionFromRequest(info, converted)
		var mErr error
		jsonData, mErr = common.Marshal(converted)
		if mErr != nil {
			return nil, types.NewError(mErr, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
		}
		jsonData, mErr = relaycommon.RemoveDisabledFields(jsonData, info.ChannelOtherSettings, info.ChannelSetting.PassThroughBodyEnabled)
		if mErr != nil {
			return nil, types.NewError(mErr, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
		}
		if len(info.ParamOverride) > 0 {
			jsonData, mErr = relaycommon.ApplyParamOverrideWithRelayInfo(jsonData, info)
			if mErr != nil {
				return nil, newAPIErrorFromParamOverride(mErr)
			}
		}
	}

	return buildResponsesWSCreateEventBytes(jsonData, create.Generate, create.StreamID)
}

func buildResponsesWSCreateEventBytes(jsonData []byte, generate json.RawMessage, streamID string) ([]byte, *types.NewAPIError) {
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(jsonData, &fields); err != nil || fields == nil {
		return nil, types.NewError(errors.New("response.create payload must be a JSON object"), types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
	}
	for _, key := range []string{"type", "event_id", "background", "stream", "stream_options"} {
		delete(fields, key)
	}
	fields["type"] = json.RawMessage(`"` + responsesWSEventTypeResponseCreate + `"`)
	if streamID != "" {
		if encoded, err := json.Marshal(streamID); err == nil {
			fields["stream_id"] = encoded
		}
	}
	if len(bytes.TrimSpace(generate)) > 0 {
		fields["generate"] = bytes.TrimSpace(generate)
	}
	out, err := json.Marshal(fields)
	if err != nil {
		return nil, types.NewError(err, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
	}
	return out, nil
}

func parseResponsesWSEnvelope(message []byte) (responsesWSCreateEnvelope, string, error) {
	var event responsesWSCreateEnvelope
	if err := common.Unmarshal(message, &event); err != nil {
		return event, "", fmt.Errorf("invalid websocket event json: %w", err)
	}
	streamRaw := event.StreamID
	if len(streamRaw) == 0 && len(event.Response) > 0 {
		var wrapped struct {
			StreamID json.RawMessage `json:"stream_id"`
		}
		if err := common.Unmarshal(event.Response, &wrapped); err == nil {
			streamRaw = wrapped.StreamID
		}
	}
	var streamID string
	if len(bytes.TrimSpace(streamRaw)) > 0 && !bytes.Equal(bytes.TrimSpace(streamRaw), []byte("null")) {
		if err := common.Unmarshal(streamRaw, &streamID); err != nil || len(streamID) < 1 || len(streamID) > 256 {
			return event, "", errors.New("stream_id must be a non-empty string up to 256 characters")
		}
	}
	if strings.TrimSpace(event.Type) == "" {
		return event, streamID, errors.New("websocket event type is required")
	}
	return event, streamID, nil
}

func normalizeResponsesWSCreateEvent(message []byte, event responsesWSCreateEnvelope, streamID string) (responsesWSCreateRequest, error) {
	create := responsesWSCreateRequest{
		StreamID: streamID,
		Generate: bytes.Clone(bytes.TrimSpace(event.Generate)),
		EventID:  event.EventID,
	}
	source := message
	if len(bytes.TrimSpace(event.Response)) > 0 {
		source = event.Response
	}
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(source, &fields); err != nil || fields == nil {
		return create, errors.New("response.create request must be a JSON object")
	}
	if len(create.Generate) == 0 {
		if gen, ok := fields["generate"]; ok {
			create.Generate = bytes.Clone(bytes.TrimSpace(gen))
		}
	}
	for _, key := range []string{"type", "event_id", "background", "stream", "stream_options", "generate", "stream_id"} {
		delete(fields, key)
	}
	payload, err := json.Marshal(fields)
	if err != nil {
		return create, err
	}
	if err := common.Unmarshal(payload, &create.Request); err != nil {
		return create, err
	}
	create.Request.Stream = nil
	create.Request.StreamOptions = nil
	create.Body = payload
	return create, nil
}

func observeResponsesStreamEventForUsage(
	c *gin.Context,
	info *relaycommon.RelayInfo,
	streamResp *dto.ResponsesStreamResponse,
	raw []byte,
	usage *dto.Usage,
	textBuilder *strings.Builder,
) {
	if streamResp == nil || usage == nil {
		return
	}
	info.ObserveResponsesEvent(streamResp)
	switch streamResp.Type {
	case "response.completed", "response.done", "response.incomplete", "response.failed", "response.cancelled", "response.canceled":
		if streamResp.Response != nil {
			if streamResp.Response.Usage != nil {
				u := streamResp.Response.Usage
				if u.InputTokens != 0 {
					usage.PromptTokens = u.InputTokens
				}
				if u.OutputTokens != 0 {
					usage.CompletionTokens = u.OutputTokens
				}
				if u.TotalTokens != 0 {
					usage.TotalTokens = u.TotalTokens
				}
				if u.InputTokensDetails != nil {
					usage.PromptTokensDetails.CachedTokens = u.InputTokensDetails.CachedTokens
					usage.PromptTokensDetails.CacheWriteTokens = u.InputTokensDetails.CacheWriteTokens
					cachedField := gjson.GetBytes(raw, "response.usage.input_tokens_details.cached_tokens")
					usage.CacheReadUnavailable = usage.PromptTokensDetails.CachedTokens == 0 && !(cachedField.Exists() && cachedField.Type == gjson.Number)
				}
			}
			if textBuilder.Len() == 0 && usage.CompletionTokens == 0 {
				textBuilder.WriteString(relayconvert.ExtractOutputTextFromResponses(streamResp.Response))
			}
			if (streamResp.Type == "response.completed" || streamResp.Type == "response.done") &&
				streamResp.Response.HasImageGenerationCall() {
				c.Set("image_generation_call", true)
				c.Set("image_generation_call_quality", streamResp.Response.GetQuality())
				c.Set("image_generation_call_size", streamResp.Response.GetSize())
			}
		}
	case "response.output_text.delta", "response.function_call_arguments.delta",
		"response.reasoning_summary_text.delta", "response.reasoning_text.delta", "response.refusal.delta":
		textBuilder.WriteString(streamResp.Delta)
	case dto.ResponsesOutputTypeItemDone:
		if streamResp.Item != nil && streamResp.Item.Type == dto.BuildInCallWebSearchCall {
			if info != nil && info.ResponsesUsageInfo != nil && info.ResponsesUsageInfo.BuiltInTools != nil {
				if wsTool, exists := info.ResponsesUsageInfo.BuiltInTools[dto.BuildInToolWebSearchPreview]; exists && wsTool != nil {
					wsTool.CallCount++
				}
			}
		}
	}
}

func checkResponsesWSModelAccess(c *gin.Context, modelName string) *types.NewAPIError {
	if !common.GetContextKeyBool(c, appconstant.ContextKeyTokenModelLimitEnabled) {
		return nil
	}
	raw, ok := common.GetContextKey(c, appconstant.ContextKeyTokenModelLimit)
	if !ok {
		return types.NewErrorWithStatusCode(
			errors.New(i18n.T(c, i18n.MsgDistributorTokenNoModelAccess)),
			types.ErrorCodeAccessDenied,
			http.StatusForbidden,
			types.ErrOptionWithSkipRetry(),
		)
	}
	tokenModelLimit, ok := raw.(map[string]bool)
	if !ok {
		tokenModelLimit = map[string]bool{}
	}
	matchName := ratio_setting.FormatMatchingModelName(modelName)
	if _, allowed := tokenModelLimit[matchName]; !allowed {
		return types.NewErrorWithStatusCode(
			errors.New(i18n.T(c, i18n.MsgDistributorTokenModelForbidden, map[string]any{"Model": modelName})),
			types.ErrorCodeAccessDenied,
			http.StatusForbidden,
			types.ErrOptionWithSkipRetry(),
		)
	}
	return nil
}

func buildResponsesWSErrorPayload(eventID, streamID string, apiErr *types.NewAPIError) ([]byte, error) {
	if apiErr == nil {
		return nil, errors.New("api error is nil")
	}
	status := apiErr.StatusCode
	if status == 0 {
		status = http.StatusInternalServerError
	}
	openaiErr := apiErr.ToOpenAIError()
	return common.Marshal(&responsesWSErrorEvent{
		Type:     "error",
		Status:   status,
		EventID:  eventID,
		StreamID: streamID,
		Error:    &openaiErr,
	})
}

func newResponsesWSInvalidRequestError(err error) *types.NewAPIError {
	return types.NewErrorWithStatusCode(err, types.ErrorCodeInvalidRequest, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
}

func appendUsedChannel(c *gin.Context, channelID int) {
	used := c.GetStringSlice("use_channel")
	used = append(used, fmt.Sprintf("%d", channelID))
	c.Set("use_channel", used)
}

func responsesWSModerationDiagnostics(modelName string, meta *types.TokenCountMeta) map[string]any {
	diagnostics := service.ModerationDiagnostics(meta)
	diagnostics["failure_mode"] = setting.NormalizeModerationFailureMode(setting.ModerationFailureMode)
	diagnostics["origin_model_name"] = modelName
	diagnostics["upstream_model_name"] = modelName
	diagnostics["is_stream"] = true
	diagnostics["ws"] = true
	return diagnostics
}

func recordResponsesWSPrecheckErrorLog(c *gin.Context, modelName string, err *types.NewAPIError, extra map[string]any) {
	if !appconstant.ErrorLogEnabled || !types.IsRecordErrorLog(err) {
		return
	}
	userId := c.GetInt("id")
	tokenName := c.GetString("token_name")
	if modelName == "" {
		modelName = c.GetString("original_model")
	}
	tokenId := c.GetInt("token_id")
	userGroup := common.GetContextKeyString(c, appconstant.ContextKeyUsingGroup)
	if userGroup == "" {
		userGroup = c.GetString("group")
	}
	other := map[string]any{
		"ws":           true,
		"request_path": "/v1/responses",
		"error_type":   err.GetErrorType(),
		"error_code":   err.GetErrorCode(),
		"status_code":  err.StatusCode,
	}
	adminInfo := make(map[string]any, len(extra)+3)
	adminInfo["failure"] = service.IdentifyRelayFailure(c, nil, err)
	for key, value := range extra {
		other[key] = value
		adminInfo[key] = value
	}
	if wsMode := c.GetString("responses_ws_mode"); wsMode != "" {
		adminInfo["responses_ws_mode"] = wsMode
	}
	if snapshot := common.BuildRequestSnapshot(c); len(snapshot) > 0 {
		adminInfo["request_snapshot"] = snapshot
	}
	other["admin_info"] = adminInfo
	startTime := common.GetContextKeyTime(c, appconstant.ContextKeyRequestStartTime)
	if startTime.IsZero() {
		startTime = time.Now()
	}
	elapsed := time.Since(startTime)
	other["use_time_ms"] = elapsed.Milliseconds()
	useTimeSeconds := int(elapsed / time.Second)
	model.RecordErrorLog(c, userId, 0, modelName, tokenName, err.MaskSensitiveErrorWithStatusCode(), tokenId, useTimeSeconds, true, userGroup, other)
}

func recordResponsesWSModerationErrorLog(c *gin.Context, modelName string, err *types.NewAPIError, moderationResult *service.ModerationResult, moderationErr error) {
	extra := map[string]any{
		"moderation": moderationResult,
	}
	if moderationErr != nil {
		extra["moderation_error"] = moderationErr.Error()
	}
	recordResponsesWSPrecheckErrorLog(c, modelName, err, extra)
}
