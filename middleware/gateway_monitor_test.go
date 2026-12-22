package middleware

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/pkg/gatewaymetrics"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestGatewayMonitorCountsReadPayloadOnceAndKeepsStreamEvidence(t *testing.T) {
	engine := gin.New()
	engine.Use(GatewayMonitor(), TrafficMeter())
	engine.POST("/v1/messages", func(c *gin.Context) {
		w, ok := c.Writer.(*monitorWriter)
		require.True(t, ok)
		assert.Same(t, w.ResponseWriter, w.Unwrap())
		assert.Zero(t, w.firstNS.Load())
		defer c.Request.Body.Close()
		raw, _ := common.GetTrafficBytes(c)
		assert.EqualValues(t, 9, raw)
		assert.Zero(t, monitorSample(c, w).InBytes)
		// A request that was rejected after a prefix must not count unread bytes.
		_, err := io.ReadFull(c.Request.Body, make([]byte, 3))
		require.NoError(t, err)
		_, err = w.WriteString("data: ")
		require.NoError(t, err)
		first := w.firstNS.Load()
		assert.Positive(t, first)
		w.Flush()
		_, err = w.Write([]byte("hello\n\n"))
		require.NoError(t, err)
		assert.Equal(t, first, w.firstNS.Load())
		c.Set(service.FinalRelayTTFTKey, int64(0))
		service.RecordFinalRelayFailure(c, &types.FailureEvidence{Source: types.FailureUpstream, Reason: "upstream_eof"})
		s := monitorSample(c, w)
		assert.Equal(t, gatewaymetrics.Relay, s.Kind)
		assert.Equal(t, 200, s.Status)
		assert.EqualValues(t, 3, s.InBytes)
		assert.EqualValues(t, 13, s.OutBytes)
		assert.True(t, s.HasTTFT && s.HasFirstByte)
		require.NotNil(t, s.Failure)
		assert.Equal(t, types.FailureUpstream, s.Failure.Source)
	})
	request := httptest.NewRequest("POST", "/v1/messages", strings.NewReader("123456789"))
	request.Header.Set("Upgrade", "websocket")
	request.Header.Set("Connection", "Upgrade")
	result := httptest.NewRecorder()
	engine.ServeHTTP(result, request)
	assert.Equal(t, "data: hello\n\n", result.Body.String())
}

func TestGatewayMonitorDoesNotGuessFrom499(t *testing.T) {
	for _, tt := range []struct {
		path   string
		kind   gatewaymetrics.Kind
		ctx    context.Context
		status int
		want   string
	}{
		{"/api/user/self", gatewaymetrics.API, context.Background(), 499, ""},
		{"/v1/responses", gatewaymetrics.Relay, context.Background(), 499, ""},
		{"/assets/app.js", gatewaymetrics.Web, context.Background(), 200, ""},
		{"/v1/messages", gatewaymetrics.Relay, nil, 200, types.FailureClient},
	} {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		if tt.ctx == nil {
			cancelled, cancel := context.WithCancel(context.Background())
			cancel()
			tt.ctx = cancelled
		}
		c.Request = httptest.NewRequestWithContext(tt.ctx, http.MethodGet, tt.path, nil)
		w := &monitorWriter{ResponseWriter: c.Writer, started: time.Now()}
		c.Writer = w
		w.WriteHeader(tt.status)
		s := monitorSample(c, w)
		assert.Equal(t, tt.kind, s.Kind)
		assert.Equal(t, tt.status, s.Status)
		assert.False(t, s.HasFirstByte || s.HasTTFT)
		if tt.want == "" {
			assert.Nil(t, s.Failure)
		} else {
			require.NotNil(t, s.Failure)
			assert.Equal(t, tt.want, s.Failure.Source)
		}
		common.SetRequestTrafficBytes(c, 41)
		common.SetResponseTrafficBytes(c, 93)
		s = monitorSample(c, w)
		assert.EqualValues(t, 41, s.InBytes)
		assert.EqualValues(t, 93, s.OutBytes)
	}
}

func TestGatewayMonitorSkipsObserverAndUpgrade(t *testing.T) {
	router := gin.New()
	router.Use(GatewayMonitor())
	router.NoRoute(func(c *gin.Context) {
		_, wrapped := c.Writer.(*monitorWriter)
		assert.False(t, wrapped)
	})
	for _, path := range []string{"/api/system-monitor", "/api/system-monitor/ping", "/pg/conversations/1/runs/2/events", "/v1/responses"} {
		r := httptest.NewRequest("GET", path, nil)
		if path == "/v1/responses" {
			r.Header.Set("Upgrade", "websocket")
			r.Header.Set("Connection", "Upgrade")
		}
		router.ServeHTTP(httptest.NewRecorder(), r)
	}
}
