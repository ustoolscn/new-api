package middleware

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"sync/atomic"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/pkg/gatewaymetrics"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/types"
	"github.com/gin-gonic/gin"
	"github.com/gorilla/websocket"
)

// Preserve Gin's streaming and upgrade interfaces. Measure the first
// successful body write separately from an upstream model's first token.
type monitorWriter struct {
	gin.ResponseWriter
	started time.Time
	firstNS atomic.Int64
	failed  atomic.Bool
}

func (w *monitorWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }

func (w *monitorWriter) observe(n int, err error) {
	if n > 0 && w.firstNS.Load() == 0 {
		w.firstNS.CompareAndSwap(0, max(1, time.Since(w.started).Nanoseconds()))
	}
	if err != nil {
		w.failed.Store(true)
	}
}

func (w *monitorWriter) Write(p []byte) (int, error) {
	n, err := w.ResponseWriter.Write(p)
	w.observe(n, err)
	return n, err
}

func (w *monitorWriter) WriteString(p string) (int, error) {
	n, err := w.ResponseWriter.WriteString(p)
	w.observe(n, err)
	return n, err
}

func monitorKind(c *gin.Context) gatewaymetrics.Kind {
	path := c.Request.URL.Path
	tag := c.GetString(RouteTagKey)
	switch {
	case tag == "api" || tag == "old_api" || strings.HasPrefix(path, "/api/") || strings.HasPrefix(path, "/pg/"):
		return gatewaymetrics.API
	case tag == "relay" || strings.HasPrefix(path, "/v1/") || strings.HasPrefix(path, "/v1beta/"):
		return gatewaymetrics.Relay
	default:
		return gatewaymetrics.Web
	}
}

func monitorSample(c *gin.Context, w *monitorWriter) gatewaymetrics.Sample {
	first := w.firstNS.Load()
	in, out := common.MeasuredTrafficBytes(c)
	failureVal, _ := c.Get(service.FinalRelayFailureKey)
	cause, _ := failureVal.(*types.FailureEvidence)
	status := w.Status()
	if cause == nil {
		switch {
		case w.failed.Load():
			cause = &types.FailureEvidence{Source: types.FailureClient, Reason: "downstream_write"}
		case errors.Is(c.Request.Context().Err(), context.DeadlineExceeded):
			cause = &types.FailureEvidence{Source: types.FailureGateway, Reason: "request_deadline"}
		case errors.Is(c.Request.Context().Err(), context.Canceled) && !w.Written():
			cause = &types.FailureEvidence{Source: types.FailureClient, Reason: "request_canceled"}
		}
	}
	ttft, ok := c.Get(service.FinalRelayTTFTKey)
	ms, measured := ttft.(int64)
	return gatewaymetrics.Sample{Kind: monitorKind(c), Status: status, Failure: cause, InBytes: in, OutBytes: out,
		ElapsedMS: time.Since(w.started).Milliseconds(), FirstByteMS: time.Duration(first).Milliseconds(), HasFirstByte: first > 0,
		TTFTMS: ms, HasTTFT: ok && measured}
}

func GatewayMonitor() gin.HandlerFunc {
	return func(c *gin.Context) {
		// Measure each response.create via its internal POST. Do not count an
		// idle WebSocket, a long-lived event subscription or this monitor itself.
		if (c.Request.Method == http.MethodGet && websocket.IsWebSocketUpgrade(c.Request)) || c.Request.Method == http.MethodOptions ||
			strings.HasPrefix(c.Request.URL.Path, "/api/system-monitor") ||
			(strings.HasPrefix(c.Request.URL.Path, "/pg/") && strings.HasSuffix(c.Request.URL.Path, "/events")) {
			c.Next()
			return
		}
		w := &monitorWriter{ResponseWriter: c.Writer, started: time.Now()}
		if c.Request.Body != nil && c.Request.Body != http.NoBody {
			common.AttachRequestTrafficCounter(c)
		}
		c.Writer = w
		gatewaymetrics.StartRequest()
		defer func() { gatewaymetrics.FinishRequest(monitorSample(c, w)) }()
		c.Next()
	}
}
