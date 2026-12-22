package relay

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	appconstant "github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/wsmanager"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/QuantumNous/new-api/types"

	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/gorilla/websocket"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
	"gorm.io/gorm"
)

func initTestHTTPClientForWS() {
	if service.GetHttpClient() == nil {
		service.InitHttpClient()
	}
}

func setupDirectWSTestServer(t *testing.T, ch *model.Channel) (*httptest.Server, func()) {
	return setupWSTestServer(t, ch)
}

func setupPoolWSTestServer(t *testing.T) (*httptest.Server, func()) {
	return setupWSTestServer(t, nil)
}

func setupWSTestServer(t *testing.T, pinnedChannel *model.Channel) (*httptest.Server, func()) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	initTestHTTPClientForWS()

	upgrader := websocket.Upgrader{
		EnableCompression: true,
		CheckOrigin:       func(r *http.Request) bool { return true },
	}

	router := gin.New()
	router.GET("/v1/responses", func(c *gin.Context) {
		ws, err := upgrader.Upgrade(c.Writer, c.Request, nil)
		if err != nil {
			return
		}
		defer ws.Close()

		runner := func(req *http.Request, requestID string, handle func(*gin.Context) *types.NewAPIError) *types.NewAPIError {
			subRec := httptest.NewRecorder()
			subCtx, _ := gin.CreateTestContext(subRec)
			subCtx.Request = req
			subCtx.Set(common.RequestIdKey, requestID)
			subCtx.Set("id", 1)
			subCtx.Set("username", "test_student")
			subCtx.Set("group", "default")
			subCtx.Set("token_id", 1)
			subCtx.Set("token_name", "codex-key")
			common.SetContextKey(subCtx, appconstant.ContextKeyTokenKey, "test-token-key")
			common.SetContextKey(subCtx, appconstant.ContextKeyTokenUnlimited, true)
			common.SetContextKey(subCtx, appconstant.ContextKeyUsingGroup, "default")
			common.SetContextKey(subCtx, appconstant.ContextKeyUserGroup, "default")
			common.SetContextKey(subCtx, appconstant.ContextKeyTokenGroup, "default")
			if pinnedChannel != nil {
				common.SetContextKey(subCtx, appconstant.ContextKeyTokenSpecificChannelId, fmt.Sprintf("%d", pinnedChannel.Id))
			}
			return handle(subCtx)
		}

		deps := ResponsesWSDeps{
			SetupChannelContext: func(c *gin.Context, selected *model.Channel, modelName string) *types.NewAPIError {
				c.Set("original_model", modelName)
				common.SetContextKey(c, appconstant.ContextKeyChannelId, selected.Id)
				common.SetContextKey(c, appconstant.ContextKeyChannelName, selected.Name)
				common.SetContextKey(c, appconstant.ContextKeyChannelType, selected.Type)
				common.SetContextKey(c, appconstant.ContextKeyChannelSetting, selected.GetSetting())
				common.SetContextKey(c, appconstant.ContextKeyChannelOtherSetting, selected.GetOtherSettings())
				common.SetContextKey(c, appconstant.ContextKeyChannelKey, selected.Key)
				common.SetContextKey(c, appconstant.ContextKeyChannelBaseUrl, selected.GetBaseURL())
				return nil
			},
		}

		_ = ResponsesWebSocketHelper(c, ws, runner, deps)
	})

	srv := httptest.NewServer(router)
	return srv, srv.Close
}

func readWSEventsUntilTerminal(t *testing.T, conn *websocket.Conn) []string {
	t.Helper()
	var events []string
	require.NoError(t, conn.SetReadDeadline(time.Now().Add(10*time.Second)))
	for {
		_, msg, err := conn.ReadMessage()
		require.NoError(t, err)
		s := string(msg)
		events = append(events, s)
		evType := gjson.Get(s, "type").String()
		if evType == "response.completed" || evType == "response.done" || evType == "response.failed" || evType == "response.cancelled" || evType == "error" {
			return events
		}
	}
}

func TestResponsesWebSocket_AutoFallbackToHTTPBridgeIncremental(t *testing.T) {
	// Mock HTTP-only third-party relay upstream:
	// - GET /v1/responses (WS upgrade attempt) returns 404 Not Found
	// - POST /v1/responses returns standard Responses SSE events
	var (
		mu             sync.Mutex
		wsAttempts     atomic.Int32
		httpBodies     []string
		httpCallNumber atomic.Int32
	)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet {
			wsAttempts.Add(1)
			http.Error(w, "websocket not supported by this relay", http.StatusNotFound)
			return
		}
		raw, err := io.ReadAll(r.Body)
		require.NoError(t, err)
		mu.Lock()
		httpBodies = append(httpBodies, string(raw))
		mu.Unlock()

		turn := httpCallNumber.Add(1)
		w.Header().Set("Content-Type", "text/event-stream")
		flusher, _ := w.(http.Flusher)

		if turn == 1 {
			fmt.Fprint(w, "event: response.created\ndata: {\"type\":\"response.created\",\"response\":{\"id\":\"resp_http_1\",\"status\":\"in_progress\"}}\n\n")
			flusher.Flush()
			fmt.Fprint(w, "event: response.output_item.done\ndata: {\"type\":\"response.output_item.done\",\"item\":{\"id\":\"fc_1\",\"type\":\"function_call\",\"call_id\":\"call_abc\",\"name\":\"list_files\",\"arguments\":\"{}\"}}\n\n")
			flusher.Flush()
			fmt.Fprint(w, "event: response.completed\ndata: {\"type\":\"response.completed\",\"response\":{\"id\":\"resp_http_1\",\"status\":\"completed\",\"output\":[{\"id\":\"fc_1\",\"type\":\"function_call\",\"call_id\":\"call_abc\",\"name\":\"list_files\",\"arguments\":\"{}\"}],\"usage\":{\"input_tokens\":100,\"output_tokens\":20,\"total_tokens\":120}}}\n\n")
			flusher.Flush()
			return
		}

		fmt.Fprint(w, "event: response.created\ndata: {\"type\":\"response.created\",\"response\":{\"id\":\"resp_http_2\",\"status\":\"in_progress\"}}\n\n")
		flusher.Flush()
		fmt.Fprint(w, "event: response.output_text.delta\ndata: {\"type\":\"response.output_text.delta\",\"delta\":\"All done!\"}\n\n")
		flusher.Flush()
		fmt.Fprint(w, "event: response.completed\ndata: {\"type\":\"response.completed\",\"response\":{\"id\":\"resp_http_2\",\"status\":\"completed\",\"output\":[{\"id\":\"msg_2\",\"type\":\"message\",\"role\":\"assistant\",\"content\":[{\"type\":\"output_text\",\"text\":\"All done!\"}]}],\"usage\":{\"input_tokens\":150,\"output_tokens\":10,\"total_tokens\":160}}}\n\n")
		flusher.Flush()
	}))
	defer upstream.Close()

	// Seed a mock channel into in-memory DB lookup via model.GetChannelById mock fallback?
	// We test with a lightweight sqlite DB or override — check if model.DB is nil; if nil, initialize in-memory sqlite.
	// Seed in-memory sqlite DB for channel, user, token, and log persistence.
	prevDB := model.DB
	prevLogDB := model.LOG_DB
	db, err := openInMemoryTestDBForWS(t)
	require.NoError(t, err)
	model.DB = db
	model.LOG_DB = db
	defer func() {
		model.DB = prevDB
		model.LOG_DB = prevLogDB
	}()

	baseURL := upstream.URL
	settingJSON := `{"responses_websocket_mode":"auto"}`
	ch := &model.Channel{
		Type:    appconstant.ChannelTypeOpenAI,
		Key:     "sk-upstream-test",
		Status:  common.ChannelStatusEnabled,
		Name:    "mock-http-only-relay",
		Models:  "gpt-5.4",
		Group:   "default",
		BaseURL: &baseURL,
		Setting: &settingJSON,
	}
	require.NoError(t, model.DB.Create(ch).Error)
	defer func() {
		wsmanager.ClearChannelCapability(ch.Id)
		_ = model.DB.Delete(ch).Error
	}()

	// Disable pre-consume billing by making CountToken false and marking model free via unset price?
	// Instead, seed a user with ample quota so real PreConsumeBilling / PostTextConsumeQuota succeed!
	prevCountToken := appconstant.CountToken
	appconstant.CountToken = false
	defer func() { appconstant.CountToken = prevCountToken }()

	seedTestUserAndToken(t)

	gw, cleanup := setupDirectWSTestServer(t, ch)
	defer cleanup()

	wsURL := "ws" + strings.TrimPrefix(gw.URL, "http") + "/v1/responses"
	client, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	require.NoError(t, err)
	defer client.Close()

	// Turn 1: Client sends image payload once over WebSocket.
	imgData := "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB"
	require.NoError(t, client.WriteMessage(websocket.TextMessage, []byte(`{
		"type": "response.create",
		"model": "gpt-5.4",
		"instructions": "Be concise",
		"input": [{
			"type": "message",
			"role": "user",
			"content": [
				{"type": "input_text", "text": "Check image"},
				{"type": "input_image", "image_url": "`+imgData+`"}
			]
		}]
	}`)))

	ev1 := readWSEventsUntilTerminal(t, client)
	require.GreaterOrEqual(t, len(ev1), 2, "got events: %v", ev1)
	require.Equal(t, "response.completed", gjson.Get(ev1[len(ev1)-1], "type").String())
	require.Equal(t, "resp_http_1", gjson.Get(ev1[len(ev1)-1], "response.id").String())
	require.Equal(t, int32(1), wsAttempts.Load())
	require.True(t, wsmanager.IsUpstreamHTTPOnly(ch.Id, baseURL), "channel should be cached as HTTP-only after 404 handshake")

	// Turn 2: Client sends TINY incremental frame (NO image resent over office uplink!).
	require.NoError(t, client.WriteMessage(websocket.TextMessage, []byte(`{
		"type": "response.create",
		"model": "gpt-5.4",
		"previous_response_id": "resp_http_1",
		"input": [{
			"type": "function_call_output",
			"call_id": "call_abc",
			"output": "README.md"
		}]
	}`)))

	ev2 := readWSEventsUntilTerminal(t, client)
	require.Equal(t, "response.completed", gjson.Get(ev2[len(ev2)-1], "type").String())
	require.Equal(t, "resp_http_2", gjson.Get(ev2[len(ev2)-1], "response.id").String())

	// Turn 3: Local generate:false prewarm frame must NOT hit upstream HTTP at all.
	require.NoError(t, client.WriteMessage(websocket.TextMessage, []byte(`{
		"type": "response.create",
		"model": "gpt-5.4",
		"generate": false,
		"instructions": "Warm context",
		"input": "Prewarmed file"
	}`)))
	ev3 := readWSEventsUntilTerminal(t, client)
	require.Equal(t, "response.completed", gjson.Get(ev3[len(ev3)-1], "type").String())
	require.True(t, strings.HasPrefix(gjson.Get(ev3[len(ev3)-1], "response.id").String(), "resp_ws_prewarm_"))

	// Verify upstream HTTP received exactly 2 calls (Turn 1 and Turn 2), and Turn 2
	// had the full reconstructed history (including Turn 1's image + function_call + Turn 2's tool output).
	mu.Lock()
	defer mu.Unlock()
	require.Len(t, httpBodies, 2)
	turn2Inputs := gjson.Get(httpBodies[1], "input").Array()
	require.Len(t, turn2Inputs, 3)
	require.Equal(t, imgData, turn2Inputs[0].Get("content.1.image_url").String())
	require.Equal(t, "function_call", turn2Inputs[1].Get("type").String())
	require.Equal(t, "function_call_output", turn2Inputs[2].Get("type").String())
	require.Equal(t, "Be concise", gjson.Get(httpBodies[1], "instructions").String())
	require.False(t, gjson.Get(httpBodies[1], "previous_response_id").Exists())
}

func TestResponsesWebSocket_PassthroughModeAndChannelClose(t *testing.T) {
	upgrader := websocket.Upgrader{CheckOrigin: func(r *http.Request) bool { return true }}
	var (
		mu              sync.Mutex
		upstreamConns   atomic.Int32
		receivedFrames  []string
		receivedHeaders http.Header
	)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		receivedHeaders = r.Header.Clone()
		mu.Unlock()
		conn, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer conn.Close()
		upstreamConns.Add(1)

		turn := 0
		for {
			_, msg, err := conn.ReadMessage()
			if err != nil {
				return
			}
			turn++
			mu.Lock()
			receivedFrames = append(receivedFrames, string(msg))
			mu.Unlock()

			respID := fmt.Sprintf("resp_ws_%d", turn)
			_ = conn.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.created","response":{"id":"`+respID+`","status":"in_progress"}}`))
			_ = conn.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.output_text.delta","delta":"ok"}`))
			_ = conn.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.completed","response":{"id":"`+respID+`","status":"completed","usage":{"input_tokens":50,"output_tokens":5,"total_tokens":55}}}`))
		}
	}))
	defer upstream.Close()

	// Seed in-memory sqlite DB for channel, user, token, and log persistence.
	prevDB := model.DB
	prevLogDB := model.LOG_DB
	db, err := openInMemoryTestDBForWS(t)
	require.NoError(t, err)
	model.DB = db
	model.LOG_DB = db
	defer func() {
		model.DB = prevDB
		model.LOG_DB = prevLogDB
	}()

	baseURL := upstream.URL
	settingJSON := `{"responses_websocket_mode":"auto"}`
	ch := &model.Channel{
		Type:    appconstant.ChannelTypeOpenAI,
		Key:     "sk-upstream-ws",
		Status:  common.ChannelStatusEnabled,
		Name:    "mock-ws-upstream",
		Models:  "gpt-5.4",
		Group:   "default",
		BaseURL: &baseURL,
		Setting: &settingJSON,
	}
	require.NoError(t, model.DB.Create(ch).Error)
	defer func() {
		wsmanager.ClearChannelCapability(ch.Id)
		_ = model.DB.Delete(ch).Error
	}()

	prevCountToken := appconstant.CountToken
	appconstant.CountToken = false
	defer func() { appconstant.CountToken = prevCountToken }()

	seedTestUserAndToken(t)
	model.InitChannelCache()

	gw, cleanup := setupDirectWSTestServer(t, ch)
	defer cleanup()

	wsURL := "ws" + strings.TrimPrefix(gw.URL, "http") + "/v1/responses"
	client, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	require.NoError(t, err)
	defer client.Close()

	// Turn 1
	require.NoError(t, client.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.create","model":"gpt-5.4","input":"hello"}`)))
	ev1 := readWSEventsUntilTerminal(t, client)
	require.Equal(t, "resp_ws_1", gjson.Get(ev1[len(ev1)-1], "response.id").String(), "got events: %v", ev1)

	// Turn 2 (incremental with previous_response_id passed straight through on same upstream WS conn)
	require.NoError(t, client.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.create","model":"gpt-5.4","previous_response_id":"resp_ws_1","input":"follow-up"}`)))
	ev2 := readWSEventsUntilTerminal(t, client)
	require.Equal(t, "resp_ws_2", gjson.Get(ev2[len(ev2)-1], "response.id").String(), "got ev2: %v", ev2)

	require.Equal(t, int32(1), upstreamConns.Load(), "both turns should reuse a single persistent upstream WebSocket")
	mu.Lock()
	require.Len(t, receivedFrames, 2)
	require.Equal(t, "resp_ws_1", gjson.Get(receivedFrames[1], "previous_response_id").String())
	require.Equal(t, "Bearer sk-upstream-ws", receivedHeaders.Get("Authorization"))
	require.NotEmpty(t, receivedHeaders.Get("OpenAI-Beta"))
	require.Empty(t, receivedHeaders.Get("Content-Type"))
	mu.Unlock()

	// Disabling channel via wsmanager must terminate the active session immediately.
	require.Equal(t, 1, wsmanager.ActiveCount(ch.Id))
	closed := wsmanager.CloseChannel(ch.Id, "channel disabled in test")
	require.Equal(t, 1, closed)

	require.NoError(t, client.SetReadDeadline(time.Now().Add(3*time.Second)))
	_, _, readErr := client.ReadMessage()
	require.Error(t, readErr)
}

func TestResponsesWebSocket_AutoFallbackAfterEarlyUpstreamClose1013(t *testing.T) {
	upgrader := websocket.Upgrader{CheckOrigin: func(r *http.Request) bool { return true }}
	var (
		mu             sync.Mutex
		wsAttempts     atomic.Int32
		httpCallNumber atomic.Int32
		httpBodies     []string
	)
	// Mock upstream that accepts the 101 WebSocket upgrade, reads the first
	// response.create frame, and immediately closes with 1013 "no available account",
	// while its HTTP POST /v1/responses endpoint works normally.
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet {
			wsAttempts.Add(1)
			conn, err := upgrader.Upgrade(w, r, nil)
			if err != nil {
				return
			}
			defer conn.Close()
			_, _, err = conn.ReadMessage()
			if err != nil {
				return
			}
			_ = conn.WriteControl(
				websocket.CloseMessage,
				websocket.FormatCloseMessage(websocket.CloseTryAgainLater, "no available account"),
				time.Now().Add(time.Second),
			)
			return
		}

		raw, err := io.ReadAll(r.Body)
		require.NoError(t, err)
		mu.Lock()
		httpBodies = append(httpBodies, string(raw))
		mu.Unlock()

		turn := httpCallNumber.Add(1)
		w.Header().Set("Content-Type", "text/event-stream")
		flusher, _ := w.(http.Flusher)

		respID := fmt.Sprintf("resp_bridge_recover_%d", turn)
		fmt.Fprintf(w, "event: response.created\ndata: {\"type\":\"response.created\",\"response\":{\"id\":\"%s\",\"status\":\"in_progress\"}}\n\n", respID)
		flusher.Flush()
		fmt.Fprintf(w, "event: response.output_text.delta\ndata: {\"type\":\"response.output_text.delta\",\"delta\":\"recovered-%d\"}\n\n", turn)
		flusher.Flush()
		fmt.Fprintf(w, "event: response.completed\ndata: {\"type\":\"response.completed\",\"response\":{\"id\":\"%s\",\"status\":\"completed\",\"output\":[{\"id\":\"msg_%d\",\"type\":\"message\",\"role\":\"assistant\",\"content\":[{\"type\":\"output_text\",\"text\":\"recovered-%d\"}]}],\"usage\":{\"input_tokens\":120,\"output_tokens\":15,\"total_tokens\":135}}}\n\n", respID, turn, turn)
		flusher.Flush()
	}))
	defer upstream.Close()

	prevDB := model.DB
	prevLogDB := model.LOG_DB
	db, err := openInMemoryTestDBForWS(t)
	require.NoError(t, err)
	model.DB = db
	model.LOG_DB = db
	defer func() {
		model.DB = prevDB
		model.LOG_DB = prevLogDB
	}()

	baseURL := upstream.URL
	settingJSON := `{"responses_websocket_mode":"auto"}`
	ch := &model.Channel{
		Type:    appconstant.ChannelTypeOpenAI,
		Key:     "sk-upstream-1013",
		Status:  common.ChannelStatusEnabled,
		Name:    "mock-1013-relay",
		Models:  "gpt-5.4",
		Group:   "default",
		BaseURL: &baseURL,
		Setting: &settingJSON,
	}
	require.NoError(t, model.DB.Create(ch).Error)
	defer func() {
		wsmanager.ClearChannelCapability(ch.Id)
		_ = model.DB.Delete(ch).Error
	}()

	prevCountToken := appconstant.CountToken
	appconstant.CountToken = false
	defer func() { appconstant.CountToken = prevCountToken }()

	seedTestUserAndToken(t)
	model.InitChannelCache()

	gw, cleanup := setupDirectWSTestServer(t, ch)
	defer cleanup()

	wsURL := "ws" + strings.TrimPrefix(gw.URL, "http") + "/v1/responses"
	client, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	require.NoError(t, err)
	defer client.Close()

	// Turn 1: hits WS 101 -> close 1013 -> transparently falls back to http_bridge.
	require.NoError(t, client.WriteMessage(websocket.TextMessage, []byte(`{
		"type": "response.create",
		"model": "gpt-5.4",
		"instructions": "Be helpful",
		"input": "hello after 1013"
	}`)))
	ev1 := readWSEventsUntilTerminal(t, client)
	require.Equal(t, "response.completed", gjson.Get(ev1[len(ev1)-1], "type").String(), "got events: %v", ev1)
	require.Equal(t, "resp_bridge_recover_1", gjson.Get(ev1[len(ev1)-1], "response.id").String())
	require.Equal(t, int32(1), wsAttempts.Load())
	require.True(t, wsmanager.IsUpstreamHTTPOnly(ch.Id, baseURL), "channel should be cached as HTTP-only after early 1013 close")
	require.Equal(t, 0, wsmanager.ActiveCount(ch.Id), "detached passthrough registration must be cleaned up")

	// Turn 2: incremental request on the same client WS uses http_bridge directly.
	require.NoError(t, client.WriteMessage(websocket.TextMessage, []byte(`{
		"type": "response.create",
		"model": "gpt-5.4",
		"previous_response_id": "resp_bridge_recover_1",
		"input": "second turn"
	}`)))
	ev2 := readWSEventsUntilTerminal(t, client)
	require.Equal(t, "response.completed", gjson.Get(ev2[len(ev2)-1], "type").String(), "got events: %v", ev2)
	require.Equal(t, "resp_bridge_recover_2", gjson.Get(ev2[len(ev2)-1], "response.id").String())
	require.Equal(t, int32(1), wsAttempts.Load(), "subsequent turn must not retry upstream WS")
	require.Equal(t, int32(2), httpCallNumber.Load())

	// Ensure no bogus $0 / 0-token consume logs were recorded.
	var logs []model.Log
	require.NoError(t, model.DB.Where("type = ?", model.LogTypeConsume).Order("id ASC").Find(&logs).Error)
	require.Len(t, logs, 2)
	for _, entry := range logs {
		require.Equal(t, 120, entry.PromptTokens)
		require.Equal(t, 15, entry.CompletionTokens)
		require.True(t, gjson.Get(entry.Other, "ws").Bool())
		require.Equal(t, dto.ResponsesWebSocketModeHTTPBridge, gjson.Get(entry.Other, "admin_info.responses_ws_mode").String())
	}
}

func TestResponsesWebSocket_AutoFallbackAfterEarlyErrorFrame503(t *testing.T) {
	upgrader := websocket.Upgrader{CheckOrigin: func(r *http.Request) bool { return true }}
	var (
		wsAttempts     atomic.Int32
		httpCallNumber atomic.Int32
	)
	// Mock upstream that accepts 101 and sends a JSON error frame with status 503
	// while keeping the socket open until detached.
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet {
			wsAttempts.Add(1)
			conn, err := upgrader.Upgrade(w, r, nil)
			if err != nil {
				return
			}
			defer conn.Close()
			_, _, err = conn.ReadMessage()
			if err != nil {
				return
			}
			_ = conn.WriteMessage(websocket.TextMessage, []byte(`{"type":"error","status":503,"error":{"type":"server_error","code":"no_available_account","message":"no available account"}}`))
			// Keep reading until gateway detaches this connection.
			for {
				if _, _, err := conn.ReadMessage(); err != nil {
					return
				}
			}
		}

		turn := httpCallNumber.Add(1)
		w.Header().Set("Content-Type", "text/event-stream")
		flusher, _ := w.(http.Flusher)
		respID := fmt.Sprintf("resp_err503_recover_%d", turn)
		fmt.Fprintf(w, "event: response.created\ndata: {\"type\":\"response.created\",\"response\":{\"id\":\"%s\",\"status\":\"in_progress\"}}\n\n", respID)
		flusher.Flush()
		fmt.Fprintf(w, "event: response.completed\ndata: {\"type\":\"response.completed\",\"response\":{\"id\":\"%s\",\"status\":\"completed\",\"output\":[],\"usage\":{\"input_tokens\":40,\"output_tokens\":8,\"total_tokens\":48}}}\n\n", respID)
		flusher.Flush()
	}))
	defer upstream.Close()

	prevDB := model.DB
	prevLogDB := model.LOG_DB
	db, err := openInMemoryTestDBForWS(t)
	require.NoError(t, err)
	model.DB = db
	model.LOG_DB = db
	defer func() {
		model.DB = prevDB
		model.LOG_DB = prevLogDB
	}()

	baseURL := upstream.URL
	settingJSON := `{"responses_websocket_mode":"auto"}`
	ch := &model.Channel{
		Type:    appconstant.ChannelTypeOpenAI,
		Key:     "sk-upstream-err503",
		Status:  common.ChannelStatusEnabled,
		Name:    "mock-err503-relay",
		Models:  "gpt-5.4",
		Group:   "default",
		BaseURL: &baseURL,
		Setting: &settingJSON,
	}
	require.NoError(t, model.DB.Create(ch).Error)
	defer func() {
		wsmanager.ClearChannelCapability(ch.Id)
		_ = model.DB.Delete(ch).Error
	}()

	prevCountToken := appconstant.CountToken
	appconstant.CountToken = false
	defer func() { appconstant.CountToken = prevCountToken }()

	seedTestUserAndToken(t)
	model.InitChannelCache()

	gw, cleanup := setupDirectWSTestServer(t, ch)
	defer cleanup()

	wsURL := "ws" + strings.TrimPrefix(gw.URL, "http") + "/v1/responses"
	client, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	require.NoError(t, err)
	defer client.Close()

	require.NoError(t, client.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.create","model":"gpt-5.4","input":"hi"}`)))
	ev1 := readWSEventsUntilTerminal(t, client)
	require.Equal(t, "response.completed", gjson.Get(ev1[len(ev1)-1], "type").String(), "got events: %v", ev1)
	require.Equal(t, "resp_err503_recover_1", gjson.Get(ev1[len(ev1)-1], "response.id").String())
	require.True(t, wsmanager.IsUpstreamHTTPOnly(ch.Id, baseURL))
	require.Equal(t, 0, wsmanager.ActiveCount(ch.Id))
	require.Equal(t, int32(1), wsAttempts.Load())
	require.Equal(t, int32(1), httpCallNumber.Load())

	// Turn 2 confirms client connection was not killed by old reader goroutine exit.
	require.NoError(t, client.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.create","model":"gpt-5.4","previous_response_id":"resp_err503_recover_1","input":"next"}`)))
	ev2 := readWSEventsUntilTerminal(t, client)
	require.Equal(t, "response.completed", gjson.Get(ev2[len(ev2)-1], "type").String(), "got events: %v", ev2)
	require.Equal(t, "resp_err503_recover_2", gjson.Get(ev2[len(ev2)-1], "response.id").String())
}

func TestResponsesWebSocket_ForcedPassthroughEarlyCloseReturnsErrorWithoutZeroLog(t *testing.T) {
	upgrader := websocket.Upgrader{CheckOrigin: func(r *http.Request) bool { return true }}
	var (
		wsAttempts   atomic.Int32
		httpAttempts atomic.Int32
	)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet {
			wsAttempts.Add(1)
			conn, err := upgrader.Upgrade(w, r, nil)
			if err != nil {
				return
			}
			defer conn.Close()
			_, _, err = conn.ReadMessage()
			if err != nil {
				return
			}
			_ = conn.WriteControl(
				websocket.CloseMessage,
				websocket.FormatCloseMessage(websocket.CloseTryAgainLater, "no available account"),
				time.Now().Add(time.Second),
			)
			return
		}
		httpAttempts.Add(1)
		http.Error(w, "should not be called", http.StatusInternalServerError)
	}))
	defer upstream.Close()

	prevDB := model.DB
	prevLogDB := model.LOG_DB
	db, err := openInMemoryTestDBForWS(t)
	require.NoError(t, err)
	model.DB = db
	model.LOG_DB = db
	defer func() {
		model.DB = prevDB
		model.LOG_DB = prevLogDB
	}()

	baseURL := upstream.URL
	settingJSON := `{"responses_websocket_mode":"passthrough"}`
	ch := &model.Channel{
		Type:    appconstant.ChannelTypeOpenAI,
		Key:     "sk-upstream-pt-only",
		Status:  common.ChannelStatusEnabled,
		Name:    "mock-pt-only",
		Models:  "gpt-5.4",
		Group:   "default",
		BaseURL: &baseURL,
		Setting: &settingJSON,
	}
	require.NoError(t, model.DB.Create(ch).Error)
	defer func() {
		wsmanager.ClearChannelCapability(ch.Id)
		_ = model.DB.Delete(ch).Error
	}()

	prevCountToken := appconstant.CountToken
	appconstant.CountToken = false
	defer func() { appconstant.CountToken = prevCountToken }()

	seedTestUserAndToken(t)
	model.InitChannelCache()

	gw, cleanup := setupDirectWSTestServer(t, ch)
	defer cleanup()

	wsURL := "ws" + strings.TrimPrefix(gw.URL, "http") + "/v1/responses"
	client, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	require.NoError(t, err)
	defer client.Close()

	require.NoError(t, client.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.create","model":"gpt-5.4","input":"hello"}`)))
	ev := readWSEventsUntilTerminal(t, client)
	require.Len(t, ev, 1)
	require.Equal(t, "error", gjson.Get(ev[0], "type").String())
	require.Equal(t, int64(http.StatusServiceUnavailable), gjson.Get(ev[0], "status").Int())
	require.Equal(t, int32(1), wsAttempts.Load())
	require.Equal(t, int32(0), httpAttempts.Load(), "forced passthrough must not fall back to HTTP")
	require.False(t, wsmanager.IsUpstreamHTTPOnly(ch.Id, baseURL), "forced passthrough must not cache HTTP-only")

	var consumeCount int64
	require.NoError(t, model.DB.Model(&model.Log{}).Where("type = ?", model.LogTypeConsume).Count(&consumeCount).Error)
	require.Equal(t, int64(0), consumeCount, "early upstream close must not record a bogus $0 consumption log")
}

func TestResponsesWebSocket_PassthroughHotFallbackOnChannelDisabledInPool(t *testing.T) {
	upgrader := websocket.Upgrader{CheckOrigin: func(r *http.Request) bool { return true }}
	var (
		mu            sync.Mutex
		chAWSFrames   []string
		chBHTTPBodies []string
		chBHTTPCount  atomic.Int32
	)

	// Channel A: native WS passthrough upstream.
	upstreamA := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer conn.Close()
		for {
			_, msg, err := conn.ReadMessage()
			if err != nil {
				return
			}
			mu.Lock()
			chAWSFrames = append(chAWSFrames, string(msg))
			mu.Unlock()
			_ = conn.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.created","response":{"id":"resp_a_1","model":"snapshot-a","status":"in_progress"}}`))
			_ = conn.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.output_item.done","item":{"id":"fc_a1","type":"function_call","call_id":"call_img_1","name":"inspect","arguments":"{}"}}`))
			_ = conn.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.completed","response":{"id":"resp_a_1","status":"completed","output":[{"id":"fc_a1","type":"function_call","call_id":"call_img_1","name":"inspect","arguments":"{}"}],"usage":{"input_tokens":80,"output_tokens":12,"total_tokens":92}}}`))
		}
	}))
	defer upstreamA.Close()

	// Channel B: healthy backup pool channel receiving stateless bridged HTTP turns.
	upstreamB := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, err := io.ReadAll(r.Body)
		require.NoError(t, err)
		mu.Lock()
		chBHTTPBodies = append(chBHTTPBodies, string(raw))
		mu.Unlock()

		n := chBHTTPCount.Add(1)
		w.Header().Set("Content-Type", "text/event-stream")
		flusher, _ := w.(http.Flusher)
		respID := fmt.Sprintf("resp_b_%d", n)
		fmt.Fprintf(w, "event: response.created\ndata: {\"type\":\"response.created\",\"response\":{\"id\":\"%s\",\"model\":\"snapshot-b-%d\",\"status\":\"in_progress\"}}\n\n", respID, n)
		flusher.Flush()
		fmt.Fprintf(w, "event: response.output_text.delta\ndata: {\"type\":\"response.output_text.delta\",\"delta\":\"from-B-%d\"}\n\n", n)
		flusher.Flush()
		fmt.Fprintf(w, "event: response.completed\ndata: {\"type\":\"response.completed\",\"response\":{\"id\":\"%s\",\"status\":\"completed\",\"output\":[{\"id\":\"msg_b_%d\",\"type\":\"message\",\"role\":\"assistant\",\"content\":[{\"type\":\"output_text\",\"text\":\"from-B-%d\"}]}],\"usage\":{\"input_tokens\":140,\"output_tokens\":16,\"total_tokens\":156}}}\n\n", respID, n, n)
		flusher.Flush()
	}))
	defer upstreamB.Close()

	prevDB, prevLogDB := model.DB, model.LOG_DB
	db, err := openInMemoryTestDBForWS(t)
	require.NoError(t, err)
	model.DB, model.LOG_DB = db, db
	defer func() { model.DB, model.LOG_DB = prevDB, prevLogDB }()

	prevCountToken := appconstant.CountToken
	appconstant.CountToken = false
	defer func() { appconstant.CountToken = prevCountToken }()

	prioA, prioB := int64(100), int64(1)
	urlA, urlB := upstreamA.URL, upstreamB.URL
	autoSetting := `{"responses_websocket_mode":"auto"}`
	chA := &model.Channel{
		Type: appconstant.ChannelTypeOpenAI, Key: "sk-a", Status: common.ChannelStatusEnabled,
		Name: "pool-ch-a", Models: "gpt-5.4", Group: "default", BaseURL: &urlA, Setting: &autoSetting, Priority: &prioA,
	}
	chB := &model.Channel{
		Type: appconstant.ChannelTypeOpenAI, Key: "sk-b", Status: common.ChannelStatusEnabled,
		Name: "pool-ch-b", Models: "gpt-5.4", Group: "default", BaseURL: &urlB, Setting: &autoSetting, Priority: &prioB,
	}
	require.NoError(t, model.DB.Create(chA).Error)
	require.NoError(t, model.DB.Create(chB).Error)
	defer func() {
		wsmanager.ClearChannelCapability(chA.Id)
		wsmanager.ClearChannelCapability(chB.Id)
	}()

	seedTestUserAndToken(t)
	model.InitChannelCache()

	gw, cleanup := setupPoolWSTestServer(t)
	defer cleanup()

	wsURL := "ws" + strings.TrimPrefix(gw.URL, "http") + "/v1/responses"
	client, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	require.NoError(t, err)
	defer client.Close()

	// Turn 1: goes through channel A in passthrough mode, uploading an image once.
	imgData := "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB"
	require.NoError(t, client.WriteMessage(websocket.TextMessage, []byte(`{
		"type": "response.create",
		"model": "gpt-5.4",
		"instructions": "Be thorough",
		"input": [{
			"type": "message",
			"role": "user",
			"content": [
				{"type": "input_text", "text": "Inspect"},
				{"type": "input_image", "image_url": "`+imgData+`"}
			]
		}]
	}`)))
	ev1 := readWSEventsUntilTerminal(t, client)
	require.Equal(t, "resp_a_1", gjson.Get(ev1[len(ev1)-1], "response.id").String())
	require.Equal(t, 1, wsmanager.ActiveCount(chA.Id))

	// Disable channel A while idle and trigger wsmanager.CloseChannel:
	// upstream socket to A must close immediately, while the client WS stays alive!
	require.NoError(t, model.DB.Model(&model.Channel{}).Where("id = ?", chA.Id).Update("status", common.ChannelStatusManuallyDisabled).Error)
	require.NoError(t, model.DB.Model(&model.Ability{}).Where("channel_id = ?", chA.Id).Update("enabled", false).Error)
	model.InitChannelCache()
	closed := wsmanager.CloseChannel(chA.Id, "channel disabled")
	require.Equal(t, 1, closed)
	require.Equal(t, 0, wsmanager.ActiveCount(chA.Id))

	// Turn 2: client sends tiny incremental frame on the SAME WebSocket connection.
	require.NoError(t, client.WriteMessage(websocket.TextMessage, []byte(`{
		"type": "response.create",
		"model": "gpt-5.4",
		"previous_response_id": "resp_a_1",
		"input": [{"type": "function_call_output", "call_id": "call_img_1", "output": "ok"}]
	}`)))
	ev2 := readWSEventsUntilTerminal(t, client)
	require.Equal(t, "response.completed", gjson.Get(ev2[len(ev2)-1], "type").String(), "got ev2: %v", ev2)
	require.Equal(t, "resp_b_1", gjson.Get(ev2[len(ev2)-1], "response.id").String())

	// Turn 3: subsequent incremental turn continues smoothly over http_bridge on channel B.
	require.NoError(t, client.WriteMessage(websocket.TextMessage, []byte(`{
		"type": "response.create",
		"model": "gpt-5.4",
		"previous_response_id": "resp_b_1",
		"input": "summary please"
	}`)))
	ev3 := readWSEventsUntilTerminal(t, client)
	require.Equal(t, "resp_b_2", gjson.Get(ev3[len(ev3)-1], "response.id").String())

	// Verify channel B received full reconstructed shadow history including turn 1's image!
	mu.Lock()
	require.Len(t, chAWSFrames, 1)
	require.Len(t, chBHTTPBodies, 2)
	turn2Inputs := gjson.Get(chBHTTPBodies[0], "input").Array()
	require.Len(t, turn2Inputs, 3)
	require.Equal(t, imgData, turn2Inputs[0].Get("content.1.image_url").String())
	require.Equal(t, "function_call", turn2Inputs[1].Get("type").String())
	require.Equal(t, "function_call_output", turn2Inputs[2].Get("type").String())
	require.Equal(t, "Be thorough", gjson.Get(chBHTTPBodies[0], "instructions").String())
	require.False(t, gjson.Get(chBHTTPBodies[0], "previous_response_id").Exists())
	mu.Unlock()

	// Verify 3 clean consume logs: turn 1 passthrough on chA, turns 2-3 http_bridge on chB.
	var logs []model.Log
	require.NoError(t, model.DB.Where("type = ?", model.LogTypeConsume).Order("id ASC").Find(&logs).Error)
	require.Len(t, logs, 3)
	require.Equal(t, chA.Id, logs[0].ChannelId)
	require.Equal(t, dto.ResponsesWebSocketModePassthrough, gjson.Get(logs[0].Other, "admin_info.responses_ws_mode").String())
	require.Equal(t, chB.Id, logs[1].ChannelId)
	require.Equal(t, dto.ResponsesWebSocketModeHTTPBridge, gjson.Get(logs[1].Other, "admin_info.responses_ws_mode").String())
	require.Equal(t, chB.Id, logs[2].ChannelId)
	require.Equal(t, dto.ResponsesWebSocketModeHTTPBridge, gjson.Get(logs[2].Other, "admin_info.responses_ws_mode").String())
	for i, expected := range []string{"snapshot-a", "snapshot-b-1", "snapshot-b-2"} {
		assert.Equal(t, "gpt-5.4", logs[i].ModelName)
		assert.Equal(t, expected, gjson.Get(logs[i].Other, "admin_info.response_model_name").String())
	}
	self, _, err := model.GetUserLogs(1, model.LogTypeConsume, 0, 0, "", "", 0, 10, "", "", "")
	require.NoError(t, err)
	byToken, err := model.GetLogByTokenId(1)
	require.NoError(t, err)
	for _, view := range [][]*model.Log{self, byToken} {
		require.Len(t, view, 3)
		for _, entry := range view {
			assert.NotContains(t, entry.Other, "snapshot-")
		}
	}
}

func TestResponsesWebSocket_PassthroughHotFallbackOnUpstreamAccountSwitch(t *testing.T) {
	upgrader := websocket.Upgrader{CheckOrigin: func(r *http.Request) bool { return true }}
	var (
		mu         sync.Mutex
		wsTurns    atomic.Int32
		httpBodies []string
		httpTurns  atomic.Int32
	)
	// Mock third-party upstream whose WS pool rotates accounts on turn 2 and returns
	// previous_response_not_found, while its stateless HTTP endpoint works cleanly.
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet {
			conn, err := upgrader.Upgrade(w, r, nil)
			if err != nil {
				return
			}
			defer conn.Close()
			for {
				_, _, err := conn.ReadMessage()
				if err != nil {
					return
				}
				n := wsTurns.Add(1)
				if n == 1 {
					_ = conn.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.created","response":{"id":"resp_acc_1","status":"in_progress"}}`))
					_ = conn.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.completed","response":{"id":"resp_acc_1","status":"completed","output":[{"id":"msg_1","type":"message","role":"assistant","content":[{"type":"output_text","text":"seen"}]}],"usage":{"input_tokens":60,"output_tokens":5,"total_tokens":65}}}`))
					continue
				}
				// Turn 2: upstream rotated to another account that does not know resp_acc_1.
				_ = conn.WriteMessage(websocket.TextMessage, []byte(`{"type":"error","status":400,"error":{"type":"invalid_request_error","code":"previous_response_not_found","message":"Previous response with id 'resp_acc_1' not found."}}`))
			}
		}
		raw, err := io.ReadAll(r.Body)
		require.NoError(t, err)
		mu.Lock()
		httpBodies = append(httpBodies, string(raw))
		mu.Unlock()
		n := httpTurns.Add(1)
		w.Header().Set("Content-Type", "text/event-stream")
		flusher, _ := w.(http.Flusher)
		respID := fmt.Sprintf("resp_http_rotated_%d", n)
		fmt.Fprintf(w, "event: response.created\ndata: {\"type\":\"response.created\",\"response\":{\"id\":\"%s\",\"status\":\"in_progress\"}}\n\n", respID)
		flusher.Flush()
		fmt.Fprintf(w, "event: response.completed\ndata: {\"type\":\"response.completed\",\"response\":{\"id\":\"%s\",\"status\":\"completed\",\"output\":[{\"id\":\"msg_2\",\"type\":\"message\",\"role\":\"assistant\",\"content\":[{\"type\":\"output_text\",\"text\":\"recovered\"}]}],\"usage\":{\"input_tokens\":100,\"output_tokens\":10,\"total_tokens\":110}}}\n\n", respID)
		flusher.Flush()
	}))
	defer upstream.Close()

	prevDB, prevLogDB := model.DB, model.LOG_DB
	db, err := openInMemoryTestDBForWS(t)
	require.NoError(t, err)
	model.DB, model.LOG_DB = db, db
	defer func() { model.DB, model.LOG_DB = prevDB, prevLogDB }()

	prevCountToken := appconstant.CountToken
	appconstant.CountToken = false
	defer func() { appconstant.CountToken = prevCountToken }()

	baseURL := upstream.URL
	autoSetting := `{"responses_websocket_mode":"auto"}`
	ch := &model.Channel{
		Type: appconstant.ChannelTypeOpenAI, Key: "sk-rotate", Status: common.ChannelStatusEnabled,
		Name: "mock-rotate-relay", Models: "gpt-5.4", Group: "default", BaseURL: &baseURL, Setting: &autoSetting,
	}
	require.NoError(t, model.DB.Create(ch).Error)
	defer wsmanager.ClearChannelCapability(ch.Id)

	seedTestUserAndToken(t)
	model.InitChannelCache()

	gw, cleanup := setupPoolWSTestServer(t)
	defer cleanup()

	wsURL := "ws" + strings.TrimPrefix(gw.URL, "http") + "/v1/responses"
	client, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	require.NoError(t, err)
	defer client.Close()

	imgData := "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB"
	require.NoError(t, client.WriteMessage(websocket.TextMessage, []byte(`{
		"type": "response.create",
		"model": "gpt-5.4",
		"input": [{"type":"message","role":"user","content":[{"type":"input_image","image_url":"`+imgData+`"}]}]
	}`)))
	ev1 := readWSEventsUntilTerminal(t, client)
	require.Equal(t, "resp_acc_1", gjson.Get(ev1[len(ev1)-1], "response.id").String())

	// Turn 2 hits previous_response_not_found on WS -> seamlessly hot-falls back to stateless HTTP!
	require.NoError(t, client.WriteMessage(websocket.TextMessage, []byte(`{
		"type": "response.create",
		"model": "gpt-5.4",
		"previous_response_id": "resp_acc_1",
		"input": "what color is it?"
	}`)))
	ev2 := readWSEventsUntilTerminal(t, client)
	require.Equal(t, "response.completed", gjson.Get(ev2[len(ev2)-1], "type").String(), "got ev2: %v", ev2)
	require.Equal(t, "resp_http_rotated_1", gjson.Get(ev2[len(ev2)-1], "response.id").String())

	// Account rotation must NOT falsely cache the channel as HTTP-only.
	require.False(t, wsmanager.IsUpstreamHTTPOnly(ch.Id, baseURL))
	require.Equal(t, int32(2), wsTurns.Load())
	require.Equal(t, int32(1), httpTurns.Load())

	mu.Lock()
	require.Len(t, httpBodies, 1)
	require.False(t, gjson.Get(httpBodies[0], "previous_response_id").Exists())
	inputs := gjson.Get(httpBodies[0], "input").Array()
	require.Len(t, inputs, 3)
	require.Equal(t, imgData, inputs[0].Get("content.0.image_url").String())
	mu.Unlock()
}

func TestResponsesWebSocket_PassthroughHotFallbackOnIdleUpstreamDisconnect(t *testing.T) {
	upgrader := websocket.Upgrader{CheckOrigin: func(r *http.Request) bool { return true }}
	dropUpstreamA := make(chan struct{})
	var chBHTTPCount atomic.Int32

	upstreamA := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer conn.Close()
		_, _, err = conn.ReadMessage()
		if err != nil {
			return
		}
		_ = conn.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.created","response":{"id":"resp_idle_1","status":"in_progress"}}`))
		_ = conn.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.completed","response":{"id":"resp_idle_1","status":"completed","output":[{"id":"m1","type":"message","role":"assistant","content":[{"type":"output_text","text":"hi"}]}],"usage":{"input_tokens":30,"output_tokens":4,"total_tokens":34}}}`))
		<-dropUpstreamA
		// Abruptly close upstream socket while idle.
	}))
	defer upstreamA.Close()

	upstreamB := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		chBHTTPCount.Add(1)
		w.Header().Set("Content-Type", "text/event-stream")
		flusher, _ := w.(http.Flusher)
		fmt.Fprint(w, "event: response.created\ndata: {\"type\":\"response.created\",\"response\":{\"id\":\"resp_idle_b_2\",\"status\":\"in_progress\"}}\n\n")
		flusher.Flush()
		fmt.Fprint(w, "event: response.completed\ndata: {\"type\":\"response.completed\",\"response\":{\"id\":\"resp_idle_b_2\",\"status\":\"completed\",\"output\":[],\"usage\":{\"input_tokens\":50,\"output_tokens\":6,\"total_tokens\":56}}}\n\n")
		flusher.Flush()
	}))
	defer upstreamB.Close()

	prevDB, prevLogDB := model.DB, model.LOG_DB
	db, err := openInMemoryTestDBForWS(t)
	require.NoError(t, err)
	model.DB, model.LOG_DB = db, db
	defer func() { model.DB, model.LOG_DB = prevDB, prevLogDB }()

	prevCountToken := appconstant.CountToken
	appconstant.CountToken = false
	defer func() { appconstant.CountToken = prevCountToken }()

	prioA, prioB := int64(100), int64(1)
	urlA, urlB := upstreamA.URL, upstreamB.URL
	autoSetting := `{"responses_websocket_mode":"auto"}`
	chA := &model.Channel{
		Type: appconstant.ChannelTypeOpenAI, Key: "sk-idle-a", Status: common.ChannelStatusEnabled,
		Name: "idle-ch-a", Models: "gpt-5.4", Group: "default", BaseURL: &urlA, Setting: &autoSetting, Priority: &prioA,
	}
	chB := &model.Channel{
		Type: appconstant.ChannelTypeOpenAI, Key: "sk-idle-b", Status: common.ChannelStatusEnabled,
		Name: "idle-ch-b", Models: "gpt-5.4", Group: "default", BaseURL: &urlB, Setting: &autoSetting, Priority: &prioB,
	}
	require.NoError(t, model.DB.Create(chA).Error)
	require.NoError(t, model.DB.Create(chB).Error)
	defer func() {
		wsmanager.ClearChannelCapability(chA.Id)
		wsmanager.ClearChannelCapability(chB.Id)
	}()

	seedTestUserAndToken(t)
	model.InitChannelCache()

	gw, cleanup := setupPoolWSTestServer(t)
	defer cleanup()

	wsURL := "ws" + strings.TrimPrefix(gw.URL, "http") + "/v1/responses"
	client, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	require.NoError(t, err)
	defer client.Close()

	require.NoError(t, client.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.create","model":"gpt-5.4","input":"turn 1"}`)))
	ev1 := readWSEventsUntilTerminal(t, client)
	require.Equal(t, "resp_idle_1", gjson.Get(ev1[len(ev1)-1], "response.id").String())

	// Simulate upstream A dropping the idle WS connection.
	close(dropUpstreamA)
	require.Eventually(t, func() bool {
		return wsmanager.ActiveCount(chA.Id) == 0
	}, 3*time.Second, 10*time.Millisecond, "idle upstream disconnect should detach channel A")

	// Turn 2 on the same client WS succeeds transparently via channel B http_bridge.
	require.NoError(t, client.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.create","model":"gpt-5.4","previous_response_id":"resp_idle_1","input":"turn 2"}`)))
	ev2 := readWSEventsUntilTerminal(t, client)
	require.Equal(t, "resp_idle_b_2", gjson.Get(ev2[len(ev2)-1], "response.id").String())
	require.Equal(t, int32(1), chBHTTPCount.Load())
}

func TestResponsesWebSocket_PassthroughHotFallbackOnMidTurn429Failover(t *testing.T) {
	upgrader := websocket.Upgrader{CheckOrigin: func(r *http.Request) bool { return true }}
	var (
		chATurns     atomic.Int32
		chBHTTPCount atomic.Int32
	)

	upstreamA := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer conn.Close()
		for {
			_, _, err := conn.ReadMessage()
			if err != nil {
				return
			}
			if chATurns.Add(1) == 1 {
				_ = conn.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.created","response":{"id":"resp_429_1","status":"in_progress"}}`))
				_ = conn.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.completed","response":{"id":"resp_429_1","status":"completed","output":[],"usage":{"input_tokens":20,"output_tokens":5,"total_tokens":25}}}`))
				continue
			}
			_ = conn.WriteMessage(websocket.TextMessage, []byte(`{"type":"error","status":429,"error":{"type":"rate_limit_exceeded","message":"rate limit hit"}}`))
		}
	}))
	defer upstreamA.Close()

	upstreamB := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		chBHTTPCount.Add(1)
		w.Header().Set("Content-Type", "text/event-stream")
		flusher, _ := w.(http.Flusher)
		fmt.Fprint(w, "event: response.created\ndata: {\"type\":\"response.created\",\"response\":{\"id\":\"resp_429_b_2\",\"status\":\"in_progress\"}}\n\n")
		flusher.Flush()
		fmt.Fprint(w, "event: response.completed\ndata: {\"type\":\"response.completed\",\"response\":{\"id\":\"resp_429_b_2\",\"status\":\"completed\",\"output\":[],\"usage\":{\"input_tokens\":45,\"output_tokens\":9,\"total_tokens\":54}}}\n\n")
		flusher.Flush()
	}))
	defer upstreamB.Close()

	prevDB, prevLogDB := model.DB, model.LOG_DB
	db, err := openInMemoryTestDBForWS(t)
	require.NoError(t, err)
	model.DB, model.LOG_DB = db, db
	defer func() { model.DB, model.LOG_DB = prevDB, prevLogDB }()

	prevCountToken := appconstant.CountToken
	appconstant.CountToken = false
	defer func() { appconstant.CountToken = prevCountToken }()

	prioA, prioB := int64(100), int64(1)
	urlA, urlB := upstreamA.URL, upstreamB.URL
	autoSetting := `{"responses_websocket_mode":"auto"}`
	chA := &model.Channel{
		Type: appconstant.ChannelTypeOpenAI, Key: "sk-429-a", Status: common.ChannelStatusEnabled,
		Name: "ch-429-a", Models: "gpt-5.4", Group: "default", BaseURL: &urlA, Setting: &autoSetting, Priority: &prioA,
	}
	chB := &model.Channel{
		Type: appconstant.ChannelTypeOpenAI, Key: "sk-429-b", Status: common.ChannelStatusEnabled,
		Name: "ch-429-b", Models: "gpt-5.4", Group: "default", BaseURL: &urlB, Setting: &autoSetting, Priority: &prioB,
	}
	require.NoError(t, model.DB.Create(chA).Error)
	require.NoError(t, model.DB.Create(chB).Error)
	defer func() {
		wsmanager.ClearChannelCapability(chA.Id)
		wsmanager.ClearChannelCapability(chB.Id)
	}()

	seedTestUserAndToken(t)
	model.InitChannelCache()

	gw, cleanup := setupPoolWSTestServer(t)
	defer cleanup()

	wsURL := "ws" + strings.TrimPrefix(gw.URL, "http") + "/v1/responses"
	client, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	require.NoError(t, err)
	defer client.Close()

	require.NoError(t, client.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.create","model":"gpt-5.4","input":"hello"}`)))
	ev1 := readWSEventsUntilTerminal(t, client)
	require.Equal(t, "resp_429_1", gjson.Get(ev1[len(ev1)-1], "response.id").String())

	// Turn 2 gets 429 from channel A -> hot-falls back and fails over to channel B!
	require.NoError(t, client.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.create","model":"gpt-5.4","previous_response_id":"resp_429_1","input":"next"}`)))
	ev2 := readWSEventsUntilTerminal(t, client)
	require.Equal(t, "resp_429_b_2", gjson.Get(ev2[len(ev2)-1], "response.id").String())
	require.Equal(t, int32(1), chBHTTPCount.Load())
}

func TestResponsesWebSocket_PassthroughClient400DoesNotHotFallback(t *testing.T) {
	upgrader := websocket.Upgrader{CheckOrigin: func(r *http.Request) bool { return true }}
	var (
		wsTurns   atomic.Int32
		httpCalls atomic.Int32
	)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			httpCalls.Add(1)
			http.Error(w, "should not fallback on client 400", http.StatusInternalServerError)
			return
		}
		conn, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer conn.Close()
		for {
			_, _, err := conn.ReadMessage()
			if err != nil {
				return
			}
			n := wsTurns.Add(1)
			if n == 2 {
				_ = conn.WriteMessage(websocket.TextMessage, []byte(`{"type":"error","status":400,"error":{"type":"invalid_request_error","code":"invalid_value","message":"invalid tools schema"}}`))
				continue
			}
			respID := fmt.Sprintf("resp_c400_%d", n)
			_ = conn.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.created","response":{"id":"`+respID+`","status":"in_progress"}}`))
			_ = conn.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.completed","response":{"id":"`+respID+`","status":"completed","output":[],"usage":{"input_tokens":10,"output_tokens":3,"total_tokens":13}}}`))
		}
	}))
	defer upstream.Close()

	prevDB, prevLogDB := model.DB, model.LOG_DB
	db, err := openInMemoryTestDBForWS(t)
	require.NoError(t, err)
	model.DB, model.LOG_DB = db, db
	defer func() { model.DB, model.LOG_DB = prevDB, prevLogDB }()

	prevCountToken := appconstant.CountToken
	appconstant.CountToken = false
	defer func() { appconstant.CountToken = prevCountToken }()

	baseURL := upstream.URL
	autoSetting := `{"responses_websocket_mode":"auto"}`
	ch := &model.Channel{
		Type: appconstant.ChannelTypeOpenAI, Key: "sk-c400", Status: common.ChannelStatusEnabled,
		Name: "ch-c400", Models: "gpt-5.4", Group: "default", BaseURL: &baseURL, Setting: &autoSetting,
	}
	require.NoError(t, model.DB.Create(ch).Error)
	defer wsmanager.ClearChannelCapability(ch.Id)

	seedTestUserAndToken(t)
	model.InitChannelCache()

	gw, cleanup := setupPoolWSTestServer(t)
	defer cleanup()

	wsURL := "ws" + strings.TrimPrefix(gw.URL, "http") + "/v1/responses"
	client, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	require.NoError(t, err)
	defer client.Close()

	// Turn 1 succeeds in passthrough.
	require.NoError(t, client.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.create","model":"gpt-5.4","input":"hello"}`)))
	ev1 := readWSEventsUntilTerminal(t, client)
	require.Equal(t, "resp_c400_1", gjson.Get(ev1[len(ev1)-1], "response.id").String())

	// Turn 2 returns a regular 400 validation error -> must NOT hot-fallback or close connection.
	require.NoError(t, client.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.create","model":"gpt-5.4","previous_response_id":"resp_c400_1","input":"bad"}`)))
	ev2 := readWSEventsUntilTerminal(t, client)
	require.Equal(t, "error", gjson.Get(ev2[len(ev2)-1], "type").String())
	require.Equal(t, int64(400), gjson.Get(ev2[len(ev2)-1], "status").Int())
	require.Equal(t, int32(0), httpCalls.Load())

	// Turn 3 continues on the SAME passthrough connection cleanly.
	require.NoError(t, client.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.create","model":"gpt-5.4","previous_response_id":"resp_c400_1","input":"retry fixed"}`)))
	ev3 := readWSEventsUntilTerminal(t, client)
	require.Equal(t, "resp_c400_3", gjson.Get(ev3[len(ev3)-1], "response.id").String())
	require.Equal(t, int32(3), wsTurns.Load())
	require.Equal(t, int32(0), httpCalls.Load())
}

func TestResponsesWebSocket_ModerationAndSensitiveChecksAuditAndBlock(t *testing.T) {
	prevModEnabled := setting.ModerationEnabled
	prevModKey := setting.ModerationAPIKey
	prevModBaseURL := setting.ModerationBaseURL
	prevModMode := setting.ModerationFailureMode
	prevModCats := setting.ModerationBlockCategories
	prevSensEnabled := setting.CheckSensitiveEnabled
	prevSensPrompt := setting.CheckSensitiveOnPromptEnabled
	prevSensWords := setting.SensitiveWords
	prevErrLog := appconstant.ErrorLogEnabled
	defer func() {
		setting.ModerationEnabled = prevModEnabled
		setting.ModerationAPIKey = prevModKey
		setting.ModerationBaseURL = prevModBaseURL
		setting.ModerationFailureMode = prevModMode
		setting.ModerationBlockCategories = prevModCats
		setting.CheckSensitiveEnabled = prevSensEnabled
		setting.CheckSensitiveOnPromptEnabled = prevSensPrompt
		setting.SensitiveWords = prevSensWords
		appconstant.ErrorLogEnabled = prevErrLog
	}()

	// Mock moderation API: blocks images containing "EVIL_IMG" and flags text containing "warn_me".
	var modCalls atomic.Int32
	modSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		modCalls.Add(1)
		raw, _ := io.ReadAll(r.Body)
		body := string(raw)
		w.Header().Set("Content-Type", "application/json")
		if strings.Contains(body, "EVIL_IMG") {
			_, _ = w.Write([]byte(`{"id":"modr_1","model":"omni-moderation-latest","results":[{"flagged":true,"categories":{"violence":true},"category_scores":{"violence":0.99},"category_applied_input_types":{"violence":["image"]}}]}`))
			return
		}
		if strings.Contains(body, "warn_me") {
			_, _ = w.Write([]byte(`{"id":"modr_2","model":"omni-moderation-latest","results":[{"flagged":true,"categories":{"harassment":true},"category_scores":{"harassment":0.8},"category_applied_input_types":{"harassment":["text"]}}]}`))
			return
		}
		_, _ = w.Write([]byte(`{"id":"modr_ok","model":"omni-moderation-latest","results":[{"flagged":false,"categories":{},"category_scores":{},"category_applied_input_types":{}}]}`))
	}))
	defer modSrv.Close()

	setting.ModerationEnabled = true
	setting.ModerationAPIKey = "sk-mod-test"
	setting.ModerationBaseURL = modSrv.URL
	setting.ModerationFailureMode = "closed"
	setting.ModerationBlockCategories = []string{"violence"}
	setting.CheckSensitiveEnabled = true
	setting.CheckSensitiveOnPromptEnabled = true
	setting.SensitiveWords = []string{"forbidden_secret"}
	appconstant.ErrorLogEnabled = true

	var upstreamHTTPCount atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet {
			http.Error(w, "no ws", http.StatusNotFound)
			return
		}
		n := upstreamHTTPCount.Add(1)
		w.Header().Set("Content-Type", "text/event-stream")
		flusher, _ := w.(http.Flusher)
		respID := fmt.Sprintf("resp_mod_%d", n)
		fmt.Fprintf(w, "event: response.created\ndata: {\"type\":\"response.created\",\"response\":{\"id\":\"%s\",\"status\":\"in_progress\"}}\n\n", respID)
		flusher.Flush()
		fmt.Fprintf(w, "event: response.completed\ndata: {\"type\":\"response.completed\",\"response\":{\"id\":\"%s\",\"status\":\"completed\",\"output\":[],\"usage\":{\"input_tokens\":25,\"output_tokens\":5,\"total_tokens\":30}}}\n\n", respID)
		flusher.Flush()
	}))
	defer upstream.Close()

	prevDB, prevLogDB := model.DB, model.LOG_DB
	db, err := openInMemoryTestDBForWS(t)
	require.NoError(t, err)
	model.DB, model.LOG_DB = db, db
	defer func() { model.DB, model.LOG_DB = prevDB, prevLogDB }()

	prevCountToken := appconstant.CountToken
	appconstant.CountToken = false
	defer func() { appconstant.CountToken = prevCountToken }()

	baseURL := upstream.URL
	bridgeSetting := `{"responses_websocket_mode":"http_bridge"}`
	ch := &model.Channel{
		Type: appconstant.ChannelTypeOpenAI, Key: "sk-mod-ch", Status: common.ChannelStatusEnabled,
		Name: "ch-mod", Models: "gpt-5.4", Group: "default", BaseURL: &baseURL, Setting: &bridgeSetting,
	}
	require.NoError(t, model.DB.Create(ch).Error)
	defer wsmanager.ClearChannelCapability(ch.Id)

	seedTestUserAndToken(t)
	model.InitChannelCache()

	gw, cleanup := setupPoolWSTestServer(t)
	defer cleanup()
	wsURL := "ws" + strings.TrimPrefix(gw.URL, "http") + "/v1/responses"

	// 1. Pass & Warn turns must record moderation results onto consume logs.
	client1, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	require.NoError(t, err)
	defer client1.Close()

	require.NoError(t, client1.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.create","model":"gpt-5.4","input":"hello warn_me"}`)))
	ev1 := readWSEventsUntilTerminal(t, client1)
	require.Equal(t, "response.completed", gjson.Get(ev1[len(ev1)-1], "type").String())

	// 2. Prewarm (generate:false) smuggling a sensitive word MUST be blocked before entering bridge history!
	require.NoError(t, client1.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.create","model":"gpt-5.4","generate":false,"input":"hide forbidden_secret here"}`)))
	evPrewarm := readWSEventsUntilTerminal(t, client1)
	require.Equal(t, "error", gjson.Get(evPrewarm[len(evPrewarm)-1], "type").String())
	require.Equal(t, int64(http.StatusForbidden), gjson.Get(evPrewarm[len(evPrewarm)-1], "status").Int())
	require.Contains(t, gjson.Get(evPrewarm[len(evPrewarm)-1], "error.message").String(), "请新建会话")
	require.Equal(t, int32(1), upstreamHTTPCount.Load(), "blocked prewarm must not hit upstream")

	// 3. Disallowed image smuggled inside Codex function_call_output MUST be moderated and blocked!
	client2, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	require.NoError(t, err)
	defer client2.Close()

	require.NoError(t, client2.WriteMessage(websocket.TextMessage, []byte(`{
		"type": "response.create",
		"model": "gpt-5.4",
		"input": [{
			"type": "function_call_output",
			"call_id": "call_img_evil",
			"output": [{"type": "input_image", "image_url": "data:image/png;base64,EVIL_IMG"}]
		}]
	}`)))
	evBlock := readWSEventsUntilTerminal(t, client2)
	require.Equal(t, "error", gjson.Get(evBlock[len(evBlock)-1], "type").String())
	require.Equal(t, int64(http.StatusForbidden), gjson.Get(evBlock[len(evBlock)-1], "status").Int())
	require.Contains(t, gjson.Get(evBlock[len(evBlock)-1], "error.message").String(), "请新建会话")
	require.Contains(t, gjson.Get(evBlock[len(evBlock)-1], "error.message").String(), "内容审核未通过")
	require.Equal(t, int32(1), upstreamHTTPCount.Load(), "moderation-blocked turn must never reach upstream")
	require.GreaterOrEqual(t, modCalls.Load(), int32(2))

	// Verify consume log has moderation result recorded.
	var consumeLogs []model.Log
	require.NoError(t, model.DB.Where("type = ?", model.LogTypeConsume).Find(&consumeLogs).Error)
	require.Len(t, consumeLogs, 1)
	require.Equal(t, "warn", gjson.Get(consumeLogs[0].Other, "moderation.action").String())
	require.Equal(t, "harassment", gjson.Get(consumeLogs[0].Other, "moderation.flagged_categories.0").String())
	require.Equal(t, "warn", gjson.Get(consumeLogs[0].Other, "admin_info.moderation.action").String())

	// Verify both blocked turns recorded full Error logs with ws:true, details, and request_snapshot.
	var errLogs []model.Log
	require.NoError(t, model.DB.Where("type = ?", model.LogTypeError).Order("id ASC").Find(&errLogs).Error)
	require.Len(t, errLogs, 2)

	// Error log 1: sensitive word on generate:false prewarm.
	require.True(t, gjson.Get(errLogs[0].Other, "ws").Bool())
	require.Equal(t, "sensitive_words_detected", gjson.Get(errLogs[0].Other, "reject_reason").String())
	require.Equal(t, "forbidden_secret", gjson.Get(errLogs[0].Other, "sensitive_words.0").String())
	require.True(t, gjson.Get(errLogs[0].Other, "admin_info.request_snapshot").Exists())

	// Error log 2: moderation block on function_call_output image.
	require.True(t, gjson.Get(errLogs[1].Other, "ws").Bool())
	require.Equal(t, "block", gjson.Get(errLogs[1].Other, "moderation.action").String())
	require.Equal(t, "violence", gjson.Get(errLogs[1].Other, "moderation.blocked_categories.0").String())
	require.True(t, gjson.Get(errLogs[1].Other, "admin_info.request_snapshot").Exists())
}

var wsTestDBSeq atomic.Uint64

func openInMemoryTestDBForWS(t *testing.T) (*gorm.DB, error) {
	t.Helper()
	dsn := fmt.Sprintf("file:%s_%d?mode=memory&cache=shared", strings.ReplaceAll(t.Name(), "/", "_"), wsTestDBSeq.Add(1))
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	if err != nil {
		return nil, err
	}
	if sqlDB, err := db.DB(); err == nil {
		t.Cleanup(func() { _ = sqlDB.Close() })
	}
	err = db.AutoMigrate(&model.Channel{}, &model.Ability{}, &model.User{}, &model.Token{}, &model.Log{}, &model.UserSubscription{}, &model.UserSubscriptionWindow{}, &model.SubscriptionPlan{}, &model.QuotaData{})
	if err != nil {
		return nil, err
	}
	return db, nil
}

func seedTestUserAndToken(t *testing.T) {
	t.Helper()
	prevRedis := common.RedisEnabled
	prevMemCache := common.MemoryCacheEnabled
	common.RedisEnabled = false
	common.MemoryCacheEnabled = true
	t.Cleanup(func() {
		common.RedisEnabled = prevRedis
		common.MemoryCacheEnabled = prevMemCache
	})
	user := &model.User{
		Id:          1,
		Username:    "test_student",
		Password:    "hashed",
		DisplayName: "Test Student",
		Role:        common.RoleCommonUser,
		Status:      common.UserStatusEnabled,
		Quota:       100_000_000,
		Group:       "default",
	}
	require.NoError(t, model.DB.Save(user).Error)
	token := &model.Token{
		Id:             1,
		UserId:         1,
		Key:            "test-token-key",
		Status:         common.TokenStatusEnabled,
		Name:           "codex-key",
		RemainQuota:    100_000_000,
		UnlimitedQuota: true,
		Group:          "default",
	}
	require.NoError(t, model.DB.Save(token).Error)
	var channels []model.Channel
	require.NoError(t, model.DB.Find(&channels).Error)
	for _, ch := range channels {
		ab := &model.Ability{
			Group:     "default",
			Model:     "gpt-5.4",
			ChannelId: ch.Id,
			Enabled:   true,
			Priority:  ch.Priority,
		}
		_ = model.DB.Create(ab).Error
	}
	require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(`{"gpt-5.4":1.0}`))
	_ = dto.ResponsesWebSocketModeAuto
}

func TestResponsesWebSocketFailedTurnRefundAndRouting(t *testing.T) {
	const created = `{"type":"response.created","response":{"id":"resp_broken"}}`
	const failed = `{"type":"response.failed","response":{"status":"failed","usage":{"input_tokens":84522,"output_tokens":1}}}`
	for _, mode := range []string{"passthrough", "http_bridge"} {
		for _, failure := range []string{"EOF", "failed"} {
			t.Run(mode+"/"+failure, func(t *testing.T) {
				db, err := openInMemoryTestDBForWS(t)
				require.NoError(t, err)
				oldDB, oldLog := model.DB, model.LOG_DB
				model.DB, model.LOG_DB = db, db
				defer func() { model.DB, model.LOG_DB = oldDB, oldLog }()
				require.NoError(t, db.AutoMigrate(&model.RouteDelta{}))
				require.NoError(t, model.FlushRoutes())
				const initial = 1_000_000
				var reserved atomic.Bool
				upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					var user model.User
					if db.First(&user, 1).Error == nil && user.Quota < initial {
						reserved.Store(true)
					}
					if r.Method == http.MethodGet {
						upgrader := websocket.Upgrader{CheckOrigin: func(*http.Request) bool { return true }}
						conn, err := upgrader.Upgrade(w, r, nil)
						if err != nil {
							return
						}
						defer conn.Close()
						if _, _, err = conn.ReadMessage(); err != nil {
							return
						}
						_ = conn.WriteMessage(websocket.TextMessage, []byte(created))
						if failure == "failed" {
							_ = conn.WriteMessage(websocket.TextMessage, []byte(failed))
						}
						return
					}
					w.Header().Set("Content-Type", "text/event-stream")
					fmt.Fprintf(w, "data: %s\n\n", created)
					if failure == "failed" {
						fmt.Fprintf(w, "data: %s\n\n", failed)
					}
				}))
				defer upstream.Close()
				settings := fmt.Sprintf(`{"responses_websocket_mode":"%s"}`, mode)
				ch := &model.Channel{Id: 76893, Type: appconstant.ChannelTypeOpenAI, Key: "sk-mock", Status: common.ChannelStatusEnabled, Name: "mock", Models: "gpt-5.4", Group: "default", BaseURL: &upstream.URL, Setting: &settings}
				require.NoError(t, db.Create(ch).Error)
				seedTestUserAndToken(t)
				require.NoError(t, db.Model(&model.User{}).Where("id = ?", 1).Update("quota", initial).Error)
				model.InitChannelCache()
				gw, cleanup := setupDirectWSTestServer(t, ch)
				defer cleanup()
				client, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(gw.URL, "http")+"/v1/responses", nil)
				require.NoError(t, err)
				defer client.Close()
				require.NoError(t, client.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.create","model":"gpt-5.4","input":"hello"}`)))
				events := readWSEventsUntilTerminal(t, client)
				require.Len(t, events, 2)
				require.Equal(t, "error", gjson.Get(events[1], "type").String())
				require.True(t, reserved.Load(), "test must exercise actual wallet pre-consumption")
				require.Eventually(t, func() bool {
					var user model.User
					return db.First(&user, 1).Error == nil && user.Quota == initial && user.UsedQuota == 0
				}, 2*time.Second, 10*time.Millisecond)
				var count int64
				require.NoError(t, db.Model(&model.Log{}).Where("type = ?", model.LogTypeConsume).Count(&count).Error)
				require.Zero(t, count)
				require.NoError(t, model.FlushRoutes())
				var deltas []model.RouteDelta
				require.NoError(t, db.Where("channel_id = ?", ch.Id).Find(&deltas).Error)
				require.Len(t, deltas, 1)
				require.EqualValues(t, 1, deltas[0].Requests)
				require.Zero(t, deltas[0].Passed)
			})
		}
	}
}
