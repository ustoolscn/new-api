package controller

import (
	"bytes"
	"context"
	"errors"
	"net"
	"net/http"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relay"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/types"
	"github.com/gin-gonic/gin"
	"github.com/gorilla/websocket"
)

var responsesWSUpgrader = websocket.Upgrader{
	ReadBufferSize:    64 << 10,
	WriteBufferSize:   64 << 10,
	EnableCompression: true,
	CheckOrigin: func(r *http.Request) bool {
		return true
	},
}

type responsesWSRequestContextKey struct{}

type responsesWSRequestState struct {
	requestID string
	handle    func(*gin.Context) *types.NewAPIError
	apiError  *types.NewAPIError
}

var (
	responsesWSRequestEngineOnce sync.Once
	responsesWSRequestEngineInst *gin.Engine
)

// getResponsesWSRequestEngine returns a minimal internal Gin engine used to
// run standard per-turn middleware (cleanup, token auth, rate limit,
// concurrency limit, wallet tracking) for every response.create frame on a
// persistent WebSocket connection.
func getResponsesWSRequestEngine() *gin.Engine {
	responsesWSRequestEngineOnce.Do(func() {
		engine := gin.New()
		engine.ForwardedByClientIP = false
		_ = engine.SetTrustedProxies(nil)
		engine.POST("/v1/responses",
			middleware.GatewayMonitor(), middleware.RouteTag("relay"),
			func(c *gin.Context) {
				state := c.Request.Context().Value(responsesWSRequestContextKey{}).(*responsesWSRequestState)
				c.Set(common.RequestIdKey, state.requestID)
				common.SetContextKey(c, constant.ContextKeyRequestStartTime, time.Now())
				c.Next()
			},
			middleware.BodyStorageCleanup(),
			middleware.TokenAuth(),
			middleware.ModelRequestRateLimit(),
			middleware.ModelRequestConcurrencyLimit(),
			func(c *gin.Context) {
				if userID := c.GetInt("id"); userID > 0 {
					end, err := model.TrackWalletRequest(userID)
					if err != nil {
						state := c.Request.Context().Value(responsesWSRequestContextKey{}).(*responsesWSRequestState)
						state.apiError = types.NewErrorWithStatusCode(errors.New("wallet_unavailable"), types.ErrorCodeInvalidRequest, http.StatusServiceUnavailable, types.ErrOptionWithSkipRetry())
						c.Status(http.StatusServiceUnavailable)
						return
					}
					defer end()
				}
				state := c.Request.Context().Value(responsesWSRequestContextKey{}).(*responsesWSRequestState)
				state.apiError = state.handle(c)
				if state.apiError != nil {
					service.RecordFinalRelayFailure(c, service.IdentifyRelayFailure(c, nil, state.apiError))
					status := state.apiError.StatusCode
					if status < http.StatusBadRequest {
						status = http.StatusInternalServerError
					}
					c.Status(status)
				}
			},
		)
		responsesWSRequestEngineInst = engine
	})
	return responsesWSRequestEngineInst
}

type responsesWSBufferWriter struct {
	header http.Header
	status int
	body   bytes.Buffer
}

func (w *responsesWSBufferWriter) Header() http.Header { return w.header }
func (w *responsesWSBufferWriter) WriteHeader(status int) {
	if w.status == 0 {
		w.status = status
	}
}
func (w *responsesWSBufferWriter) Write(data []byte) (int, error) {
	w.WriteHeader(http.StatusOK)
	return w.body.Write(data)
}

func newResponsesWSRequestRunner(c *gin.Context) relay.ResponsesWSRequestRunner {
	// Capture incoming auth/session headers once before the handshake upgrades.
	headers := c.Request.Header.Clone()
	for _, name := range []string{
		"Connection",
		"Upgrade",
		"Sec-WebSocket-Key",
		"Sec-WebSocket-Version",
		"Sec-WebSocket-Extensions",
		"Sec-WebSocket-Protocol",
		"Content-Length",
		"Content-Encoding",
	} {
		headers.Del(name)
	}
	remoteAddr := net.JoinHostPort(c.ClientIP(), "0")
	return func(request *http.Request, requestID string, handle func(*gin.Context) *types.NewAPIError) *types.NewAPIError {
		state := &responsesWSRequestState{
			requestID: requestID,
			handle:    handle,
		}
		ctx := context.WithValue(request.Context(), responsesWSRequestContextKey{}, state)
		ctx = context.WithValue(ctx, common.RequestIdKey, requestID)
		req := request.Clone(ctx)
		req.Method = http.MethodPost
		req.URL.Path = "/v1/responses"
		req.URL.RawPath = ""
		req.Header = headers.Clone()
		req.Header.Set("Content-Type", "application/json")
		req.RemoteAddr = remoteAddr

		respWriter := &responsesWSBufferWriter{header: make(http.Header)}
		getResponsesWSRequestEngine().ServeHTTP(respWriter, req)
		if state.apiError != nil {
			return state.apiError
		}
		if respWriter.status < http.StatusBadRequest {
			return nil
		}
		var body struct {
			Error *types.OpenAIError `json:"error"`
		}
		if common.Unmarshal(respWriter.body.Bytes(), &body) == nil && body.Error != nil {
			return types.WithOpenAIError(*body.Error, respWriter.status, types.ErrOptionWithSkipRetry())
		}
		return types.NewErrorWithStatusCode(
			errors.New(http.StatusText(respWriter.status)),
			types.ErrorCodeInvalidRequest,
			respWriter.status,
			types.ErrOptionWithSkipRetry(),
		)
	}
}

// ResponsesWebSocket handles GET /v1/responses WebSocket upgrade requests for
// OpenAI Responses API / Codex incremental sessions.
func ResponsesWebSocket(c *gin.Context) {
	requestID := c.GetString(common.RequestIdKey)
	runner := newResponsesWSRequestRunner(c)

	ws, err := responsesWSUpgrader.Upgrade(c.Writer, c.Request, nil)
	if err != nil {
		return
	}
	defer ws.Close()

	deps := relay.ResponsesWSDeps{
		SetupChannelContext: middleware.SetupContextForSelectedChannel,
		ProcessChannelError: processChannelError,
		ShouldRetry:         shouldRetry,
	}

	if apiErr := relay.ResponsesWebSocketHelper(c, ws, runner, deps); apiErr != nil {
		logger.LogError(c, "responses websocket relay error: "+common.LocalLogPreview(apiErr.Error()))
		apiErr.SetMessage(common.MessageWithRequestId(apiErr.Error(), requestID))
		helper.WssError(c, ws, apiErr.ToOpenAIError())
	}
}
