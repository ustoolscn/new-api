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
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/QuantumNous/new-api/types"

	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/gorilla/websocket"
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
			// Pin directly to the mock test channel via specific channel context key.
			common.SetContextKey(subCtx, appconstant.ContextKeyTokenSpecificChannelId, fmt.Sprintf("%d", ch.Id))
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

func openInMemoryTestDBForWS(t *testing.T) (*gorm.DB, error) {
	t.Helper()
	dsn := fmt.Sprintf("file:%s?mode=memory&cache=shared", strings.ReplaceAll(t.Name(), "/", "_"))
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	if err != nil {
		return nil, err
	}
	err = db.AutoMigrate(&model.Channel{}, &model.Ability{}, &model.User{}, &model.Token{}, &model.Log{}, &model.UserSubscription{}, &model.SubscriptionPlan{}, &model.QuotaData{})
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
		}
		_ = model.DB.Create(ab).Error
	}
	require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(`{"gpt-5.4":1.0}`))
	_ = dto.ResponsesWebSocketModeAuto
}
