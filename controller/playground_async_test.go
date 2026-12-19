package controller

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

type mockPlaygroundCaller struct {
	streamChatFunc func(ctx context.Context, auth playgroundAuthSnapshot, payload map[string]any, onChunk func(chunkType, text string), onCitations func([]PlaygroundWebSearchCitation)) (*playgroundChatRoundResult, error)
	webSearchFunc  func(ctx context.Context, query string, maxResults int) (string, []PlaygroundWebSearchItem, error)
}

func (m *mockPlaygroundCaller) StreamChat(ctx context.Context, auth playgroundAuthSnapshot, payload map[string]any, onChunk func(chunkType, text string), onCitations func([]PlaygroundWebSearchCitation)) (*playgroundChatRoundResult, error) {
	return m.streamChatFunc(ctx, auth, payload, onChunk, onCitations)
}

func (m *mockPlaygroundCaller) GenerateImage(ctx context.Context, auth playgroundAuthSnapshot, payload map[string]any) ([]PlaygroundGeneratedImage, error) {
	return []PlaygroundGeneratedImage{{URL: "https://example.com/gen.png"}}, nil
}

func (m *mockPlaygroundCaller) SubmitVideo(ctx context.Context, auth playgroundAuthSnapshot, payload map[string]any) (*playgroundVideoNormalized, error) {
	return &playgroundVideoNormalized{TaskID: "vid_task_1", Status: "queued"}, nil
}

func (m *mockPlaygroundCaller) WebSearch(ctx context.Context, query string, maxResults int) (string, []PlaygroundWebSearchItem, error) {
	if m.webSearchFunc != nil {
		return m.webSearchFunc(ctx, query, maxResults)
	}
	return "duckduckgo", []PlaygroundWebSearchItem{
		{Title: "Result 1", URL: "https://example.com/1", Snippet: "Snippet 1", Domain: "example.com"},
	}, nil
}

func setupPlaygroundAsyncTestEnv(t *testing.T, caller playgroundInternalCaller) *gin.Engine {
	t.Helper()
	gin.SetMode(gin.TestMode)

	dsn := fmt.Sprintf("file:%s_%d?mode=memory&cache=shared", t.Name(), time.Now().UnixNano())
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.PlaygroundConversation{}, &model.PlaygroundRun{}, &model.Task{}))

	origDB := model.DB
	origManager := defaultPlaygroundRunManager
	model.DB = db
	defaultPlaygroundRunManager = newPlaygroundRunManager(caller)
	t.Cleanup(func() {
		defaultPlaygroundRunManager.shutdownAll(2 * time.Second)
		defaultPlaygroundRunManager = origManager
		model.DB = origDB
		if sqlDB, sqlErr := db.DB(); sqlErr == nil {
			_ = sqlDB.Close()
		}
	})

	r := gin.New()
	pg := r.Group("/pg")
	pg.Use(func(c *gin.Context) {
		uid := 1
		if c.GetHeader("X-Test-User") == "2" {
			uid = 2
		}
		c.Set("id", uid)
		c.Set("username", "tester")
		c.Set("role", 1)
		c.Set("group", "default")
		c.Set("user_group", "default")
		c.Set("use_access_token", false)
		c.Next()
	})
	pg.GET("/conversations", ListPlaygroundConversations)
	pg.POST("/conversations", CreatePlaygroundConversation)
	pg.POST("/conversations/import", ImportPlaygroundConversations)
	pg.GET("/conversations/:id", GetPlaygroundConversation)
	pg.PUT("/conversations/:id", UpdatePlaygroundConversation)
	pg.DELETE("/conversations/:id", DeletePlaygroundConversation)
	pg.POST("/conversations/:id/runs", StartPlaygroundRun)
	pg.GET("/conversations/:id/runs/:run_id/events", StreamPlaygroundRunEvents)
	pg.POST("/conversations/:id/runs/:run_id/stop", StopPlaygroundRun)
	return r
}

func testJSONRequest(t *testing.T, router *gin.Engine, method, path string, body any, headers ...[2]string) *httptest.ResponseRecorder {
	t.Helper()
	var buf bytes.Buffer
	if body != nil {
		require.NoError(t, json.NewEncoder(&buf).Encode(body))
	}
	req := httptest.NewRequest(method, path, &buf)
	req.Header.Set("Content-Type", "application/json")
	for _, h := range headers {
		req.Header.Set(h[0], h[1])
	}
	w := httptest.NewRecorder()
	router.ServeHTTP(w, req)
	return w
}

func makeUserAndLoadingMessages(prompt, assistantKey string) []PlaygroundMessage {
	now := time.Now().UnixMilli()
	return []PlaygroundMessage{
		{
			Key:       "u_" + assistantKey,
			From:      "user",
			Versions:  []PlaygroundMessageVersion{{ID: "v1", Content: prompt}},
			CreatedAt: &now,
		},
		{
			Key:       assistantKey,
			From:      "assistant",
			Versions:  []PlaygroundMessageVersion{{ID: "v2", Content: ""}},
			CreatedAt: &now,
			StartedAt: &now,
			Status:    "loading",
		},
	}
}

func TestPlaygroundAsyncRunSurvivesClientDisconnectAndPersists(t *testing.T) {
	releaseSecondChunk := make(chan struct{})
	firstChunkSent := make(chan struct{})

	caller := &mockPlaygroundCaller{
		streamChatFunc: func(ctx context.Context, auth playgroundAuthSnapshot, payload map[string]any, onChunk func(chunkType, text string), onCitations func([]PlaygroundWebSearchCitation)) (*playgroundChatRoundResult, error) {
			onChunk("reasoning", "thinking step")
			onChunk("content", "Hello ")
			close(firstChunkSent)
			<-releaseSecondChunk
			onChunk("content", "World!")
			return &playgroundChatRoundResult{Content: "Hello World!", Reasoning: "thinking step"}, nil
		},
	}
	router := setupPlaygroundAsyncTestEnv(t, caller)

	// Start async run in conversation A.
	startResp := testJSONRequest(t, router, http.MethodPost, "/pg/conversations/conv_a/runs", map[string]any{
		"model":               "gpt-4o",
		"group":               "default",
		"messages":            makeUserAndLoadingMessages("say hi", "asst_a"),
		"assistantMessageKey": "asst_a",
	})
	require.Equal(t, http.StatusOK, startResp.Code)
	var startBody struct {
		Success bool `json:"success"`
		Data    struct {
			RunID  string `json:"runId"`
			Status string `json:"status"`
		} `json:"data"`
	}
	require.NoError(t, json.Unmarshal(startResp.Body.Bytes(), &startBody))
	require.True(t, startBody.Success)
	require.NotEmpty(t, startBody.Data.RunID)
	assert.Equal(t, model.PlaygroundRunStatusRunning, startBody.Data.Status)

	<-firstChunkSent

	// Simulate client subscribing and immediately disconnecting (closing the browser tab).
	sseCtx, sseCancel := context.WithCancel(context.Background())
	sseReq := httptest.NewRequest(http.MethodGet, "/pg/conversations/conv_a/runs/"+startBody.Data.RunID+"/events", nil).WithContext(sseCtx)
	sseDone := make(chan struct{})
	go func() {
		defer close(sseDone)
		w := httptest.NewRecorder()
		router.ServeHTTP(w, sseReq)
	}()
	time.Sleep(30 * time.Millisecond)
	sseCancel()
	select {
	case <-sseDone:
	case <-time.After(2 * time.Second):
		t.Fatal("SSE handler did not exit after client disconnect")
	}

	// Now allow the background run to finish AFTER the client has disconnected.
	close(releaseSecondChunk)
	run := defaultPlaygroundRunManager.getActiveRunByConversation(1, "conv_a")
	require.NotNil(t, run)
	select {
	case <-run.done:
	case <-time.After(3 * time.Second):
		t.Fatal("background run did not finish after client disconnect")
	}

	// User reopens the page later and fetches conversation A.
	getResp := testJSONRequest(t, router, http.MethodGet, "/pg/conversations/conv_a", nil)
	require.Equal(t, http.StatusOK, getResp.Code)
	var getBody struct {
		Success bool                      `json:"success"`
		Data    PlaygroundConversationDTO `json:"data"`
	}
	require.NoError(t, json.Unmarshal(getResp.Body.Bytes(), &getBody))
	require.True(t, getBody.Success)
	assert.Equal(t, model.PlaygroundRunStatusCompleted, getBody.Data.RunStatus)
	require.Len(t, getBody.Data.Messages, 2)
	asst := getBody.Data.Messages[1]
	assert.Equal(t, "complete", asst.Status)
	assert.Equal(t, "Hello World!", asst.Versions[0].Content)
	require.NotNil(t, asst.Reasoning)
	assert.Equal(t, "thinking step", asst.Reasoning.Content)
}

func TestPlaygroundConcurrentConversationsAndIsolatedStop(t *testing.T) {
	var mu sync.Mutex
	convAStarted := make(chan struct{})
	convBStarted := make(chan struct{})
	releaseB := make(chan struct{})

	caller := &mockPlaygroundCaller{
		streamChatFunc: func(ctx context.Context, auth playgroundAuthSnapshot, payload map[string]any, onChunk func(chunkType, text string), onCitations func([]PlaygroundWebSearchCitation)) (*playgroundChatRoundResult, error) {
			msgs, _ := payload["messages"].([]playgroundChatMessagePayload)
			var prompt string
			if len(msgs) > 0 {
				prompt, _ = msgs[len(msgs)-1].Content.(string)
			}
			if prompt == "from-A" {
				onChunk("content", "partial-A")
				mu.Lock()
				select {
				case <-convAStarted:
				default:
					close(convAStarted)
				}
				mu.Unlock()
				<-ctx.Done()
				return nil, ctx.Err()
			}
			onChunk("content", "answer-B")
			mu.Lock()
			select {
			case <-convBStarted:
			default:
				close(convBStarted)
			}
			mu.Unlock()
			<-releaseB
			return &playgroundChatRoundResult{Content: "answer-B"}, nil
		},
	}
	router := setupPlaygroundAsyncTestEnv(t, caller)

	// Start A, then immediately start B while A is still running.
	respA := testJSONRequest(t, router, http.MethodPost, "/pg/conversations/conv_a/runs", map[string]any{
		"model":               "gpt-4o",
		"group":               "default",
		"messages":            makeUserAndLoadingMessages("from-A", "asst_a"),
		"assistantMessageKey": "asst_a",
	})
	require.Equal(t, http.StatusOK, respA.Code)
	var bodyA struct {
		Data struct{ RunID string } `json:"data"`
	}
	require.NoError(t, json.Unmarshal(respA.Body.Bytes(), &bodyA))
	<-convAStarted

	respB := testJSONRequest(t, router, http.MethodPost, "/pg/conversations/conv_b/runs", map[string]any{
		"model":               "gpt-4o",
		"group":               "default",
		"messages":            makeUserAndLoadingMessages("from-B", "asst_b"),
		"assistantMessageKey": "asst_b",
	})
	require.Equal(t, http.StatusOK, respB.Code)
	<-convBStarted

	// List shows both A and B running concurrently.
	listResp := testJSONRequest(t, router, http.MethodGet, "/pg/conversations", nil)
	require.Equal(t, http.StatusOK, listResp.Code)
	var listBody struct {
		Data []PlaygroundConversationDTO `json:"data"`
	}
	require.NoError(t, json.Unmarshal(listResp.Body.Bytes(), &listBody))
	require.Len(t, listBody.Data, 2)
	for _, c := range listBody.Data {
		assert.Equal(t, model.PlaygroundRunStatusRunning, c.RunStatus)
	}

	// Explicitly stop ONLY conversation A; B must stay alive and complete.
	stopResp := testJSONRequest(t, router, http.MethodPost, "/pg/conversations/conv_a/runs/"+bodyA.Data.RunID+"/stop", nil)
	require.Equal(t, http.StatusOK, stopResp.Code)

	close(releaseB)
	runB := defaultPlaygroundRunManager.getActiveRunByConversation(1, "conv_b")
	require.NotNil(t, runB)
	select {
	case <-runB.done:
	case <-time.After(3 * time.Second):
		t.Fatal("conversation B did not finish independently")
	}

	getA := testJSONRequest(t, router, http.MethodGet, "/pg/conversations/conv_a", nil)
	var dtoA struct{ Data PlaygroundConversationDTO }
	require.NoError(t, json.Unmarshal(getA.Body.Bytes(), &dtoA))
	assert.Equal(t, model.PlaygroundRunStatusCancelled, dtoA.Data.RunStatus)
	assert.Equal(t, "partial-A", dtoA.Data.Messages[1].Versions[0].Content)

	getB := testJSONRequest(t, router, http.MethodGet, "/pg/conversations/conv_b", nil)
	var dtoB struct{ Data PlaygroundConversationDTO }
	require.NoError(t, json.Unmarshal(getB.Body.Bytes(), &dtoB))
	assert.Equal(t, model.PlaygroundRunStatusCompleted, dtoB.Data.RunStatus)
	assert.Equal(t, "answer-B", dtoB.Data.Messages[1].Versions[0].Content)
}

func TestPlaygroundAsyncToolLoopAndUserIsolation(t *testing.T) {
	round := 0
	caller := &mockPlaygroundCaller{
		streamChatFunc: func(ctx context.Context, auth playgroundAuthSnapshot, payload map[string]any, onChunk func(chunkType, text string), onCitations func([]PlaygroundWebSearchCitation)) (*playgroundChatRoundResult, error) {
			round++
			if round == 1 {
				tc := playgroundToolCall{ID: "call_1", Type: "function"}
				tc.Function.Name = "web_search"
				tc.Function.Arguments = `{"query":"golang async"}`
				return &playgroundChatRoundResult{
					ToolCalls: []playgroundToolCall{tc},
				}, nil
			}
			onChunk("content", "Found answer [1].")
			return &playgroundChatRoundResult{Content: "Found answer [1]."}, nil
		},
	}
	router := setupPlaygroundAsyncTestEnv(t, caller)

	startResp := testJSONRequest(t, router, http.MethodPost, "/pg/conversations/conv_tool/runs", map[string]any{
		"model":               "gpt-4o",
		"group":               "default",
		"skills":              map[string]any{"webSearch": true},
		"messages":            makeUserAndLoadingMessages("search go", "asst_t"),
		"assistantMessageKey": "asst_t",
	})
	require.Equal(t, http.StatusOK, startResp.Code)

	run := defaultPlaygroundRunManager.getActiveRunByConversation(1, "conv_tool")
	require.NotNil(t, run)
	select {
	case <-run.done:
	case <-time.After(3 * time.Second):
		t.Fatal("tool run did not finish")
	}

	// Verify tool results & citations persisted in conversation.
	getResp := testJSONRequest(t, router, http.MethodGet, "/pg/conversations/conv_tool", nil)
	require.Equal(t, http.StatusOK, getResp.Code)
	var dto struct{ Data PlaygroundConversationDTO }
	require.NoError(t, json.Unmarshal(getResp.Body.Bytes(), &dto))
	require.Len(t, dto.Data.Messages, 2)
	asst := dto.Data.Messages[1]
	assert.Equal(t, "Found answer [1].", asst.Versions[0].Content)
	require.NotNil(t, asst.WebSearch)
	require.Len(t, asst.WebSearch.Calls, 1)
	assert.Equal(t, "completed", asst.WebSearch.Calls[0].Status)
	require.Len(t, asst.WebSearch.Citations, 1)
	assert.Equal(t, "https://example.com/1", asst.WebSearch.Citations[0].URL)

	// User 2 MUST NOT access or overwrite User 1's conversation.
	otherGet := testJSONRequest(t, router, http.MethodGet, "/pg/conversations/conv_tool", nil, [2]string{"X-Test-User", "2"})
	assert.Equal(t, http.StatusNotFound, otherGet.Code)

	otherStart := testJSONRequest(t, router, http.MethodPost, "/pg/conversations/conv_tool/runs", map[string]any{
		"model":               "gpt-4o",
		"group":               "default",
		"messages":            makeUserAndLoadingMessages("hijack", "asst_x"),
		"assistantMessageKey": "asst_x",
	}, [2]string{"X-Test-User", "2"})
	assert.Equal(t, http.StatusConflict, otherStart.Code)
}

func TestCleanupStalePlaygroundRuns(t *testing.T) {
	caller := &mockPlaygroundCaller{}
	_ = setupPlaygroundAsyncTestEnv(t, caller)

	staleTs := time.Now().Add(-10 * time.Minute).UnixMilli()
	require.NoError(t, model.UpsertPlaygroundConversation(&model.PlaygroundConversation{
		Id:           "conv_stale",
		UserId:       1,
		Title:        "Stale",
		MessagesJSON: "[]",
		ActiveRunId:  "run_stale",
		RunStatus:    model.PlaygroundRunStatusRunning,
		CreatedAt:    staleTs,
		UpdatedAt:    staleTs,
	}))
	require.NoError(t, model.CreatePlaygroundRun(&model.PlaygroundRun{
		Id:                  "run_stale",
		ConversationId:      "conv_stale",
		UserId:              1,
		AssistantMessageKey: "msg_1",
		Status:              model.PlaygroundRunStatusRunning,
		CreatedAt:           staleTs,
		StartedAt:           staleTs,
		UpdatedAt:           staleTs,
	}))

	require.NoError(t, model.CleanupStalePlaygroundRuns(time.Now().Add(-3*time.Minute).UnixMilli()))

	run, err := model.GetPlaygroundRun(1, "run_stale")
	require.NoError(t, err)
	require.NotNil(t, run)
	assert.Equal(t, model.PlaygroundRunStatusFailed, run.Status)

	conv, err := model.GetPlaygroundConversation(1, "conv_stale")
	require.NoError(t, err)
	assert.Empty(t, conv.ActiveRunId)
	assert.Equal(t, model.PlaygroundRunStatusFailed, conv.RunStatus)
}
