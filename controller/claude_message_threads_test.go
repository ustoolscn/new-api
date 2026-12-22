package controller

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relay/claudethread"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/QuantumNous/new-api/types"
	"github.com/bytedance/gopkg/util/gopool"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
	"gorm.io/gorm"
)

const threadModel = "claude-sonnet-4-5-20250929"
const createThread = `{"model":"` + threadModel + `","system":"start here","max_tokens":128,"tools":[{"name":"read","input_schema":{"type":"object"}}],"messages":[{"role":"user","content":"first question"}],"thread":{"type":"create"}}`

func continueThread(id string) string {
	return fmt.Sprintf(`{"model":"%s","max_tokens":64,"messages":[{"role":"user","content":"next question"}],"thread":{"type":"continue","previous_message_id":%q}}`, threadModel, id)
}

func threadAnswer(id, text string) string {
	return fmt.Sprintf(`{"type":"message","role":"assistant","model":"%s","id":%q,"content":[{"type":"text","text":%q}],"stop_reason":"end_turn","usage":{"input_tokens":42,"output_tokens":7}}`, threadModel, id, text)
}

type threadRequest struct {
	path, beta, key string
	body            gjson.Result
}

type threadFixture struct {
	t     *testing.T
	db    *gorm.DB
	mu    sync.Mutex
	calls []threadRequest
}

func setupThreads(t *testing.T) *threadFixture {
	t.Helper()
	if service.GetHttpClient() == nil {
		service.InitHttpClient()
	}
	if _, ok, _ := ratio_setting.GetModelRatio(threadModel); !ok {
		ratio_setting.InitRatioSettings()
	}
	db, err := gorm.Open(sqlite.Open("file:"+common.GetUUID()+"?mode=memory&cache=shared"), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	savedDB, savedLogs := model.DB, model.LOG_DB
	initModelListColumnNames(t)
	redis, cache, retries, count := common.RedisEnabled, common.MemoryCacheEnabled, common.RetryTimes, constant.CountToken
	t.Cleanup(func() {
		// Wallet settlement schedules cache updates even with Redis disabled.
		// Let those readers finish before restoring the process-wide settings.
		assert.Eventually(t, func() bool { return gopool.WorkerCount() == 0 }, 5*time.Second, time.Millisecond)
		model.DB, model.LOG_DB = savedDB, savedLogs
		common.RedisEnabled, common.MemoryCacheEnabled, common.RetryTimes, constant.CountToken = redis, cache, retries, count
		_ = sqlDB.Close()
	})
	model.DB, model.LOG_DB = db, db
	common.RedisEnabled, common.MemoryCacheEnabled, common.RetryTimes, constant.CountToken = false, false, 0, false
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.Token{}, &model.Channel{}, &model.Ability{}, &model.Log{}, &model.UserSubscription{}, &model.UserSubscriptionWindow{}, &model.SubscriptionPlan{}, &model.QuotaData{}, &model.RouteActivity{}))
	require.NoError(t, db.Create(&model.User{Id: 1, Username: "thread-user", Status: common.UserStatusEnabled, Group: "default", Quota: 100_000_000}).Error)
	require.NoError(t, db.Create(&model.Token{Id: 1, UserId: 1, Name: "client", Key: "local-token", Group: "default", Status: common.TokenStatusEnabled, UnlimitedQuota: true, RemainQuota: 100_000_000}).Error)
	return &threadFixture{t: t, db: db}
}

func (f *threadFixture) upstream(settings string, serve func(http.ResponseWriter, int)) *model.Channel {
	f.t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		data, err := io.ReadAll(r.Body)
		assert.NoError(f.t, err)
		f.mu.Lock()
		f.calls = append(f.calls, threadRequest{r.URL.Path, r.Header.Get("Anthropic-Beta"), r.Header.Get("X-Api-Key"), gjson.ParseBytes(data)})
		n := len(f.calls)
		f.mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		serve(w, n)
	}))
	f.t.Cleanup(srv.Close)
	ch := &model.Channel{Type: constant.ChannelTypeAnthropic, Key: "test-upstream", Name: "messages", Group: "default", Status: common.ChannelStatusEnabled, Models: threadModel, BaseURL: &srv.URL, Setting: &settings}
	require.NoError(f.t, f.db.Create(ch).Error)
	require.NoError(f.t, f.db.Create(&model.Ability{Group: "default", Model: threadModel, ChannelId: ch.Id, Enabled: true, Weight: 1}).Error)
	return ch
}

func (f *threadFixture) post(ch *model.Channel, body string, want int) *httptest.ResponseRecorder {
	f.t.Helper()
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest("POST", "/v1/messages?beta=true", strings.NewReader(body))
	c.Request.Header.Set("Content-Type", "application/json")
	c.Request.Header.Set("Anthropic-Beta", "other-beta,"+claudethread.Beta)
	c.Request.Header.Set("Anthropic-Version", "2023-06-01")
	c.Set(common.RequestIdKey, common.NewRequestId())
	c.Set("username", "thread-user")
	c.Set("token_name", "client")
	common.SetContextKey(c, constant.ContextKeyUserId, 1)
	common.SetContextKey(c, constant.ContextKeyTokenId, 1)
	common.SetContextKey(c, constant.ContextKeyTokenKey, "local-token")
	common.SetContextKey(c, constant.ContextKeyTokenUnlimited, true)
	common.SetContextKey(c, constant.ContextKeyUserGroup, "default")
	common.SetContextKey(c, constant.ContextKeyUsingGroup, "default")
	common.SetContextKey(c, constant.ContextKeyTokenGroup, "default")
	require.Nil(f.t, middleware.SetupContextForSelectedChannel(c, ch, threadModel))
	defer common.CleanupBodyStorage(c)
	Relay(c, types.RelayFormatClaude)
	require.Equal(f.t, want, rec.Code, rec.Body.String())
	return rec
}

func (f *threadFixture) checkBilling(modes ...string) {
	f.t.Helper()
	var logs []model.Log
	require.NoError(f.t, f.db.Where("type = ?", model.LogTypeConsume).Order("id").Find(&logs).Error)
	require.Len(f.t, logs, len(modes))
	total := 0
	for i, entry := range logs {
		assert.Equal(f.t, modes[i], gjson.Get(entry.Other, "admin_info.claude_thread_mode").String(), entry.Other)
		assert.Positive(f.t, entry.Quota)
		total += entry.Quota
	}
	var user model.User
	require.NoError(f.t, f.db.First(&user, 1).Error)
	assert.Equal(f.t, 100_000_000-total, user.Quota)
}

func TestClaudeMessageThreadsNativeThenFailover(t *testing.T) {
	f := setupThreads(t)
	id := common.GetUUID()
	first := f.upstream("", func(w http.ResponseWriter, n int) {
		w.Header().Set(claudethread.CapabilityHeader, "1")
		if n == 2 {
			w.WriteHeader(http.StatusServiceUnavailable)
			_, _ = io.WriteString(w, `{"type":"error","error":{"type":"overloaded_error","message":"retry"}}`)
			return
		}
		_, _ = io.WriteString(w, threadAnswer(id, "first answer"))
	})
	second := f.upstream(`{"claude_message_threads_mode":"native"}`, func(w http.ResponseWriter, n int) {
		_, _ = io.WriteString(w, threadAnswer(fmt.Sprintf("%s-%d", id, n), "ok"))
	})
	common.RetryTimes = 1
	r := f.post(first, createThread, 200)
	require.Equal(t, "1", r.Header().Get(claudethread.CapabilityHeader))
	f.post(first, continueThread(id), 200)
	f.post(second, continueThread(id+"-3"), 200)
	require.Len(t, f.calls, 4)
	assert.Equal(t, "create", f.calls[0].body.Get("thread.type").String())
	for _, call := range f.calls {
		assert.Equal(t, "/v1/messages", call.path)
		assert.Contains(t, call.beta, claudethread.Beta)
		assert.Contains(t, call.beta, "other-beta")
	}
	for _, i := range []int{1, 3} {
		sent := f.calls[i].body
		assert.Equal(t, "continue", sent.Get("thread.type").String())
		assert.False(t, sent.Get("system").Exists())
		assert.False(t, sent.Get("tools").Exists())
		assert.Equal(t, int64(1), sent.Get("messages.#").Int())
	}
	assert.Equal(t, id, f.calls[1].body.Get("thread.previous_message_id").String())
	replay := f.calls[2].body
	assert.Equal(t, "create", replay.Get("thread.type").String())
	assert.False(t, replay.Get("thread.previous_message_id").Exists())
	assert.Equal(t, "start here", replay.Get("system").String())
	assert.Equal(t, "read", replay.Get("tools.0.name").String())
	assert.JSONEq(t, `[{"role":"user","content":"first question"},{"role":"assistant","content":[{"type":"text","text":"first answer"}]},{"role":"user","content":"next question"}]`, replay.Get("messages").Raw)
	assert.Equal(t, id+"-3", f.calls[3].body.Get("thread.previous_message_id").String())
	missing := f.post(first, continueThread(id), 404)
	assert.Equal(t, "thread_not_found", gjson.Get(missing.Body.String(), "error.details.error_code").String())
	require.Len(t, f.calls, 4)
	f.checkBilling("create", "create", "continue")
}

func TestClaudeMessageThreadsStateless(t *testing.T) {
	for _, tc := range []struct {
		name, settings string
		reject         bool
		modes          []string
	}{
		{"explicit rejection", `{"pass_through_body_enabled":true}`, true, []string{"bridge", "bridge"}},
		{"silently ignores unknown fields", "", false, []string{"create", "bridge"}},
		{"forced bridge", `{"claude_message_threads_mode":"bridge"}`, false, []string{"bridge", "bridge"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := setupThreads(t)
			id := common.GetUUID()
			ch := f.upstream(tc.settings, func(w http.ResponseWriter, n int) {
				if tc.reject && n == 1 {
					w.WriteHeader(400)
					_, _ = io.WriteString(w, `{"type":"error","error":{"message":"thread: Extra inputs are not permitted"}}`)
					return
				}
				_, _ = io.WriteString(w, threadAnswer(fmt.Sprintf("%s-%d", id, n), "assistant"))
			})
			r := f.post(ch, createThread, 200)
			f.post(ch, continueThread(gjson.Get(r.Body.String(), "id").String()), 200)
			count := 2
			if tc.reject {
				count = 3
			}
			require.Len(t, f.calls, count)
			if tc.reject {
				assert.Equal(t, "create", f.calls[0].body.Get("thread.type").String())
				assert.Equal(t, "other-beta", f.calls[1].beta)
				assert.False(t, f.calls[1].body.Get("thread").Exists())
			}
			sent := f.calls[count-1]
			assert.Equal(t, "other-beta", sent.beta)
			assert.False(t, sent.body.Get("thread").Exists())
			assert.Equal(t, int64(3), sent.body.Get("messages.#").Int())
			assert.Equal(t, "assistant", sent.body.Get("messages.1.content.0.text").String())
			assert.Equal(t, "start here", sent.body.Get("system").String())
			assert.Equal(t, "read", sent.body.Get("tools.0.name").String())
			f.checkBilling(tc.modes...)
		})
	}
}

func TestClaudeMessageThreadsReplayExpiredAndRotatedKey(t *testing.T) {
	f := setupThreads(t)
	id := common.GetUUID()
	ch := f.upstream(`{"claude_message_threads_mode":"native","pass_through_body_enabled":true}`, func(w http.ResponseWriter, n int) {
		if n == 2 {
			w.WriteHeader(404)
			_, _ = io.WriteString(w, `{"type":"error","error":{"type":"not_found_error","details":{"error_code":"thread_not_found"}}}`)
			return
		}
		_, _ = io.WriteString(w, threadAnswer(fmt.Sprintf("%s-%d", id, n), "reply"))
	})
	f.post(ch, createThread, 200)
	// Claude Code can resend both create-only fields. Strip them for the
	// continuation but retain them on the full replay after thread_not_found.
	next := strings.Replace(continueThread(id+"-1"), `"max_tokens":64`, `"max_tokens":64,"extension":"keep","system":"start here","tools":[{"name":"read","input_schema":{"type":"object"}}]`, 1)
	f.post(ch, next, 200)
	ch.Key = "rotated-key"
	f.post(ch, continueThread(id+"-3"), 200)
	require.Len(t, f.calls, 4)
	assert.Equal(t, "continue", f.calls[1].body.Get("thread.type").String())
	assert.False(t, f.calls[1].body.Get("system").Exists())
	assert.False(t, f.calls[1].body.Get("tools").Exists())
	assert.Equal(t, "keep", f.calls[1].body.Get("extension").String())
	assert.Equal(t, "keep", f.calls[2].body.Get("extension").String())
	assert.Equal(t, "rotated-key", f.calls[3].key)
	for i, count := range map[int]int64{2: 3, 3: 5} {
		sent := f.calls[i].body
		assert.Equal(t, "start here", sent.Get("system").String())
		assert.Equal(t, "create", sent.Get("thread.type").String())
		assert.False(t, sent.Get("thread.previous_message_id").Exists())
		assert.Equal(t, count, sent.Get("messages.#").Int())
	}
	f.checkBilling("create", "create", "create")
}

func threadStream(w http.ResponseWriter, id string, complete bool) {
	w.Header().Set("Content-Type", "text/event-stream")
	lines := []string{
		fmt.Sprintf(`{"type":"message_start","message":{"type":"message","id":%q,"role":"assistant","model":"%s","content":[],"usage":{"input_tokens":21,"output_tokens":1}}}`, id, threadModel),
		`{"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}`,
		`{"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"checking"}}`,
		`{"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"sig"}}`,
		`{"type":"content_block_stop","index":0}`,
		`{"type":"content_block_start","index":1,"content_block":{"type":"tool_use","name":"read","id":"tool_1","input":{}}}`,
		`{"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\"id\":"}}`,
		`{"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"9007199254740993}"}}`,
		`{"type":"content_block_stop","index":1}`,
		`{"type":"message_delta","delta":{"stop_reason":"tool_use","stop_sequence":null},"usage":{"output_tokens":12}}`,
	}
	if complete {
		lines = append(lines, `{"type":"message_stop"}`)
	}
	for _, line := range lines {
		_, _ = fmt.Fprintf(w, "event: %s\ndata: %s\n\n", gjson.Get(line, "type").String(), line)
	}
}

func TestClaudeMessageThreadsStreamToolReplay(t *testing.T) {
	f := setupThreads(t)
	id := common.GetUUID()
	ch := f.upstream("", func(w http.ResponseWriter, n int) {
		if n == 1 {
			threadStream(w, id, true)
			return
		}
		_, _ = io.WriteString(w, threadAnswer(id+"-answer", "done"))
	})
	start := strings.Replace(createThread, `"max_tokens":128`, `"max_tokens":128,"stream":true`, 1)
	r := f.post(ch, start, 200)
	require.Contains(t, r.Body.String(), "event: message_stop")
	next := strings.Replace(continueThread(id), `"next question"`, `[{"type":"tool_result","tool_use_id":"tool_1","content":"done"}]`, 1)
	f.post(ch, next, 200)
	require.Len(t, f.calls, 2)
	sent := f.calls[1].body
	assert.False(t, sent.Get("thread").Exists())
	assert.Equal(t, "sig", sent.Get("messages.1.content.0.signature").String())
	assert.Equal(t, "checking", sent.Get("messages.1.content.0.thinking").String())
	assert.Equal(t, "9007199254740993", sent.Get("messages.1.content.1.input.id").Raw)
	assert.Equal(t, "tool_1", sent.Get("messages.1.content.1.id").String())
	assert.Equal(t, "tool_1", sent.Get("messages.2.content.0.tool_use_id").String())
	f.checkBilling("create", "bridge")
}

func TestClaudeMessageThreadsInterruptedStreamCanRetryPrevious(t *testing.T) {
	f := setupThreads(t)
	id := common.GetUUID()
	ch := f.upstream("", func(w http.ResponseWriter, n int) {
		if n == 2 {
			threadStream(w, id+"-partial", false)
			return
		}
		_, _ = io.WriteString(w, threadAnswer(fmt.Sprintf("%s-%d", id, n), "ok"))
	})
	f.upstream("", func(w http.ResponseWriter, n int) { t.Errorf("unexpected failover after sending stream") })
	common.RetryTimes = 1
	f.post(ch, createThread, 200)
	partial := f.post(ch, strings.Replace(continueThread(id+"-1"), `"max_tokens":64`, `"max_tokens":64,"stream":true`, 1), 200)
	assert.Equal(t, 1, strings.Count(partial.Body.String(), "event: error\n"))
	assert.NotContains(t, partial.Body.String(), "event: message_stop")
	f.post(ch, continueThread(id+"-partial"), 404)
	f.post(ch, continueThread(id+"-1"), 200)
	require.Len(t, f.calls, 3)
	assert.Equal(t, int64(3), f.calls[2].body.Get("messages.#").Int())
	assert.NotContains(t, f.calls[2].body.Raw, "tool_1")
	f.checkBilling("create", "bridge")
}

func TestClaudeMessageThreadsConversionAndReturnToNative(t *testing.T) {
	f := setupThreads(t)
	id := common.GetUUID()
	ch := f.upstream("", func(w http.ResponseWriter, n int) {
		_, _ = fmt.Fprintf(w, `{"id":"%s-%d","object":"chat.completion","model":"%s","choices":[{"index":0,"message":{"role":"assistant","content":"chat reply"},"finish_reason":"stop"}],"usage":{"prompt_tokens":20,"completion_tokens":5,"total_tokens":25}}`, id, n, threadModel)
	})
	ch.Type = constant.ChannelTypeOpenAI
	native := f.upstream("", func(w http.ResponseWriter, n int) {
		_, _ = io.WriteString(w, threadAnswer(id+"-native", "done"))
	})
	r := f.post(ch, createThread, 200)
	msgId := gjson.Get(r.Body.String(), "id").String()
	require.NotEmpty(t, msgId)
	r = f.post(ch, continueThread(msgId), 200)
	f.post(native, continueThread(gjson.Get(r.Body.String(), "id").String()), 200)
	require.Len(t, f.calls, 3)
	assert.Equal(t, "/v1/chat/completions", f.calls[1].path)
	assert.NotContains(t, f.calls[1].beta, claudethread.Beta)
	assert.False(t, f.calls[1].body.Get("thread").Exists())
	assert.Equal(t, int64(4), f.calls[1].body.Get("messages.#").Int())
	assert.Contains(t, f.calls[1].body.Raw, "first question")
	assert.Contains(t, f.calls[1].body.Raw, "chat reply")
	assert.Equal(t, "create", f.calls[2].body.Get("thread.type").String())
	assert.Equal(t, int64(5), f.calls[2].body.Get("messages.#").Int())
	assert.Equal(t, "chat reply", f.calls[2].body.Get("messages.3.content.0.text").String())
	f.checkBilling("bridge", "bridge", "create")
}

func TestClaudeMessageThreadsOptInAndPausedTurn(t *testing.T) {
	f := setupThreads(t)
	id := common.GetUUID()
	ch := f.upstream(`{"claude_message_threads_mode":"native"}`, func(w http.ResponseWriter, n int) {
		answer := threadAnswer(fmt.Sprintf("%s-%d", id, n), "answer")
		if n == 2 {
			answer = strings.Replace(answer, "end_turn", "pause_turn", 1)
		}
		_, _ = io.WriteString(w, answer)
	})
	normal := strings.Replace(createThread, `,"thread":{"type":"create"}`, "", 1)
	r := f.post(ch, normal, 200)
	assert.Empty(t, r.Header().Get(claudethread.CapabilityHeader))
	f.post(ch, continueThread(id+"-1"), 404)
	f.post(ch, createThread, 200)
	f.post(ch, continueThread(id+"-2"), 400)
	resume := strings.Replace(continueThread(id+"-2"), `[{"role":"user","content":"next question"}]`, "[]", 1)
	f.post(ch, resume, 200)
	f.post(ch, strings.Replace(resume, id+"-2", id+"-3", 1), 400)
	require.Len(t, f.calls, 3)
	assert.False(t, f.calls[0].body.Get("thread").Exists())
	assert.Equal(t, "continue", f.calls[2].body.Get("thread.type").String())
	assert.Equal(t, "[]", f.calls[2].body.Get("messages").Raw)
	f.checkBilling("", "create", "continue")
}

func TestClaudeMessageThreadsUnsupportedCapabilityScope(t *testing.T) {
	f := setupThreads(t)
	id := common.GetUUID()
	serve := func(w http.ResponseWriter, n int) {
		if n == 1 || n == 4 {
			w.WriteHeader(400)
			message := `{"error":{"type":"invalid_request_error","message":"unknown field thread"}}`
			if n == 4 {
				message = `{"error":{"details":{"error_code":"thread_unsupported_request","unsupported":["context_management"]}}}`
			}
			_, _ = io.WriteString(w, message)
			return
		}
		_, _ = io.WriteString(w, threadAnswer(fmt.Sprintf("%s-%d", id, n), "ok"))
	}
	ch := f.upstream("", serve)
	f.post(ch, createThread, 200)
	f.post(ch, createThread, 200)
	// Rotating the key or changing channels should allow a fresh attempt.
	ch.Key = "other-account"
	f.post(ch, createThread, 200)
	f.post(ch, createThread, 200)
	other := f.upstream("", serve)
	f.post(other, createThread, 200)
	require.Len(t, f.calls, 7)
	for i, expected := range []string{"create", "", "", "create", "", "create", "create"} {
		assert.Equal(t, expected, f.calls[i].body.Get("thread.type").String(), "call %d", i+1)
	}
	f.checkBilling("bridge", "bridge", "bridge", "create", "create")
}

func TestClaudeMessageThreadsConvertedStream(t *testing.T) {
	f := setupThreads(t)
	id := common.GetUUID()
	ch := f.upstream("", func(w http.ResponseWriter, n int) {
		w.Header().Set("Content-Type", "text/event-stream")
		for _, choice := range []string{
			`{"index":0,"delta":{"role":"assistant","content":""},"finish_reason":null}`,
			`{"index":0,"delta":{"content":"an answer"},"finish_reason":null}`,
			`{"index":0,"delta":{},"finish_reason":"stop"}`,
		} {
			_, _ = fmt.Fprintf(w, `data: {"id":"%s","object":"chat.completion.chunk","model":"%s","created":123,"choices":[%s]}`+"\n\n", id, threadModel, choice)
		}
		_, _ = fmt.Fprintf(w, `data: {"id":"%s","object":"chat.completion.chunk","model":"%s","created":123,"choices":[],"usage":{"prompt_tokens":20,"completion_tokens":5,"total_tokens":25}}`+"\n\ndata: [DONE]\n\n", id, threadModel)
	})
	ch.Type = constant.ChannelTypeOpenAI
	next := f.upstream("", func(w http.ResponseWriter, n int) {
		_, _ = io.WriteString(w, threadAnswer(id+"-next", "done"))
	})
	r := f.post(ch, strings.Replace(createThread, `"max_tokens":128`, `"max_tokens":128,"stream":true`, 1), 200)
	var prev string
	for _, line := range strings.Split(r.Body.String(), "\n") {
		if data, ok := strings.CutPrefix(line, "data: "); ok && gjson.Get(data, "type").String() == "message_start" {
			prev = gjson.Get(data, "message.id").String()
		}
	}
	require.NotEmpty(t, prev, r.Body.String())
	assert.Contains(t, r.Body.String(), "event: message_stop")
	assert.NotContains(t, r.Body.String(), "event: error")
	f.post(next, continueThread(prev), 200)
	require.Len(t, f.calls, 2)
	assert.Equal(t, "an answer", f.calls[1].body.Get("messages.1.content.0.text").String())
	f.checkBilling("bridge", "create")
}

func TestClaudeMessageThreadsChannelPromptsAndFixedFields(t *testing.T) {
	f := setupThreads(t)
	id := common.GetUUID()
	answer := func(w http.ResponseWriter, n int) {
		w.Header().Set(claudethread.CapabilityHeader, "1")
		_, _ = io.WriteString(w, threadAnswer(fmt.Sprintf("%s-%d", id, n), "reply"))
	}
	a := f.upstream(`{"system_prompt":"A","system_prompt_override":true}`, answer)
	b := f.upstream(`{"system_prompt":"B","system_prompt_override":true}`, answer)
	f.post(a, createThread, 200)
	f.post(b, continueThread(id+"-1"), 200)
	f.post(b, continueThread(id+"-2"), 200)
	f.post(b, strings.Replace(continueThread(id+"-3"), `"max_tokens":64`, `"max_tokens":64,"tool_choice":{"type":"auto"}`, 1), 200)
	require.Len(t, f.calls, 4)
	assert.Equal(t, "A\nstart here", f.calls[0].body.Get("system").String())
	assert.Equal(t, "B\nstart here", f.calls[1].body.Get("system").String())
	assert.Equal(t, "continue", f.calls[2].body.Get("thread.type").String())
	assert.Equal(t, "B\nstart here", f.calls[3].body.Get("system").String())
	assert.Equal(t, int64(7), f.calls[3].body.Get("messages.#").Int())
	f.checkBilling("create", "create", "continue", "create")
}

func TestClaudeMessageThreadsRepeatedLossSwitchesToBridge(t *testing.T) {
	f := setupThreads(t)
	id := common.GetUUID()
	ch := f.upstream("", func(w http.ResponseWriter, n int) {
		w.Header().Set(claudethread.CapabilityHeader, "1")
		if n == 2 || n == 4 {
			w.WriteHeader(404)
			_, _ = io.WriteString(w, `{"error":{"details":{"error_code":"thread_not_found"}}}`)
			return
		}
		_, _ = io.WriteString(w, threadAnswer(fmt.Sprintf("%s-%d", id, n), "reply"))
	})
	f.post(ch, createThread, 200)
	for _, prev := range []int{1, 3, 5} {
		f.post(ch, continueThread(fmt.Sprintf("%s-%d", id, prev)), 200)
	}
	require.Len(t, f.calls, 6)
	for i, expected := range []string{"create", "continue", "create", "continue", "", ""} {
		assert.Equal(t, expected, f.calls[i].body.Get("thread.type").String(), "call %d", i+1)
	}
	assert.Equal(t, int64(7), f.calls[5].body.Get("messages.#").Int())
	f.checkBilling("create", "create", "bridge", "bridge")
}

func TestClaudeMessageThreadsOverrides(t *testing.T) {
	f := setupThreads(t)
	id := common.GetUUID()
	ch := f.upstream("", func(w http.ResponseWriter, n int) {
		w.Header().Set(claudethread.CapabilityHeader, "1")
		_, _ = io.WriteString(w, threadAnswer(fmt.Sprintf("%s-%d", id, n), "response"))
	})
	ch.ParamOverride = common.GetPointer(`{"max_tokens":512}`)
	f.post(ch, createThread, 200)
	f.post(ch, continueThread(id+"-1"), 200)
	ch.ParamOverride = common.GetPointer(`{"operations":[{"mode":"set","path":"messages.0.content","value":"channel-only edit"}]}`)
	f.post(ch, continueThread(id+"-2"), 200)
	ch.ParamOverride = nil
	f.post(ch, continueThread(id+"-3"), 200)
	require.Len(t, f.calls, 4)
	assert.Equal(t, int64(512), f.calls[1].body.Get("max_tokens").Int())
	assert.Equal(t, "continue", f.calls[1].body.Get("thread.type").String())
	assert.False(t, f.calls[2].body.Get("thread").Exists())
	assert.Equal(t, int64(5), f.calls[2].body.Get("messages.#").Int())
	assert.Equal(t, "channel-only edit", f.calls[2].body.Get("messages.0.content").String())
	assert.Equal(t, int64(7), f.calls[3].body.Get("messages.#").Int())
	assert.Equal(t, "first question", f.calls[3].body.Get("messages.0.content").String())
	f.checkBilling("create", "continue", "bridge", "create")
}

func TestClaudeMessageThreadsAdvancedCustom(t *testing.T) {
	f := setupThreads(t)
	id := common.GetUUID()
	ch := f.upstream("", func(w http.ResponseWriter, n int) {
		w.Header().Set(claudethread.CapabilityHeader, "1")
		_, _ = io.WriteString(w, threadAnswer(fmt.Sprintf("%s-%d", id, n), "ok"))
	})
	ch.Type = constant.ChannelTypeAdvancedCustom
	ch.OtherSettings = `{"advanced_custom":{"advanced_routes":[{"incoming_path":"/v1/messages","upstream_path":"/proxy/messages","converter":"none"}]}}`
	f.post(ch, createThread, 200)
	f.post(ch, continueThread(id+"-1"), 200)
	require.Len(t, f.calls, 2)
	assert.Equal(t, "/proxy/messages", f.calls[1].path)
	assert.Equal(t, "continue", f.calls[1].body.Get("thread.type").String())
	assert.Equal(t, int64(1), f.calls[1].body.Get("messages.#").Int())
	f.checkBilling("create", "continue")
}
