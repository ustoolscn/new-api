package controller

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
)

const (
	playgroundRunTimeout             = 15 * time.Minute
	playgroundRunPersistInterval     = 800 * time.Millisecond
	playgroundRunHeartbeatInterval   = 15 * time.Second
	playgroundRunCompletedRetainTTL  = 60 * time.Second
	playgroundRunStaleThreshold      = 3 * time.Minute
	playgroundMaxToolRounds          = 3
	playgroundMaxMediaToolCalls      = 2
	playgroundMaxNonStreamBodyBytes  = 32 << 20
	playgroundSubscriberChannelDepth = 128
)

type playgroundAuthSnapshot struct {
	UserID         int
	Username       string
	Role           int
	UserGroup      string
	ClientIP       string
	AcceptLanguage string
	RequestID      string
}

type playgroundRunSpec struct {
	RunID               string
	ConversationID      string
	AssistantMessageKey string
	Model               string
	Group               string
	SystemPrompt        string
	ReasoningEffort     string
	Skills              *PlaygroundSkillsConfig
	Stream              bool
	Messages            []PlaygroundMessage
	Auth                playgroundAuthSnapshot
}

type playgroundSSEEvent struct {
	Event string
	Data  any
}

type playgroundRunSnapshot struct {
	Status       string
	ErrorMessage string
	ErrorCode    string
	Message      *PlaygroundMessage
}

type playgroundToolCall struct {
	ID       string `json:"id"`
	Type     string `json:"type"`
	Function struct {
		Name      string `json:"name"`
		Arguments string `json:"arguments"`
	} `json:"function"`
}

type playgroundChatMessagePayload struct {
	Role       string               `json:"role"`
	Content    any                  `json:"content"`
	ToolCalls  []playgroundToolCall `json:"tool_calls,omitempty"`
	ToolCallID string               `json:"tool_call_id,omitempty"`
	Name       string               `json:"name,omitempty"`
}

type playgroundChatRoundResult struct {
	Content      string
	Reasoning    string
	ToolCalls    []playgroundToolCall
	FinishReason string
}

type playgroundRunError struct {
	Message   string
	ErrorCode string
	Status    int
}

func (e *playgroundRunError) Error() string {
	return e.Message
}

// playgroundInternalCaller abstracts internal gateway calls so tests can substitute
// deterministic streaming/tool mocks without spinning up upstream providers.
type playgroundInternalCaller interface {
	StreamChat(ctx context.Context, auth playgroundAuthSnapshot, payload map[string]any, onChunk func(chunkType, text string), onCitations func([]PlaygroundWebSearchCitation)) (*playgroundChatRoundResult, error)
	GenerateImage(ctx context.Context, auth playgroundAuthSnapshot, payload map[string]any) ([]PlaygroundGeneratedImage, error)
	SubmitVideo(ctx context.Context, auth playgroundAuthSnapshot, payload map[string]any) (*playgroundVideoNormalized, error)
	WebSearch(ctx context.Context, query string, maxResults int) (string, []PlaygroundWebSearchItem, error)
}

type playgroundVideoNormalized struct {
	TaskID   string
	Status   string
	Progress any
	VideoURL string
	Error    string
	Seconds  int
	Size     string
}

type playgroundInternalAuthKey struct{}

var (
	playgroundAsyncEngineOnce sync.Once
	playgroundAsyncEngineInst *gin.Engine
)

func getPlaygroundAsyncEngine() *gin.Engine {
	playgroundAsyncEngineOnce.Do(func() {
		engine := gin.New()
		engine.ForwardedByClientIP = false
		_ = engine.SetTrustedProxies(nil)
		engine.Use(gin.Recovery())
		engine.Use(middleware.BodyStorageCleanup())
		engine.Use(func(c *gin.Context) {
			auth, _ := c.Request.Context().Value(playgroundInternalAuthKey{}).(playgroundAuthSnapshot)
			if auth.UserID <= 0 {
				c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
					"error": gin.H{"message": "unauthorized playground user", "type": "auth_error"},
				})
				return
			}
			userGroup := auth.UserGroup
			username := auth.Username
			if model.DB != nil {
				if userCache, err := model.GetUserCache(auth.UserID); err == nil && userCache != nil {
					if userCache.Status == common.UserStatusDisabled {
						c.AbortWithStatusJSON(http.StatusForbidden, gin.H{
							"error": gin.H{"message": "user account disabled", "type": "auth_error"},
						})
						return
					}
					if userCache.Group != "" {
						userGroup = userCache.Group
					}
					if userCache.Username != "" {
						username = userCache.Username
					}
				}
			}
			reqID := auth.RequestID
			if reqID == "" {
				reqID = common.NewRequestId()
			}
			c.Set(common.RequestIdKey, reqID)
			c.Set("id", auth.UserID)
			c.Set("username", username)
			c.Set("role", auth.Role)
			c.Set("group", userGroup)
			c.Set("user_group", userGroup)
			c.Set("use_access_token", false)
			common.SetContextKey(c, constant.ContextKeyRequestStartTime, time.Now())
			c.Next()
		})

		relayGroup := engine.Group("/pg")
		relayGroup.Use(middleware.Distribute())
		{
			relayGroup.POST("/chat/completions", Playground)
			relayGroup.POST("/images/generations", PlaygroundImage)
			relayGroup.POST("/videos", PlaygroundVideoSubmit)
		}
		playgroundAsyncEngineInst = engine
	})
	return playgroundAsyncEngineInst
}

type defaultPlaygroundCaller struct{}

func buildInternalPlaygroundRequest(ctx context.Context, auth playgroundAuthSnapshot, path string, body []byte) (*http.Request, error) {
	ctxWithAuth := context.WithValue(ctx, playgroundInternalAuthKey{}, auth)
	req, err := http.NewRequestWithContext(ctxWithAuth, http.MethodPost, path, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	if auth.AcceptLanguage != "" {
		req.Header.Set("Accept-Language", auth.AcceptLanguage)
	}
	if auth.ClientIP != "" {
		req.RemoteAddr = net.JoinHostPort(auth.ClientIP, "0")
	} else {
		req.RemoteAddr = "127.0.0.1:0"
	}
	return req, nil
}

type playgroundSSEInterceptWriter struct {
	header        http.Header
	status        int
	isSSE         bool
	sseLineBuf    string
	nonStreamBody bytes.Buffer
	onDataLine    func(string)
}

func newPlaygroundSSEInterceptWriter(onDataLine func(string)) *playgroundSSEInterceptWriter {
	return &playgroundSSEInterceptWriter{
		header:     make(http.Header),
		onDataLine: onDataLine,
	}
}

func (w *playgroundSSEInterceptWriter) Header() http.Header {
	return w.header
}

func (w *playgroundSSEInterceptWriter) WriteHeader(code int) {
	if w.status == 0 {
		w.status = code
	}
	if strings.Contains(strings.ToLower(w.header.Get("Content-Type")), "text/event-stream") {
		w.isSSE = true
	}
}

func (w *playgroundSSEInterceptWriter) Write(p []byte) (int, error) {
	if w.status == 0 {
		w.WriteHeader(http.StatusOK)
	}
	if !w.isSSE && w.status < http.StatusBadRequest {
		ct := strings.ToLower(w.header.Get("Content-Type"))
		if strings.Contains(ct, "text/event-stream") || (w.nonStreamBody.Len() == 0 && bytes.HasPrefix(bytes.TrimLeft(p, " \t\r\n"), []byte("data:"))) {
			w.isSSE = true
		}
	}
	if w.isSSE && w.status < http.StatusBadRequest {
		w.sseLineBuf += string(p)
		for {
			idx := strings.IndexByte(w.sseLineBuf, '\n')
			if idx < 0 {
				break
			}
			line := strings.TrimRight(w.sseLineBuf[:idx], "\r")
			w.sseLineBuf = w.sseLineBuf[idx+1:]
			if strings.HasPrefix(line, "data:") {
				data := strings.TrimSpace(line[5:])
				if data != "" && data != "[DONE]" && w.onDataLine != nil {
					w.onDataLine(data)
				}
			}
		}
		return len(p), nil
	}
	if w.nonStreamBody.Len() < playgroundMaxNonStreamBodyBytes {
		remaining := playgroundMaxNonStreamBodyBytes - w.nonStreamBody.Len()
		if len(p) > remaining {
			w.nonStreamBody.Write(p[:remaining])
		} else {
			w.nonStreamBody.Write(p)
		}
	}
	return len(p), nil
}

func (w *playgroundSSEInterceptWriter) Flush() {}

func (w *playgroundSSEInterceptWriter) Finish() {
	if w.isSSE && strings.HasPrefix(w.sseLineBuf, "data:") {
		data := strings.TrimSpace(w.sseLineBuf[5:])
		if data != "" && data != "[DONE]" && w.onDataLine != nil {
			w.onDataLine(data)
		}
	}
	w.sseLineBuf = ""
}

func parseGatewayErrorResponse(status int, body []byte) *playgroundRunError {
	fallback := fmt.Sprintf("HTTP %d", status)
	if len(body) > 0 {
		var envelope struct {
			Error *struct {
				Message string `json:"message"`
				Code    any    `json:"code"`
			} `json:"error"`
			Message string `json:"message"`
		}
		if json.Unmarshal(body, &envelope) == nil {
			if envelope.Error != nil && strings.TrimSpace(envelope.Error.Message) != "" {
				code := ""
				if envelope.Error.Code != nil {
					code = strings.TrimSpace(fmt.Sprint(envelope.Error.Code))
					if code == "<nil>" {
						code = ""
					}
				}
				return &playgroundRunError{
					Message:   strings.TrimSpace(envelope.Error.Message),
					ErrorCode: code,
					Status:    status,
				}
			}
			if strings.TrimSpace(envelope.Message) != "" {
				return &playgroundRunError{
					Message: strings.TrimSpace(envelope.Message),
					Status:  status,
				}
			}
		}
		trimmed := strings.TrimSpace(string(body))
		if trimmed != "" {
			if len(trimmed) > 500 {
				trimmed = trimmed[:500]
			}
			fallback = trimmed
		}
	}
	return &playgroundRunError{
		Message: fallback,
		Status:  status,
	}
}

func (defaultPlaygroundCaller) StreamChat(
	ctx context.Context,
	auth playgroundAuthSnapshot,
	payload map[string]any,
	onChunk func(chunkType, text string),
	onCitations func([]PlaygroundWebSearchCitation),
) (*playgroundChatRoundResult, error) {
	bodyBytes, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	req, err := buildInternalPlaygroundRequest(ctx, auth, "/pg/chat/completions", bodyBytes)
	if err != nil {
		return nil, err
	}

	var (
		contentBuf   strings.Builder
		reasoningBuf strings.Builder
		finishReason string
		streamErr    *playgroundRunError
		toolAcc      = make(map[int]*playgroundToolCall)
	)

	handleDataLine := func(raw string) {
		var chunk struct {
			Error *struct {
				Message string `json:"message"`
				Code    any    `json:"code"`
			} `json:"error"`
			Citations []string `json:"citations"`
			Choices   []struct {
				FinishReason *string `json:"finish_reason"`
				Delta        struct {
					Content          string `json:"content"`
					ReasoningContent string `json:"reasoning_content"`
					Reasoning        string `json:"reasoning"`
					ToolCalls        []struct {
						Index    *int   `json:"index"`
						ID       string `json:"id"`
						Type     string `json:"type"`
						Function *struct {
							Name      string `json:"name"`
							Arguments string `json:"arguments"`
						} `json:"function"`
					} `json:"tool_calls"`
					Annotations []struct {
						Type        string `json:"type"`
						URLCitation *struct {
							URL   string `json:"url"`
							Title string `json:"title"`
						} `json:"url_citation"`
					} `json:"annotations"`
				} `json:"delta"`
			} `json:"choices"`
		}
		if json.Unmarshal([]byte(raw), &chunk) != nil {
			return
		}
		if chunk.Error != nil && strings.TrimSpace(chunk.Error.Message) != "" {
			code := ""
			if chunk.Error.Code != nil {
				code = strings.TrimSpace(fmt.Sprint(chunk.Error.Code))
				if code == "<nil>" {
					code = ""
				}
			}
			streamErr = &playgroundRunError{
				Message:   strings.TrimSpace(chunk.Error.Message),
				ErrorCode: code,
				Status:    http.StatusBadGateway,
			}
		}
		var citations []PlaygroundWebSearchCitation
		for _, u := range chunk.Citations {
			if strings.HasPrefix(u, "http") {
				citations = append(citations, PlaygroundWebSearchCitation{URL: u, Title: u})
			}
		}
		if len(chunk.Choices) > 0 {
			choice := chunk.Choices[0]
			delta := choice.Delta
			reasoningDelta := delta.ReasoningContent
			if reasoningDelta == "" {
				reasoningDelta = delta.Reasoning
			}
			if reasoningDelta != "" {
				reasoningBuf.WriteString(reasoningDelta)
				if onChunk != nil {
					onChunk("reasoning", reasoningDelta)
				}
			}
			if delta.Content != "" {
				contentBuf.WriteString(delta.Content)
				if onChunk != nil {
					onChunk("content", delta.Content)
				}
			}
			for _, tc := range delta.ToolCalls {
				idx := 0
				if tc.Index != nil {
					idx = *tc.Index
				}
				existing := toolAcc[idx]
				if existing == nil {
					id := tc.ID
					if id == "" {
						id = fmt.Sprintf("call_%d_%d", idx, time.Now().UnixMilli())
					}
					existing = &playgroundToolCall{
						ID:   id,
						Type: "function",
					}
					toolAcc[idx] = existing
				}
				if tc.ID != "" {
					existing.ID = tc.ID
				}
				if tc.Function != nil {
					if tc.Function.Name != "" {
						existing.Function.Name += tc.Function.Name
					}
					if tc.Function.Arguments != "" {
						existing.Function.Arguments += tc.Function.Arguments
					}
				}
			}
			for _, ann := range delta.Annotations {
				if ann.URLCitation != nil && ann.URLCitation.URL != "" {
					title := ann.URLCitation.Title
					if title == "" {
						title = ann.URLCitation.URL
					}
					citations = append(citations, PlaygroundWebSearchCitation{
						URL:   ann.URLCitation.URL,
						Title: title,
					})
				}
			}
			if choice.FinishReason != nil && *choice.FinishReason != "" {
				finishReason = *choice.FinishReason
			}
		}
		if len(citations) > 0 && onCitations != nil {
			onCitations(citations)
		}
	}

	writer := newPlaygroundSSEInterceptWriter(handleDataLine)
	getPlaygroundAsyncEngine().ServeHTTP(writer, req)
	writer.Finish()

	if ctx.Err() != nil {
		return nil, ctx.Err()
	}

	if writer.status == 0 {
		writer.status = http.StatusOK
	}
	if writer.status >= http.StatusBadRequest {
		return nil, parseGatewayErrorResponse(writer.status, writer.nonStreamBody.Bytes())
	}

	if !writer.isSSE {
		rawBody := writer.nonStreamBody.Bytes()
		var resp struct {
			Error *struct {
				Message string `json:"message"`
				Code    any    `json:"code"`
			} `json:"error"`
			Citations []string `json:"citations"`
			Choices   []struct {
				FinishReason string `json:"finish_reason"`
				Message      struct {
					Content          any                  `json:"content"`
					ReasoningContent string               `json:"reasoning_content"`
					Reasoning        string               `json:"reasoning"`
					ToolCalls        []playgroundToolCall `json:"tool_calls"`
					Annotations      []struct {
						URLCitation *struct {
							URL   string `json:"url"`
							Title string `json:"title"`
						} `json:"url_citation"`
					} `json:"annotations"`
				} `json:"message"`
			} `json:"choices"`
		}
		if err := json.Unmarshal(rawBody, &resp); err != nil {
			return nil, &playgroundRunError{Message: "Error parsing response data", Status: writer.status}
		}
		if resp.Error != nil && resp.Error.Message != "" {
			return nil, parseGatewayErrorResponse(writer.status, rawBody)
		}
		if len(resp.Choices) == 0 {
			return nil, &playgroundRunError{Message: "Request error occurred", Status: writer.status}
		}
		choice := resp.Choices[0]
		reasoning := choice.Message.ReasoningContent
		if reasoning == "" {
			reasoning = choice.Message.Reasoning
		}
		content := ""
		if s, ok := choice.Message.Content.(string); ok {
			content = s
		}
		if reasoning != "" && onChunk != nil {
			onChunk("reasoning", reasoning)
		}
		if content != "" && onChunk != nil {
			onChunk("content", content)
		}
		var citations []PlaygroundWebSearchCitation
		for _, u := range resp.Citations {
			if strings.HasPrefix(u, "http") {
				citations = append(citations, PlaygroundWebSearchCitation{URL: u, Title: u})
			}
		}
		for _, ann := range choice.Message.Annotations {
			if ann.URLCitation != nil && ann.URLCitation.URL != "" {
				title := ann.URLCitation.Title
				if title == "" {
					title = ann.URLCitation.URL
				}
				citations = append(citations, PlaygroundWebSearchCitation{
					URL:   ann.URLCitation.URL,
					Title: title,
				})
			}
		}
		if len(citations) > 0 && onCitations != nil {
			onCitations(citations)
		}
		var calls []playgroundToolCall
		for _, tc := range choice.Message.ToolCalls {
			if tc.Function.Name != "" {
				calls = append(calls, tc)
			}
		}
		return &playgroundChatRoundResult{
			Content:      content,
			Reasoning:    reasoning,
			ToolCalls:    calls,
			FinishReason: choice.FinishReason,
		}, nil
	}

	indices := make([]int, 0, len(toolAcc))
	for idx := range toolAcc {
		indices = append(indices, idx)
	}
	sort.Ints(indices)
	toolCalls := make([]playgroundToolCall, 0, len(indices))
	for _, idx := range indices {
		tc := toolAcc[idx]
		if tc.Function.Name != "" {
			toolCalls = append(toolCalls, *tc)
		}
	}

	if streamErr != nil && contentBuf.Len() == 0 && reasoningBuf.Len() == 0 && len(toolCalls) == 0 {
		return nil, streamErr
	}

	return &playgroundChatRoundResult{
		Content:      contentBuf.String(),
		Reasoning:    reasoningBuf.String(),
		ToolCalls:    toolCalls,
		FinishReason: finishReason,
	}, nil
}

func (defaultPlaygroundCaller) GenerateImage(ctx context.Context, auth playgroundAuthSnapshot, payload map[string]any) ([]PlaygroundGeneratedImage, error) {
	bodyBytes, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	req, err := buildInternalPlaygroundRequest(ctx, auth, "/pg/images/generations", bodyBytes)
	if err != nil {
		return nil, err
	}
	writer := newPlaygroundSSEInterceptWriter(nil)
	getPlaygroundAsyncEngine().ServeHTTP(writer, req)
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	if writer.status == 0 {
		writer.status = http.StatusOK
	}
	if writer.status >= http.StatusBadRequest {
		return nil, parseGatewayErrorResponse(writer.status, writer.nonStreamBody.Bytes())
	}
	var body struct {
		Data []struct {
			URL           string `json:"url"`
			B64JSON       string `json:"b64_json"`
			RevisedPrompt string `json:"revised_prompt"`
		} `json:"data"`
		Error *struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.Unmarshal(writer.nonStreamBody.Bytes(), &body); err != nil {
		return nil, err
	}
	if body.Error != nil && body.Error.Message != "" {
		return nil, errors.New(body.Error.Message)
	}
	images := make([]PlaygroundGeneratedImage, 0, len(body.Data))
	for _, item := range body.Data {
		if item.URL != "" {
			images = append(images, PlaygroundGeneratedImage{URL: item.URL, RevisedPrompt: item.RevisedPrompt})
		} else if item.B64JSON != "" {
			images = append(images, PlaygroundGeneratedImage{
				URL:           "data:image/png;base64," + item.B64JSON,
				RevisedPrompt: item.RevisedPrompt,
			})
		}
	}
	if len(images) == 0 {
		return nil, errors.New("No image returned by model")
	}
	return images, nil
}

func normalizePlaygroundVideoStatus(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "completed", "success", "succeeded", "done":
		return "completed"
	case "failed", "failure", "error", "cancelled":
		return "failed"
	case "in_progress", "processing", "running":
		return "generating"
	default:
		return "queued"
	}
}

func extractPlaygroundVideoTask(raw map[string]any) *playgroundVideoNormalized {
	inner := raw
	if d, ok := raw["data"].(map[string]any); ok && d != nil {
		inner = d
	}
	strField := func(m map[string]any, keys ...string) string {
		for _, k := range keys {
			if v, ok := m[k]; ok && v != nil {
				if s, ok := v.(string); ok && strings.TrimSpace(s) != "" {
					return strings.TrimSpace(s)
				}
			}
		}
		return ""
	}
	taskID := strField(inner, "id", "task_id")
	if taskID == "" {
		taskID = strField(raw, "id", "task_id")
	}
	rawStatus := strField(inner, "status")
	if rawStatus == "" {
		rawStatus = strField(raw, "status")
	}
	status := normalizePlaygroundVideoStatus(rawStatus)
	progress := inner["progress"]
	if progress == nil {
		progress = raw["progress"]
	}

	nestedData, _ := inner["data"].(map[string]any)
	videoURL := strField(inner, "video_url", "url", "content_url")
	if videoURL == "" && nestedData != nil {
		videoURL = strField(nestedData, "video_url", "url", "output")
	}
	if videoURL == "" {
		videoURL = strField(raw, "video_url", "url")
	}
	if videoURL == "" && status == "completed" && taskID != "" {
		videoURL = fmt.Sprintf("/pg/videos/%s/content", url.PathEscape(taskID))
	}

	errMsg := ""
	for _, candidate := range []any{inner["error"], raw["error"], inner["fail_reason"], raw["fail_reason"]} {
		if candidate == nil {
			continue
		}
		if s, ok := candidate.(string); ok && strings.TrimSpace(s) != "" {
			errMsg = strings.TrimSpace(s)
			break
		}
		if obj, ok := candidate.(map[string]any); ok {
			if m := strField(obj, "message", "code"); m != "" {
				errMsg = m
				break
			}
		}
	}

	seconds := 0
	switch v := inner["seconds"].(type) {
	case float64:
		if v > 0 {
			seconds = int(v)
		}
	case string:
		if n, err := strconv.Atoi(strings.TrimSpace(v)); err == nil && n > 0 {
			seconds = n
		}
	}

	return &playgroundVideoNormalized{
		TaskID:   taskID,
		Status:   status,
		Progress: progress,
		VideoURL: videoURL,
		Error:    errMsg,
		Seconds:  seconds,
		Size:     strField(inner, "size"),
	}
}

func (defaultPlaygroundCaller) SubmitVideo(ctx context.Context, auth playgroundAuthSnapshot, payload map[string]any) (*playgroundVideoNormalized, error) {
	bodyBytes, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	req, err := buildInternalPlaygroundRequest(ctx, auth, "/pg/videos", bodyBytes)
	if err != nil {
		return nil, err
	}
	writer := newPlaygroundSSEInterceptWriter(nil)
	getPlaygroundAsyncEngine().ServeHTTP(writer, req)
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	if writer.status == 0 {
		writer.status = http.StatusOK
	}
	if writer.status >= http.StatusBadRequest {
		return nil, parseGatewayErrorResponse(writer.status, writer.nonStreamBody.Bytes())
	}
	var raw map[string]any
	if err := json.Unmarshal(writer.nonStreamBody.Bytes(), &raw); err != nil {
		return nil, err
	}
	if errObj, ok := raw["error"].(map[string]any); ok {
		if msg, _ := errObj["message"].(string); strings.TrimSpace(msg) != "" {
			return nil, errors.New(strings.TrimSpace(msg))
		}
	}
	normalized := extractPlaygroundVideoTask(raw)
	if normalized.TaskID == "" && normalized.Status != "completed" {
		if normalized.Error != "" {
			return nil, errors.New(normalized.Error)
		}
		return nil, errors.New("Video task submission failed")
	}
	return normalized, nil
}

func (defaultPlaygroundCaller) WebSearch(ctx context.Context, query string, maxResults int) (string, []PlaygroundWebSearchItem, error) {
	searchCtx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()
	return executePlaygroundWebSearch(searchCtx, query, maxResults)
}

type playgroundActiveRun struct {
	runID               string
	conversationID      string
	userID              int
	assistantMessageKey string
	model               string
	group               string

	ctx           context.Context
	cancel        context.CancelFunc
	stopRequested atomic.Bool
	done          chan struct{}

	mu           sync.Mutex
	messages     []PlaygroundMessage
	status       string
	errorMessage string
	errorCode    string
	subs         map[chan playgroundSSEEvent]struct{}
	lastFlushAt  time.Time
}

func (r *playgroundActiveRun) isRunning() bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.status == model.PlaygroundRunStatusRunning
}

func (r *playgroundActiveRun) getStatus() string {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.status
}

func (r *playgroundActiveRun) targetMessageLocked() *PlaygroundMessage {
	for i := len(r.messages) - 1; i >= 0; i-- {
		if r.messages[i].Key == r.assistantMessageKey {
			return &r.messages[i]
		}
	}
	for i := len(r.messages) - 1; i >= 0; i-- {
		if r.messages[i].From == "assistant" {
			return &r.messages[i]
		}
	}
	return nil
}

func (r *playgroundActiveRun) broadcastLocked(ev playgroundSSEEvent) {
	for ch := range r.subs {
		select {
		case ch <- ev:
		default:
			// Slow subscriber: drop delta or overwrite with terminal event cleanly.
			if ev.Event == "done" {
				select {
				case <-ch:
				default:
				}
				select {
				case ch <- ev:
				default:
				}
			}
		}
	}
}

func (r *playgroundActiveRun) persistSnapshot(force bool, nextActiveRunID string, nextRunStatus string) {
	r.mu.Lock()
	now := time.Now()
	if !force && now.Sub(r.lastFlushAt) < playgroundRunPersistInterval {
		r.mu.Unlock()
		return
	}
	r.lastFlushAt = now
	encoded := encodeMessagesJSON(r.messages)
	msgCount := len(r.messages)
	r.mu.Unlock()

	if model.DB == nil {
		return
	}
	_ = model.UpdatePlaygroundConversationRunSnapshot(
		r.userID,
		r.conversationID,
		r.runID,
		encoded,
		msgCount,
		nextActiveRunID,
		nextRunStatus,
		0, // preserve conversation sort order while streaming chunks arrive
	)
}

type playgroundRunManager struct {
	mu       sync.RWMutex
	runs     map[string]*playgroundActiveRun
	convRuns map[string]string
	caller   playgroundInternalCaller
}

var defaultPlaygroundRunManager = newPlaygroundRunManager(defaultPlaygroundCaller{})

func newPlaygroundRunManager(caller playgroundInternalCaller) *playgroundRunManager {
	return &playgroundRunManager{
		runs:     make(map[string]*playgroundActiveRun),
		convRuns: make(map[string]string),
		caller:   caller,
	}
}

func (m *playgroundRunManager) getActiveRunByConversation(userID int, convID string) *playgroundActiveRun {
	m.mu.RLock()
	runID := m.convRuns[convID]
	run := m.runs[runID]
	m.mu.RUnlock()
	if run == nil || run.userID != userID {
		return nil
	}
	return run
}

func (m *playgroundRunManager) subscribe(userID int, convID string, runID string) (playgroundRunSnapshot, chan playgroundSSEEvent, func(), bool) {
	m.mu.RLock()
	run := m.runs[runID]
	m.mu.RUnlock()
	if run == nil || run.userID != userID || run.conversationID != convID {
		return playgroundRunSnapshot{}, nil, nil, false
	}

	ch := make(chan playgroundSSEEvent, playgroundSubscriberChannelDepth)
	run.mu.Lock()
	var msgCopy *PlaygroundMessage
	if target := run.targetMessageLocked(); target != nil {
		cloned := clonePlaygroundMessage(*target)
		msgCopy = &cloned
	}
	snap := playgroundRunSnapshot{
		Status:       run.status,
		ErrorMessage: run.errorMessage,
		ErrorCode:    run.errorCode,
		Message:      msgCopy,
	}
	if run.status == model.PlaygroundRunStatusRunning {
		run.subs[ch] = struct{}{}
	}
	run.mu.Unlock()

	unsub := func() {
		run.mu.Lock()
		delete(run.subs, ch)
		run.mu.Unlock()
	}
	return snap, ch, unsub, true
}

func (m *playgroundRunManager) stopRun(userID int, convID string, runID string) bool {
	m.mu.RLock()
	run := m.runs[runID]
	m.mu.RUnlock()
	if run == nil || run.userID != userID || run.conversationID != convID {
		return false
	}
	run.stopRequested.Store(true)
	run.cancel()
	// Wait briefly for the worker to persist the stopped partial output cleanly.
	select {
	case <-run.done:
	case <-time.After(3 * time.Second):
	}
	return true
}

func (m *playgroundRunManager) stopByConversation(userID int, convID string) {
	run := m.getActiveRunByConversation(userID, convID)
	if run == nil {
		return
	}
	run.stopRequested.Store(true)
	run.cancel()
	select {
	case <-run.done:
	case <-time.After(2 * time.Second):
	}
}

func (m *playgroundRunManager) startRun(spec playgroundRunSpec) *playgroundActiveRun {
	ctx, cancel := context.WithTimeout(context.Background(), playgroundRunTimeout)
	run := &playgroundActiveRun{
		runID:               spec.RunID,
		conversationID:      spec.ConversationID,
		userID:              spec.Auth.UserID,
		assistantMessageKey: spec.AssistantMessageKey,
		model:               spec.Model,
		group:               spec.Group,
		ctx:                 ctx,
		cancel:              cancel,
		done:                make(chan struct{}),
		messages:            spec.Messages,
		status:              model.PlaygroundRunStatusRunning,
		subs:                make(map[chan playgroundSSEEvent]struct{}),
		lastFlushAt:         time.Now(),
	}

	m.mu.Lock()
	m.runs[spec.RunID] = run
	m.convRuns[spec.ConversationID] = spec.RunID
	m.mu.Unlock()

	go m.executeRun(run, spec)
	return run
}

func (m *playgroundRunManager) shutdownAll(timeout time.Duration) {
	m.mu.RLock()
	active := make([]*playgroundActiveRun, 0, len(m.runs))
	for _, r := range m.runs {
		if r.isRunning() {
			active = append(active, r)
		}
	}
	m.mu.RUnlock()

	for _, r := range active {
		r.stopRequested.Store(true)
		r.cancel()
	}
	if len(active) == 0 {
		return
	}
	deadline := time.NewTimer(timeout)
	defer deadline.Stop()
	for _, r := range active {
		select {
		case <-r.done:
		case <-deadline.C:
			return
		}
	}
}

func (m *playgroundRunManager) executeRun(run *playgroundActiveRun, spec playgroundRunSpec) {
	defer func() {
		if rec := recover(); rec != nil {
			common.SysError(fmt.Sprintf("playground async run %s panic: %v", run.runID, rec))
			m.finishRun(run, model.PlaygroundRunStatusFailed, "Internal server error", "panic")
		}
		run.cancel()
		close(run.done)
		// Keep completed snapshot in memory briefly so late SSE subscribers still receive it smoothly.
		time.AfterFunc(playgroundRunCompletedRetainTTL, func() {
			m.mu.Lock()
			delete(m.runs, run.runID)
			if m.convRuns[run.conversationID] == run.runID {
				delete(m.convRuns, run.conversationID)
			}
			m.mu.Unlock()
		})
	}()

	// Periodic heartbeat so stale-run recovery never mistakes an active long run for a crashed one.
	hbStop := make(chan struct{})
	go func() {
		ticker := time.NewTicker(playgroundRunHeartbeatInterval)
		defer ticker.Stop()
		for {
			select {
			case <-hbStop:
				return
			case <-ticker.C:
				_ = model.TouchPlaygroundRunHeartbeat(run.runID, time.Now().UnixMilli())
			}
		}
	}()
	defer close(hbStop)

	var extraMessages []playgroundChatMessagePayload
	mediaCallsExecuted := 0

	for round := 0; round < playgroundMaxToolRounds; round++ {
		if run.ctx.Err() != nil {
			break
		}
		payload := buildPlaygroundChatPayload(spec, extraMessages, round >= playgroundMaxToolRounds-1, mediaCallsExecuted >= playgroundMaxMediaToolCalls)

		roundRes, err := m.caller.StreamChat(
			run.ctx,
			spec.Auth,
			payload,
			func(chunkType, text string) {
				if text == "" {
					return
				}
				run.mu.Lock()
				if msg := run.targetMessageLocked(); msg != nil {
					applyPlaygroundStreamChunk(msg, chunkType, text)
				}
				run.broadcastLocked(playgroundSSEEvent{
					Event: "delta",
					Data: gin.H{
						"runId":          run.runID,
						"conversationId": run.conversationID,
						"messageKey":     run.assistantMessageKey,
						"type":           chunkType,
						"chunk":          text,
					},
				})
				run.mu.Unlock()
				run.persistSnapshot(false, run.runID, model.PlaygroundRunStatusRunning)
			},
			func(incoming []PlaygroundWebSearchCitation) {
				if len(incoming) == 0 {
					return
				}
				run.mu.Lock()
				if msg := run.targetMessageLocked(); msg != nil {
					if msg.WebSearch == nil {
						msg.WebSearch = &PlaygroundWebSearchTrace{Calls: []PlaygroundWebSearchCall{}, Citations: []PlaygroundWebSearchCitation{}}
					}
					msg.WebSearch.Citations = mergePlaygroundCitations(msg.WebSearch.Citations, incoming)
					cloned := clonePlaygroundMessage(*msg)
					run.broadcastLocked(playgroundSSEEvent{
						Event: "message",
						Data: gin.H{
							"runId":          run.runID,
							"conversationId": run.conversationID,
							"status":         model.PlaygroundRunStatusRunning,
							"message":        &cloned,
						},
					})
				}
				run.mu.Unlock()
				run.persistSnapshot(false, run.runID, model.PlaygroundRunStatusRunning)
			},
		)

		if err != nil {
			if run.stopRequested.Load() || errors.Is(err, context.Canceled) {
				m.finishRun(run, model.PlaygroundRunStatusCancelled, "", "")
				return
			}
			errMsg := err.Error()
			errCode := ""
			var runErr *playgroundRunError
			if errors.As(err, &runErr) {
				errMsg = runErr.Message
				errCode = runErr.ErrorCode
			} else if errors.Is(err, context.DeadlineExceeded) {
				errMsg = "Request timed out"
				errCode = "timeout"
			}
			m.finishRun(run, model.PlaygroundRunStatusFailed, errMsg, errCode)
			return
		}

		if run.stopRequested.Load() || run.ctx.Err() != nil {
			m.finishRun(run, model.PlaygroundRunStatusCancelled, "", "")
			return
		}

		if len(roundRes.ToolCalls) == 0 {
			break
		}

		var assistantContent any = nil
		if roundRes.Content != "" {
			assistantContent = roundRes.Content
		}
		extraMessages = append(extraMessages, playgroundChatMessagePayload{
			Role:      "assistant",
			Content:   assistantContent,
			ToolCalls: roundRes.ToolCalls,
		})

		for _, call := range roundRes.ToolCalls {
			if run.stopRequested.Load() || run.ctx.Err() != nil {
				m.finishRun(run, model.PlaygroundRunStatusCancelled, "", "")
				return
			}
			if call.Function.Name == "generate_image" || call.Function.Name == "generate_video" {
				mediaCallsExecuted++
			}
			toolOutput := m.executeSkillTool(run, spec, call)
			outBytes, _ := json.Marshal(toolOutput)
			extraMessages = append(extraMessages, playgroundChatMessagePayload{
				Role:       "tool",
				ToolCallID: call.ID,
				Name:       call.Function.Name,
				Content:    string(outBytes),
			})
		}

		if strings.TrimSpace(roundRes.Content) != "" {
			run.mu.Lock()
			if msg := run.targetMessageLocked(); msg != nil {
				applyPlaygroundStreamChunk(msg, "content", "\n\n")
			}
			run.broadcastLocked(playgroundSSEEvent{
				Event: "delta",
				Data: gin.H{
					"runId":          run.runID,
					"conversationId": run.conversationID,
					"messageKey":     run.assistantMessageKey,
					"type":           "content",
					"chunk":          "\n\n",
				},
			})
			run.mu.Unlock()
		}
		run.persistSnapshot(true, run.runID, model.PlaygroundRunStatusRunning)
	}

	if run.stopRequested.Load() {
		m.finishRun(run, model.PlaygroundRunStatusCancelled, "", "")
		return
	}
	m.finishRun(run, model.PlaygroundRunStatusCompleted, "", "")
}

func (m *playgroundRunManager) patchAssistantAndBroadcast(run *playgroundActiveRun, patch func(*PlaygroundMessage), forcePersist bool) {
	run.mu.Lock()
	if msg := run.targetMessageLocked(); msg != nil {
		patch(msg)
		cloned := clonePlaygroundMessage(*msg)
		run.broadcastLocked(playgroundSSEEvent{
			Event: "message",
			Data: gin.H{
				"runId":          run.runID,
				"conversationId": run.conversationID,
				"status":         model.PlaygroundRunStatusRunning,
				"message":        &cloned,
			},
		})
	}
	run.mu.Unlock()
	run.persistSnapshot(forcePersist, run.runID, model.PlaygroundRunStatusRunning)
}

func (m *playgroundRunManager) executeSkillTool(run *playgroundActiveRun, spec playgroundRunSpec, call playgroundToolCall) map[string]any {
	args := map[string]any{}
	if strings.TrimSpace(call.Function.Arguments) != "" {
		_ = json.Unmarshal([]byte(call.Function.Arguments), &args)
	}
	name := call.Function.Name

	switch name {
	case "web_search":
		query := strings.TrimSpace(fmt.Sprint(args["query"]))
		if query == "" || query == "<nil>" {
			return map[string]any{"error": "query is required"}
		}
		searchCallID := call.ID
		if searchCallID == "" {
			searchCallID = "srch_" + common.GetRandomString(8)
		}
		m.patchAssistantAndBroadcast(run, func(msg *PlaygroundMessage) {
			if msg.WebSearch == nil {
				msg.WebSearch = &PlaygroundWebSearchTrace{Calls: []PlaygroundWebSearchCall{}, Citations: []PlaygroundWebSearchCitation{}}
			}
			msg.ActiveToolHint = "Searching the web..."
			msg.WebSearch.Calls = append(msg.WebSearch.Calls, PlaygroundWebSearchCall{
				ID:     searchCallID,
				Query:  query,
				Status: "searching",
			})
		}, true)

		provider, results, err := m.caller.WebSearch(run.ctx, query, 5)
		if err != nil && len(results) == 0 {
			errMsg := err.Error()
			m.patchAssistantAndBroadcast(run, func(msg *PlaygroundMessage) {
				msg.ActiveToolHint = ""
				if msg.WebSearch != nil {
					for i := range msg.WebSearch.Calls {
						if msg.WebSearch.Calls[i].ID == searchCallID {
							msg.WebSearch.Calls[i].Status = "failed"
							msg.WebSearch.Calls[i].Error = errMsg
						}
					}
				}
			}, true)
			return map[string]any{"error": errMsg}
		}

		citations := make([]PlaygroundWebSearchCitation, 0, len(results))
		formatted := make([]map[string]any, 0, len(results))
		for i, r := range results {
			citations = append(citations, PlaygroundWebSearchCitation{
				Title:   r.Title,
				URL:     r.URL,
				Snippet: r.Snippet,
				Domain:  r.Domain,
			})
			formatted = append(formatted, map[string]any{
				"index":   i + 1,
				"title":   r.Title,
				"url":     r.URL,
				"domain":  r.Domain,
				"snippet": r.Snippet,
			})
		}
		m.patchAssistantAndBroadcast(run, func(msg *PlaygroundMessage) {
			msg.ActiveToolHint = ""
			if msg.WebSearch == nil {
				msg.WebSearch = &PlaygroundWebSearchTrace{Calls: []PlaygroundWebSearchCall{}, Citations: []PlaygroundWebSearchCitation{}}
			}
			for i := range msg.WebSearch.Calls {
				if msg.WebSearch.Calls[i].ID == searchCallID {
					msg.WebSearch.Calls[i].Status = "completed"
					msg.WebSearch.Calls[i].Provider = provider
				}
			}
			msg.WebSearch.Citations = mergePlaygroundCitations(msg.WebSearch.Citations, citations)
		}, true)
		return map[string]any{
			"query":    query,
			"provider": provider,
			"results":  formatted,
		}

	case "generate_image":
		if spec.Skills == nil || spec.Skills.Image == nil || strings.TrimSpace(spec.Skills.Image.Model) == "" {
			return map[string]any{"error": "Image generation skill is not enabled"}
		}
		prompt := strings.TrimSpace(fmt.Sprint(args["prompt"]))
		if prompt == "" || prompt == "<nil>" {
			return map[string]any{"error": "prompt is required"}
		}
		size := "1024x1024"
		if s, ok := args["size"].(string); ok && strings.TrimSpace(s) != "" {
			size = strings.TrimSpace(s)
		}
		useRef, _ := args["reference_image"].(bool)
		var refImages []string
		if useRef {
			refImages = collectPlaygroundReferenceImages(spec.Messages)
		}
		skillModel := strings.TrimSpace(spec.Skills.Image.Model)
		skillGroup := strings.TrimSpace(spec.Skills.Image.Group)
		if skillGroup == "" {
			skillGroup = spec.Group
		}
		mediaID := "img_" + common.GetRandomString(10)
		startedAt := time.Now().UnixMilli()
		initial := PlaygroundMediaItem{
			ID:        mediaID,
			Kind:      "image",
			Model:     skillModel,
			Group:     skillGroup,
			Prompt:    prompt,
			Status:    "generating",
			Size:      size,
			Outputs:   []string{},
			CreatedAt: startedAt,
		}
		m.patchAssistantAndBroadcast(run, func(msg *PlaygroundMessage) {
			msg.ActiveToolHint = fmt.Sprintf("Generating image with %s...", skillModel)
			msg.MediaItems = append(msg.MediaItems, initial)
		}, true)

		reqPayload := map[string]any{
			"model":  skillModel,
			"group":  skillGroup,
			"prompt": prompt,
			"size":   size,
			"n":      1,
		}
		if len(refImages) > 0 {
			reqPayload["image"] = refImages[0]
			reqPayload["images"] = refImages
		}

		images, err := m.caller.GenerateImage(run.ctx, spec.Auth, reqPayload)
		elapsed := time.Now().UnixMilli() - startedAt
		if err != nil {
			errMsg := err.Error()
			m.patchAssistantAndBroadcast(run, func(msg *PlaygroundMessage) {
				msg.ActiveToolHint = ""
				for i := range msg.MediaItems {
					if msg.MediaItems[i].ID == mediaID {
						msg.MediaItems[i].Status = "failed"
						msg.MediaItems[i].Error = errMsg
						msg.MediaItems[i].ElapsedMs = &elapsed
					}
				}
			}, true)
			return map[string]any{"status": "failed", "error": errMsg}
		}
		urls := make([]string, 0, len(images))
		for _, img := range images {
			urls = append(urls, img.URL)
		}
		m.patchAssistantAndBroadcast(run, func(msg *PlaygroundMessage) {
			msg.ActiveToolHint = ""
			for i := range msg.MediaItems {
				if msg.MediaItems[i].ID == mediaID {
					msg.MediaItems[i].Status = "completed"
					msg.MediaItems[i].Outputs = urls
					msg.MediaItems[i].ElapsedMs = &elapsed
				}
			}
		}, true)
		return map[string]any{
			"id":      mediaID,
			"kind":    "image",
			"model":   skillModel,
			"status":  "completed",
			"count":   len(images),
			"message": "Image has been generated and rendered in the chat card. Summarize briefly without inventing URLs.",
		}

	case "generate_video":
		if spec.Skills == nil || spec.Skills.Video == nil || strings.TrimSpace(spec.Skills.Video.Model) == "" {
			return map[string]any{"error": "Video generation skill is not enabled"}
		}
		prompt := strings.TrimSpace(fmt.Sprint(args["prompt"]))
		if prompt == "" || prompt == "<nil>" {
			return map[string]any{"error": "prompt is required"}
		}
		seconds := 5
		if s, ok := args["seconds"].(float64); ok && s > 0 {
			seconds = int(s)
		}
		size, _ := args["size"].(string)
		useRef, _ := args["reference_image"].(bool)
		var refImages []string
		if useRef {
			refImages = collectPlaygroundReferenceImages(spec.Messages)
		}
		skillModel := strings.TrimSpace(spec.Skills.Video.Model)
		skillGroup := strings.TrimSpace(spec.Skills.Video.Group)
		if skillGroup == "" {
			skillGroup = spec.Group
		}
		mediaID := "vid_" + common.GetRandomString(10)
		startedAt := time.Now().UnixMilli()
		initial := PlaygroundMediaItem{
			ID:        mediaID,
			Kind:      "video",
			Model:     skillModel,
			Group:     skillGroup,
			Prompt:    prompt,
			Status:    "generating",
			Seconds:   seconds,
			Size:      size,
			Outputs:   []string{},
			CreatedAt: startedAt,
		}
		m.patchAssistantAndBroadcast(run, func(msg *PlaygroundMessage) {
			msg.ActiveToolHint = fmt.Sprintf("Submitting video to %s...", skillModel)
			msg.MediaItems = append(msg.MediaItems, initial)
		}, true)

		reqPayload := map[string]any{
			"model":    skillModel,
			"group":    skillGroup,
			"prompt":   prompt,
			"seconds":  strconv.Itoa(seconds),
			"duration": seconds,
		}
		if strings.TrimSpace(size) != "" {
			reqPayload["size"] = strings.TrimSpace(size)
		}
		if len(refImages) > 0 {
			reqPayload["input_reference"] = refImages[0]
			reqPayload["image"] = refImages[0]
		}

		submitted, err := m.caller.SubmitVideo(run.ctx, spec.Auth, reqPayload)
		elapsed := time.Now().UnixMilli() - startedAt
		if err != nil {
			errMsg := err.Error()
			m.patchAssistantAndBroadcast(run, func(msg *PlaygroundMessage) {
				msg.ActiveToolHint = ""
				for i := range msg.MediaItems {
					if msg.MediaItems[i].ID == mediaID {
						msg.MediaItems[i].Status = "failed"
						msg.MediaItems[i].Error = errMsg
						msg.MediaItems[i].ElapsedMs = &elapsed
					}
				}
			}, true)
			return map[string]any{"status": "failed", "error": errMsg}
		}

		outputs := []string{}
		if submitted.VideoURL != "" {
			outputs = []string{submitted.VideoURL}
		}
		m.patchAssistantAndBroadcast(run, func(msg *PlaygroundMessage) {
			msg.ActiveToolHint = ""
			for i := range msg.MediaItems {
				if msg.MediaItems[i].ID == mediaID {
					msg.MediaItems[i].TaskID = submitted.TaskID
					msg.MediaItems[i].Status = submitted.Status
					msg.MediaItems[i].Progress = submitted.Progress
					msg.MediaItems[i].Outputs = outputs
					msg.MediaItems[i].Error = submitted.Error
					if submitted.Seconds > 0 {
						msg.MediaItems[i].Seconds = submitted.Seconds
					}
					if submitted.Size != "" {
						msg.MediaItems[i].Size = submitted.Size
					}
					if submitted.Status == "completed" {
						msg.MediaItems[i].ElapsedMs = &elapsed
					}
				}
			}
		}, true)

		msgText := "Video task has been submitted and the chat card is polling automatically until ready. Inform the user briefly and do not resubmit."
		if submitted.Status == "completed" {
			msgText = "Video is ready and displayed in the chat card."
		}
		return map[string]any{
			"id":      mediaID,
			"task_id": submitted.TaskID,
			"kind":    "video",
			"model":   skillModel,
			"status":  submitted.Status,
			"message": msgText,
		}
	default:
		return map[string]any{"error": fmt.Sprintf("Unknown tool: %s", name)}
	}
}

func (m *playgroundRunManager) finishRun(run *playgroundActiveRun, finalStatus string, errMsg string, errCode string) {
	now := time.Now().UnixMilli()
	run.mu.Lock()
	if run.status != model.PlaygroundRunStatusRunning {
		run.mu.Unlock()
		return
	}
	run.status = finalStatus
	run.errorMessage = errMsg
	run.errorCode = errCode

	var finalMsgCopy *PlaygroundMessage
	if msg := run.targetMessageLocked(); msg != nil {
		msg.ActiveToolHint = ""
		switch finalStatus {
		case model.PlaygroundRunStatusFailed:
			if strings.TrimSpace(errMsg) == "" {
				errMsg = "Request error occurred"
			}
			applyPlaygroundAssistantError(msg, errMsg, errCode, now)
		default:
			completePlaygroundAssistantMessage(msg, now)
		}
		cloned := clonePlaygroundMessage(*msg)
		finalMsgCopy = &cloned
	}

	encoded := encodeMessagesJSON(run.messages)
	msgCount := len(run.messages)

	// Broadcast terminal message + done event to all live subscribers, then close them.
	if finalMsgCopy != nil {
		run.broadcastLocked(playgroundSSEEvent{
			Event: "message",
			Data: gin.H{
				"runId":          run.runID,
				"conversationId": run.conversationID,
				"status":         finalStatus,
				"message":        finalMsgCopy,
			},
		})
	}
	run.broadcastLocked(playgroundSSEEvent{
		Event: "done",
		Data: gin.H{
			"runId":          run.runID,
			"conversationId": run.conversationID,
			"status":         finalStatus,
			"error":          errMsg,
			"errorCode":      errCode,
			"message":        finalMsgCopy,
		},
	})
	for ch := range run.subs {
		close(ch)
		delete(run.subs, ch)
	}
	run.mu.Unlock()

	if model.DB != nil {
		_ = model.UpdatePlaygroundConversationRunSnapshot(
			run.userID,
			run.conversationID,
			run.runID,
			encoded,
			msgCount,
			"",
			finalStatus,
			0,
		)
		_ = model.UpdatePlaygroundRunStatus(run.runID, finalStatus, errMsg, errCode, now, now)
	}
}

// StartPlaygroundCleanupTask marks abandoned runs (e.g. from a prior server crash)
// on startup and periodically cleans up runs whose heartbeats expired.
func StartPlaygroundCleanupTask() {
	go func() {
		_ = model.CleanupStalePlaygroundRuns(time.Now().Add(-playgroundRunStaleThreshold).UnixMilli())
		ticker := time.NewTicker(5 * time.Minute)
		defer ticker.Stop()
		for range ticker.C {
			_ = model.CleanupStalePlaygroundRuns(time.Now().Add(-playgroundRunStaleThreshold).UnixMilli())
		}
	}()
}

// ShutdownPlaygroundRuns gracefully stops active in-memory runs and flushes partial results.
func ShutdownPlaygroundRuns() {
	defaultPlaygroundRunManager.shutdownAll(5 * time.Second)
}

// --- Message & payload helpers (aligned 1:1 with frontend playground lib) ---

func getPlaygroundMessageContent(m *PlaygroundMessage) string {
	if m == nil || len(m.Versions) == 0 {
		return ""
	}
	return m.Versions[0].Content
}

func setPlaygroundMessageContent(m *PlaygroundMessage, content string) {
	if len(m.Versions) == 0 {
		m.Versions = []PlaygroundMessageVersion{{ID: "ver_" + common.GetRandomString(10), Content: content}}
		return
	}
	m.Versions[0].Content = content
}

func parsePlaygroundThinkTags(content string) (visible string, reasoning string, hasUnclosed bool) {
	if !strings.Contains(content, "<think>") {
		return content, "", false
	}
	var visibleParts []string
	var reasoningParts []string
	pos := 0
	for {
		openIdx := strings.Index(content[pos:], "<think>")
		if openIdx < 0 {
			if pos < len(content) {
				visibleParts = append(visibleParts, content[pos:])
			}
			break
		}
		openPos := pos + openIdx
		if openPos > pos {
			visibleParts = append(visibleParts, content[pos:openPos])
		}
		closeIdx := strings.Index(content[openPos+7:], "</think>")
		if closeIdx < 0 {
			reasoningParts = append(reasoningParts, content[openPos+7:])
			hasUnclosed = true
			break
		}
		closePos := openPos + 7 + closeIdx
		reasoningParts = append(reasoningParts, content[openPos+7:closePos])
		pos = closePos + 8
	}
	return strings.TrimSpace(strings.Join(visibleParts, "")), strings.TrimSpace(strings.Join(reasoningParts, "\n\n")), hasUnclosed
}

func applyPlaygroundStreamChunk(msg *PlaygroundMessage, chunkType string, chunk string) {
	if msg.Status == "error" || chunk == "" {
		return
	}
	now := time.Now().UnixMilli()
	if chunkType == "reasoning" {
		if msg.Reasoning == nil {
			msg.Reasoning = &PlaygroundMessageReasoning{
				StartedAt: &now,
			}
		} else if msg.Reasoning.StartedAt == nil {
			msg.Reasoning.StartedAt = &now
		}
		msg.Reasoning.Content += chunk
		t := true
		msg.IsReasoningStreaming = &t
		msg.Status = "streaming"
		return
	}

	fullContent := getPlaygroundMessageContent(msg) + chunk
	setPlaygroundMessageContent(msg, fullContent)
	if msg.Reasoning == nil && !strings.Contains(fullContent, "<think>") {
		f := false
		msg.IsReasoningStreaming = &f
	} else {
		_, parsedReasoning, unclosed := parsePlaygroundThinkTags(fullContent)
		if parsedReasoning != "" {
			if msg.Reasoning == nil {
				msg.Reasoning = &PlaygroundMessageReasoning{StartedAt: &now}
			} else if msg.Reasoning.StartedAt == nil {
				msg.Reasoning.StartedAt = &now
			}
			msg.Reasoning.Content = parsedReasoning
		}
		msg.IsReasoningStreaming = &unclosed
		if !unclosed {
			completePlaygroundReasoningTiming(msg, now)
		}
	}
	msg.Status = "streaming"
}

func completePlaygroundReasoningTiming(msg *PlaygroundMessage, completedAt int64) {
	if msg.Reasoning == nil || msg.Reasoning.DurationMs != nil {
		return
	}
	startedAt := completedAt
	if msg.Reasoning.StartedAt != nil {
		startedAt = *msg.Reasoning.StartedAt
	} else if msg.StartedAt != nil {
		startedAt = *msg.StartedAt
	}
	durationMs := completedAt - startedAt
	if durationMs < 0 {
		durationMs = 0
	}
	msg.Reasoning.StartedAt = &startedAt
	msg.Reasoning.CompletedAt = &completedAt
	msg.Reasoning.DurationMs = &durationMs
	msg.Reasoning.Duration = int64(math.Ceil(float64(durationMs) / 1000.0))
	t := true
	msg.IsReasoningComplete = &t
}

func completePlaygroundAssistantMessage(msg *PlaygroundMessage, completedAt int64) {
	rawContent := getPlaygroundMessageContent(msg)
	visibleContent := rawContent
	var thinkReasoning string
	if strings.Contains(rawContent, "<think>") {
		visibleContent, thinkReasoning, _ = parsePlaygroundThinkTags(rawContent)
	}
	setPlaygroundMessageContent(msg, visibleContent)

	finalReasoning := ""
	if msg.Reasoning != nil && msg.Reasoning.Content != "" {
		finalReasoning = msg.Reasoning.Content
	} else if thinkReasoning != "" {
		finalReasoning = thinkReasoning
	}
	if finalReasoning != "" {
		if msg.Reasoning == nil {
			msg.Reasoning = &PlaygroundMessageReasoning{StartedAt: msg.StartedAt}
		}
		msg.Reasoning.Content = finalReasoning
		completePlaygroundReasoningTiming(msg, completedAt)
	} else {
		msg.Reasoning = nil
	}

	f := false
	t := true
	msg.IsReasoningStreaming = &f
	msg.IsContentComplete = &t
	msg.Status = "complete"
	startedAt := completedAt
	if msg.StartedAt != nil {
		startedAt = *msg.StartedAt
	} else if msg.CreatedAt != nil {
		startedAt = *msg.CreatedAt
	}
	durationMs := completedAt - startedAt
	if durationMs < 0 {
		durationMs = 0
	}
	msg.StartedAt = &startedAt
	msg.CompletedAt = &completedAt
	msg.DurationMs = &durationMs
}

func applyPlaygroundAssistantError(msg *PlaygroundMessage, errMsg string, errCode string, completedAt int64) {
	existing := strings.TrimSpace(getPlaygroundMessageContent(msg))
	if existing == "" {
		setPlaygroundMessageContent(msg, fmt.Sprintf("Request error occurred: %s", errMsg))
	} else {
		setPlaygroundMessageContent(msg, existing+"\n\n"+fmt.Sprintf("Request error occurred: %s", errMsg))
	}
	f := false
	t := true
	msg.IsReasoningStreaming = &f
	msg.IsContentComplete = &t
	msg.Status = "error"
	if errCode != "" {
		code := errCode
		msg.ErrorCode = &code
	}
	startedAt := completedAt
	if msg.StartedAt != nil {
		startedAt = *msg.StartedAt
	} else if msg.CreatedAt != nil {
		startedAt = *msg.CreatedAt
	}
	durationMs := completedAt - startedAt
	if durationMs < 0 {
		durationMs = 0
	}
	msg.StartedAt = &startedAt
	msg.CompletedAt = &completedAt
	msg.DurationMs = &durationMs
}

func mergePlaygroundCitations(existing []PlaygroundWebSearchCitation, incoming []PlaygroundWebSearchCitation) []PlaygroundWebSearchCitation {
	if len(incoming) == 0 {
		return existing
	}
	seen := make(map[string]struct{}, len(existing)+len(incoming))
	out := make([]PlaygroundWebSearchCitation, 0, len(existing)+len(incoming))
	for _, c := range existing {
		if c.URL == "" {
			continue
		}
		seen[c.URL] = struct{}{}
		out = append(out, c)
	}
	for _, c := range incoming {
		if c.URL == "" {
			continue
		}
		if _, dup := seen[c.URL]; dup {
			continue
		}
		seen[c.URL] = struct{}{}
		out = append(out, c)
	}
	return out
}

func collectPlaygroundReferenceImages(messages []PlaygroundMessage) []string {
	for i := len(messages) - 1; i >= 0; i-- {
		msg := messages[i]
		if msg.From == "user" && len(msg.ImageUrls) > 0 {
			return msg.ImageUrls
		}
		if msg.From == "assistant" && len(msg.MediaItems) > 0 {
			for j := len(msg.MediaItems) - 1; j >= 0; j-- {
				item := msg.MediaItems[j]
				if item.Kind == "image" && item.Status == "completed" && len(item.Outputs) > 0 {
					return item.Outputs
				}
			}
		}
		if msg.From == "assistant" && len(msg.GeneratedImages) > 0 {
			urls := make([]string, 0, len(msg.GeneratedImages))
			for _, g := range msg.GeneratedImages {
				if g.URL != "" {
					urls = append(urls, g.URL)
				}
			}
			if len(urls) > 0 {
				return urls
			}
		}
	}
	return nil
}

func buildPlaygroundSkillTools(skills *PlaygroundSkillsConfig) []map[string]any {
	if skills == nil {
		return nil
	}
	var tools []map[string]any
	if skills.Image != nil && strings.TrimSpace(skills.Image.Model) != "" {
		tools = append(tools, map[string]any{
			"type": "function",
			"function": map[string]any{
				"name":        "generate_image",
				"description": fmt.Sprintf("Generate or edit an image using the user-selected image model (%s). Call ONLY when the user explicitly asks to draw, create, design, or edit an image. Never invent an image URL or claim generation finished before calling this tool.", skills.Image.Model),
				"parameters": map[string]any{
					"type": "object",
					"properties": map[string]any{
						"prompt": map[string]any{
							"type":        "string",
							"description": "Detailed visual prompt describing subject, style, lighting, and composition.",
						},
						"size": map[string]any{
							"type":        "string",
							"enum":        []string{"1024x1024", "1536x1024", "1024x1536"},
							"description": "Output image aspect size. Default 1024x1024.",
						},
						"reference_image": map[string]any{
							"type":        "boolean",
							"description": "Set true when editing or referencing an image already uploaded/generated in this conversation.",
						},
					},
					"required":             []string{"prompt"},
					"additionalProperties": false,
				},
			},
		})
	}
	if skills.Video != nil && strings.TrimSpace(skills.Video.Model) != "" {
		tools = append(tools, map[string]any{
			"type": "function",
			"function": map[string]any{
				"name":        "generate_video",
				"description": fmt.Sprintf("Generate a short video clip using the user-selected video model (%s). Call ONLY when the user explicitly asks to create or animate a video. Never invent a video URL or resubmit once queued.", skills.Video.Model),
				"parameters": map[string]any{
					"type": "object",
					"properties": map[string]any{
						"prompt": map[string]any{
							"type":        "string",
							"description": "Detailed cinematic video prompt describing motion, camera movement, and scene.",
						},
						"seconds": map[string]any{
							"type":        "integer",
							"enum":        []int{4, 5, 6, 8, 10},
							"description": "Desired video duration in seconds (default 5 or 6).",
						},
						"size": map[string]any{
							"type":        "string",
							"description": "Optional resolution such as 1280x720 or 720p.",
						},
						"reference_image": map[string]any{
							"type":        "boolean",
							"description": "Set true for image-to-video using an image attached in this conversation.",
						},
					},
					"required":             []string{"prompt"},
					"additionalProperties": false,
				},
			},
		})
	}
	if skills.WebSearch {
		tools = append(tools, map[string]any{
			"type": "function",
			"function": map[string]any{
				"name":        "web_search",
				"description": "Search the live web for up-to-date facts, news, documentation, prices, or current events. Use concise search queries and cite sources with [1], [2] in your answer.",
				"parameters": map[string]any{
					"type": "object",
					"properties": map[string]any{
						"query": map[string]any{
							"type":        "string",
							"description": "Focused web search query.",
						},
					},
					"required":             []string{"query"},
					"additionalProperties": false,
				},
			},
		})
	}
	return tools
}

func buildPlaygroundSkillAddendum(skills *PlaygroundSkillsConfig) string {
	if skills == nil {
		return ""
	}
	var parts []string
	if skills.Image != nil && strings.TrimSpace(skills.Image.Model) != "" {
		parts = append(parts, fmt.Sprintf("生图技能已启用（模型：%s）：仅当用户明确要求画图/生图/改图时调用 generate_image，成品由聊天界面卡片展示，不要编造图片链接。", skills.Image.Model))
	}
	if skills.Video != nil && strings.TrimSpace(skills.Video.Model) != "" {
		parts = append(parts, fmt.Sprintf("生视频技能已启用（模型：%s）：仅当用户明确要求生成或动画化视频时调用 generate_video，视频任务提交后界面卡片会自动轮询并播放，不要重复提交或编造视频链接。", skills.Video.Model))
	}
	if skills.WebSearch {
		parts = append(parts, "联网查询技能已启用：遇到需要实时信息、最新动态、事实核查或网页资料的问题时，主动调用 web_search，并在回答中结合结果准确作答（可用 [1][2] 标注来源序号）。")
	}
	if len(parts) == 0 {
		return ""
	}
	return "\n\n[已注入对话技能]\n" + strings.Join(parts, "\n")
}

func buildPlaygroundChatPayload(spec playgroundRunSpec, extraMessages []playgroundChatMessagePayload, disableTools bool, disableMediaTools bool) map[string]any {
	var effectiveSkills *PlaygroundSkillsConfig
	if !disableTools && spec.Skills != nil {
		if disableMediaTools {
			effectiveSkills = &PlaygroundSkillsConfig{WebSearch: spec.Skills.WebSearch}
		} else {
			effectiveSkills = spec.Skills
		}
	}
	tools := buildPlaygroundSkillTools(effectiveSkills)

	baseSystem := strings.TrimSpace(spec.SystemPrompt)
	addendum := ""
	if len(tools) > 0 {
		addendum = buildPlaygroundSkillAddendum(effectiveSkills)
	}
	combinedSystem := strings.TrimSpace(baseSystem + addendum)

	var apiMessages []playgroundChatMessagePayload
	if combinedSystem != "" {
		apiMessages = append(apiMessages, playgroundChatMessagePayload{
			Role:    "system",
			Content: combinedSystem,
		})
	}

	for i := range spec.Messages {
		m := &spec.Messages[i]
		if m.Key == spec.AssistantMessageKey {
			continue
		}
		if m.From == "" || len(m.Versions) == 0 {
			continue
		}
		text := getPlaygroundMessageContent(m)
		var validImages []string
		for _, u := range m.ImageUrls {
			if trimmed := strings.TrimSpace(u); trimmed != "" {
				validImages = append(validImages, trimmed)
			}
		}
		if strings.TrimSpace(text) == "" && len(validImages) == 0 {
			continue
		}
		var content any = text
		if len(validImages) > 0 {
			parts := make([]map[string]any, 0, len(validImages)+1)
			parts = append(parts, map[string]any{"type": "text", "text": text})
			for _, imgURL := range validImages {
				parts = append(parts, map[string]any{
					"type":      "image_url",
					"image_url": map[string]any{"url": imgURL},
				})
			}
			content = parts
		}
		apiMessages = append(apiMessages, playgroundChatMessagePayload{
			Role:    m.From,
			Content: content,
		})
	}

	apiMessages = append(apiMessages, extraMessages...)

	payload := map[string]any{
		"model":    spec.Model,
		"group":    spec.Group,
		"messages": apiMessages,
		"stream":   spec.Stream,
	}
	if spec.ReasoningEffort == "low" || spec.ReasoningEffort == "medium" || spec.ReasoningEffort == "high" {
		payload["reasoning_effort"] = spec.ReasoningEffort
	}
	if len(tools) > 0 {
		payload["tools"] = tools
		payload["tool_choice"] = "auto"
	}
	return payload
}

func clonePlaygroundMessage(m PlaygroundMessage) PlaygroundMessage {
	b, err := json.Marshal(m)
	if err != nil {
		return m
	}
	var out PlaygroundMessage
	if err := json.Unmarshal(b, &out); err != nil {
		return m
	}
	return out
}

func clonePlaygroundMessages(list []PlaygroundMessage) []PlaygroundMessage {
	if len(list) == 0 {
		return []PlaygroundMessage{}
	}
	b, err := json.Marshal(list)
	if err != nil {
		out := make([]PlaygroundMessage, len(list))
		copy(out, list)
		return out
	}
	var out []PlaygroundMessage
	if err := json.Unmarshal(b, &out); err != nil {
		out = make([]PlaygroundMessage, len(list))
		copy(out, list)
	}
	return out
}
