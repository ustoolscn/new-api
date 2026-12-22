package controller

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

func TestPelicanGalleryLoadsOnlyRequestedPublicWorks(t *testing.T) {
	previous := ratio_setting.GroupRatio2JSONString()
	t.Cleanup(func() { require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(previous)) })
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"a":1,"b":1}`))
	oldDB, oldLog, redis := model.DB, model.LOG_DB, common.RedisEnabled
	t.Cleanup(func() { model.DB, model.LOG_DB, common.RedisEnabled = oldDB, oldLog, redis })
	db := setupModelListControllerTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.SystemTask{}))
	for id := 1; id <= 24; id++ {
		group, state := "a", `"a"`
		switch id {
		case 23:
			group, state = "b", `"b"`
		case 24:
			state = "" // Legacy public work.
		}
		result := fmt.Sprintf(`{"group":"%s","model":"chat","html":"<svg>%d</svg>"}`, group, id)
		require.NoError(t, db.Create(&model.SystemTask{
			ID: int64(id), Type: model.SystemTaskTypePelican, TaskID: fmt.Sprint(id),
			Status: model.SystemTaskStatusSucceeded, State: state, Result: result, UpdatedAt: 100,
		}).Error)
	}
	// Earlier releases could publish a result ending in the middle of a path
	// or in an animation script after the SVG had already closed.
	for id, state := range map[int64]string{25: `"a"`, 26: `"a"`, 27: ""} {
		require.NoError(t, db.Create(&model.SystemTask{
			ID: id, Type: model.SystemTaskTypePelican, TaskID: fmt.Sprint(id),
			Status: model.SystemTaskStatusSucceeded, State: state, UpdatedAt: 101,
			Result: `{"group":"a","model":"chat","html":"<html><svg></svg><script>const frame ="}`,
		}).Error)
	}
	request := func(path string, handler gin.HandlerFunc) gjson.Result {
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Request = httptest.NewRequest(http.MethodGet, path, nil)
		handler(c)
		assert.Equal(t, "no-store", w.Header().Get("Cache-Control"))
		return gjson.Parse(w.Body.String())
	}
	index := request("/api/iq-test?view=index", GetPelicanResults).Get("data")
	require.Len(t, index.Array(), 21)
	assert.Equal(t, "24", index.Get("0.id").Str)
	assert.Equal(t, "b", index.Get("1.group").Str)
	assert.NotContains(t, index.Raw, "html")
	assert.NotContains(t, index.Raw, "svg")
	all := request("/api/iq-test", GetPelicanResults).Get("data")
	require.Len(t, all.Array(), 21)
	assert.Equal(t, "24", all.Get("0.id").Str)
	assert.NotContains(t, all.Raw, "const frame")
	const page = "/api/iq-test/page?group=a&ids="
	assert.Empty(t, request(page+"27,26,25", GetPelicanPage).Get("data").Array())
	data := request(page+"24,22,21", GetPelicanPage).Get("data")
	require.Len(t, data.Array(), 3)
	assert.Equal(t, "<svg>24</svg>", data.Get("0.html").Str)
	assert.Equal(t, "21", data.Get("2.id").Str)
	assert.NotContains(t, data.Raw, "<svg>20</svg>")
	for _, invalid := range []string{"", "1,2,3,4", "-1", "1,abc"} {
		assert.False(t, request(page+invalid, GetPelicanPage).Get("success").Bool())
	}
	require.NoError(t, model.ModeratePelicanResult(22, "hide"))
	require.NoError(t, model.ModeratePelicanResult(21, "delete"))
	assert.Empty(t, request(page+"22,21,23", GetPelicanPage).Get("data").Array())
	assert.Empty(t, request(page+"1", GetPelicanPage).Get("data").Array())
	// Removing the group hides both current and legacy gallery entries.
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"b":1}`))
	require.Len(t, request("/api/iq-test?view=index", GetPelicanResults).Get("data").Array(), 1)
	require.Len(t, request("/api/iq-test", GetPelicanResults).Get("data").Array(), 1)
	require.Empty(t, request(page+"24,20", GetPelicanPage).Get("data").Array())
	admin, err := model.AdminPelicanResults(0)
	require.NoError(t, err)
	require.NotEmpty(t, admin)
	require.Equal(t, "a", admin[0].Group)
	assert.Equal(t, "<html><svg></svg><script>const frame =", admin[0].HTML)
}

func TestPelicanScheduleAndPublication(t *testing.T) {
	previous := ratio_setting.GroupRatio2JSONString()
	t.Cleanup(func() { require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(previous)) })
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"drawing":1,"other":1,"second":1}`))
	oldDB, oldLog, options, cache, redis := model.DB, model.LOG_DB, common.OptionMap, common.MemoryCacheEnabled, common.RedisEnabled
	t.Cleanup(func() {
		model.DB, model.LOG_DB, common.OptionMap, common.MemoryCacheEnabled, common.RedisEnabled = oldDB, oldLog, options, cache, redis
	})
	db := setupModelListControllerTestDB(t)
	oldRatios := ratio_setting.ModelRatio2JSONString()
	t.Cleanup(func() { require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(oldRatios)) })
	require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(`{"gpt-4o":1}`))
	common.OptionMap = map[string]string{}
	common.MemoryCacheEnabled = false
	require.NoError(t, db.AutoMigrate(&model.Option{}, &model.Log{}, &model.SystemTask{}, &model.SystemTaskLock{}))
	require.NoError(t, db.Create(&model.User{Id: 1, Username: "root", Role: common.RoleRootUser, Group: "default", Status: common.UserStatusEnabled}).Error)
	if service.GetHttpClient() == nil {
		service.InitHttpClient()
	}
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var request struct {
			Model           string `json:"model"`
			Stream          bool   `json:"stream"`
			MaxTokens       uint   `json:"max_tokens"`
			ReasoningEffort string `json:"reasoning_effort"`
			Messages        []struct {
				Content string `json:"content"`
			} `json:"messages"`
		}
		assert.NoError(t, common.DecodeJson(r.Body, &request))
		assert.Equal(t, "gpt-4o", request.Model)
		assert.True(t, request.Stream)
		assert.Equal(t, uint(16384), request.MaxTokens)
		w.Header().Set("Content-Type", "text/event-stream")
		if request.ReasoningEffort == "medium" {
			// Some upstreams end with an empty delta, finish reason and
			// usage in the same event, after sending a complete SVG prefix.
			_, _ = fmt.Fprint(w, "data: "+`{"choices":[{"delta":{"content":"<svg></svg>"}}]}`+"\n\n"+
				"data: "+`{"choices":[{"delta":{},"finish_reason":"length"}],"usage":{"prompt_tokens":10,"completion_tokens":16384,"total_tokens":16394}}`+"\n\ndata: [DONE]\n\n")
			return
		}
		if assert.Len(t, request.Messages, 2) {
			assert.Equal(t, service.IllustrationInstructions, request.Messages[0].Content)
			if request.ReasoningEffort == "high" {
				assert.Equal(t, "custom test", request.Messages[1].Content)
			} else {
				assert.Equal(t, service.PelicanPrompt, request.Messages[1].Content)
			}
		}
		_, _ = w.Write([]byte("data: {\"id\":\"test\",\"object\":\"chat.completion.chunk\",\"model\":\"gpt-4o\",\"choices\":[{\"index\":0,\"delta\":{\"role\":\"assistant\",\"content\":\"<html><svg viewBox='0 0 60 60'>\"}}]}\n\n" +
			"data: {\"id\":\"test\",\"object\":\"chat.completion.chunk\",\"model\":\"gpt-4o\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"<circle cx='30' cy='30' r='20'/></svg></html>\"},\"finish_reason\":\"stop\"}],\"usage\":{\"prompt_tokens\":10,\"completion_tokens\":50,\"total_tokens\":60}}\n\n" +
			"data: [DONE]\n\n"))
	}))
	defer upstream.Close()
	require.NoError(t, db.Create(&model.Channel{Id: 18, Name: "private", Key: "test-only", BaseURL: &upstream.URL, Type: constant.ChannelTypeOpenAI, Models: "gpt-4o", Group: "drawing", Status: common.ChannelStatusEnabled}).Error)
	require.NoError(t, db.Create(&model.Ability{Group: "drawing", Model: "gpt-4o", Enabled: true, ChannelId: 18}).Error)
	require.NoError(t, db.Create(&model.Model{ModelName: "gpt-4o", MaxOutputTokens: 16384, Status: 1}).Error)
	model.InvalidatePricingCache()
	model.GetPricing()
	t.Cleanup(model.InvalidatePricingCache)
	targets, err := model.PelicanTargets()
	require.NoError(t, err)
	require.Equal(t, []string{"gpt-4o"}, targets["drawing"])
	handler := pelicanTestHandler{}
	require.NoError(t, handler.ScheduleDue(common.GetTimestamp()))
	for _, tc := range []struct {
		body  string
		valid bool
	}{
		{`{"enabled":true,"group":"wrong","model":"gpt-4o","minutes":30}`, false},
		{`{"enabled":true,"group":"drawing","model":"gpt-4o","minutes":0}`, false},
		{`{"enabled":true,"group":"drawing","model":"gpt-4o","minutes":30}`, true},
	} {
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Request = httptest.NewRequest(http.MethodPut, "/api/channel/iq-test", strings.NewReader(`{"schedules":[`+tc.body+`]}`))
		UpdatePelicanSchedule(c)
		assert.Equal(t, tc.valid, gjson.Get(w.Body.String(), "success").Bool(), w.Body.String())
	}
	schedules, err := model.LoadPelicanSchedules()
	require.NoError(t, err)
	require.Len(t, schedules, 1)
	require.Equal(t, 30, schedules[0].Minutes)
	pending, err := model.GetActiveSystemTask(handler.Type())
	require.NoError(t, err)
	require.NotNil(t, pending)
	task, claimed, err := model.ClaimSystemTask(pending.ID, handler.Type(), "worker", common.GetTimestamp()+60)
	require.NoError(t, err)
	require.True(t, claimed)
	handler.Run(t.Context(), task, "worker")
	latest, err := model.GetLatestSystemTask(handler.Type())
	require.NoError(t, err)
	require.Equal(t, model.SystemTaskStatusSucceeded, latest.Status, latest.Error)
	require.NoError(t, db.Create(&model.SystemTask{Type: handler.Type(), TaskID: "failed", Status: model.SystemTaskStatusFailed, Error: "private failure"}).Error)
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	GetPelicanResults(c)
	result := gjson.Get(w.Body.String(), "data").Array()
	require.Len(t, result, 1)
	assert.Equal(t, "drawing", result[0].Get("group").Str)
	assert.Equal(t, "gpt-4o", result[0].Get("model").Str)
	assert.Contains(t, result[0].Get("html").Str, "<circle")
	assert.NotContains(t, w.Body.String(), "private")
	assert.NotContains(t, w.Body.String(), "test-only")
	limited := schedules[0]
	limited.ReasoningEffort = "medium"
	incomplete, err := runPelicanTest(t.Context(), limited)
	require.ErrorContains(t, err, "token limit")
	assert.Nil(t, incomplete)
	// A busy group should not crowd out other groups in the gallery.
	for i := 0; i < 90; i++ {
		row := model.SystemTask{Type: handler.Type(), TaskID: fmt.Sprintf("sample-%d", i), Status: model.SystemTaskStatusSucceeded, Result: `{"group":"other","html":"<svg/>"}`}
		require.NoError(t, db.Create(&row).Error)
	}
	works, err := model.RecentPelicanResults()
	require.NoError(t, err)
	require.Len(t, works, 21)
	assert.Equal(t, "drawing", works[20].Group)
	assert.NotEqual(t, works[0].ID, works[1].ID)

	require.Equal(t, "default", result[0].Get("reasoning_effort").Str)
	require.NoError(t, model.ModeratePelicanResult(latest.ID, "hide"))
	works, err = model.RecentPelicanResults()
	require.NoError(t, err)
	require.Len(t, works, 20)
	require.NoError(t, model.ModeratePelicanResult(latest.ID, "show"))
	require.NoError(t, model.ModeratePelicanResult(latest.ID, "delete"))
	require.Error(t, model.ModeratePelicanResult(latest.ID, "show"))
	require.NoError(t, handler.ScheduleDue(latest.UpdatedAt+60))
	active, err := model.GetActiveSystemTask(handler.Type())
	require.NoError(t, err)
	require.Nil(t, active)

	require.NoError(t, db.Create(&model.Ability{Group: "second", Model: "gpt-4o", Enabled: true, ChannelId: 18}).Error)
	w = httptest.NewRecorder()
	c, _ = gin.CreateTestContext(w)
	c.Request = httptest.NewRequest(http.MethodPut, "/", strings.NewReader(`{"schedules":[{"group":"drawing","model":"gpt-4o","minutes":30,"enabled":false,"prompt":"custom test","reasoning_effort":"high"},{"group":"second","model":"gpt-4o","minutes":5,"enabled":true}]}`))
	UpdatePelicanSchedule(c)
	require.True(t, gjson.Get(w.Body.String(), "success").Bool(), w.Body.String())
	for i := 0; i < 2; i++ {
		w = httptest.NewRecorder()
		c, _ = gin.CreateTestContext(w)
		c.Request = httptest.NewRequest(http.MethodPost, "/", strings.NewReader(`{"group":"drawing","model":"gpt-4o"}`))
		RunPelicanNow(c)
		require.True(t, gjson.Get(w.Body.String(), "success").Bool(), w.Body.String())
	}
	require.NoError(t, handler.ScheduleDue(common.GetTimestamp()))
	queue, err := model.FindPendingSystemTasks(handler.Type(), 10)
	require.NoError(t, err)
	require.Len(t, queue, 2)
	task, claimed, err = model.ClaimSystemTask(queue[1].ID, handler.Type(), "worker", common.GetTimestamp()+60)
	require.NoError(t, err)
	require.True(t, claimed)
	handler.Run(t.Context(), task, "worker")
	works, err = model.RecentPelicanResults()
	require.NoError(t, err)
	require.Equal(t, "high", works[0].ReasoningEffort)
	assert.Equal(t, "drawing", works[0].Group)
	admin, err := model.AdminPelicanResults(0)
	require.NoError(t, err)
	require.Len(t, admin, 21)
	assert.Equal(t, "high", admin[0].ReasoningEffort)

	require.NoError(t, model.ModeratePelicanResult(task.ID, "hide"))
	admin, err = model.AdminPelicanResults(0)
	require.NoError(t, err)
	require.True(t, admin[0].Hidden)
	works, err = model.RecentPelicanResults()
	require.NoError(t, err)
	require.Len(t, works, 20)
	require.NoError(t, model.ModeratePelicanResult(task.ID, "show"))
	works, err = model.RecentPelicanResults()
	require.NoError(t, err)
	require.Len(t, works, 21)
	require.Equal(t, "high", works[0].ReasoningEffort)
	require.Equal(t, admin[0].TestedAt, works[0].TestedAt)
	require.NoError(t, model.UpdateOption(model.PelicanScheduleKey, `{"group":"drawing","model":"gpt-4o","enabled":true,"minutes":30}`))
	oldSchedule, err := model.LoadPelicanSchedules()
	require.NoError(t, err)
	require.Len(t, oldSchedule, 1)
	require.Equal(t, "default", oldSchedule[0].ReasoningEffort)
	require.NoError(t, handler.ScheduleDue(latest.UpdatedAt+1801))
	queue, err = model.FindPendingSystemTasks(handler.Type(), 10)
	require.NoError(t, err)
	require.Len(t, queue, 2)
}

func TestPelicanTestSurfacesSanitizedUpstreamFailureDetail(t *testing.T) {
	oldDB, oldLog, options, cache, redis := model.DB, model.LOG_DB, common.OptionMap, common.MemoryCacheEnabled, common.RedisEnabled
	t.Cleanup(func() {
		model.DB, model.LOG_DB, common.OptionMap, common.MemoryCacheEnabled, common.RedisEnabled = oldDB, oldLog, options, cache, redis
	})
	db := setupModelListControllerTestDB(t)
	oldRatios := ratio_setting.ModelRatio2JSONString()
	t.Cleanup(func() { require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(oldRatios)) })
	require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(`{"gpt-4o":1}`))
	common.OptionMap = map[string]string{}
	common.MemoryCacheEnabled = false
	require.NoError(t, db.AutoMigrate(&model.Option{}, &model.Log{}, &model.SystemTask{}, &model.SystemTaskLock{}))
	require.NoError(t, db.Create(&model.User{Id: 1, Username: "root", Role: common.RoleRootUser, Group: "default", Status: common.UserStatusEnabled}).Error)
	if service.GetHttpClient() == nil {
		service.InitHttpClient()
	}

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(524)
		_, _ = w.Write([]byte("error code: 524 leaked-secret-key-xyz"))
	}))
	defer upstream.Close()

	require.NoError(t, db.Create(&model.Channel{Id: 404, Name: "whycoding", Key: "leaked-secret-key-xyz", BaseURL: &upstream.URL, Type: constant.ChannelTypeOpenAI, Models: "gpt-4o", Group: "drawing", Status: common.ChannelStatusEnabled}).Error)
	require.NoError(t, db.Create(&model.Ability{Group: "drawing", Model: "gpt-4o", Enabled: true, ChannelId: 404}).Error)

	_, err := runPelicanTest(t.Context(), model.PelicanSchedule{
		PelicanTarget:   model.PelicanTarget{Group: "drawing", Model: "gpt-4o"},
		Enabled:         true,
		Minutes:         30,
		Prompt:          service.PelicanPrompt,
		ReasoningEffort: "default",
	})
	require.Error(t, err)
	assert.Contains(t, err.Error(), "channel #404 (whycoding)")
	assert.Contains(t, err.Error(), "HTTP 524")
	assert.NotContains(t, err.Error(), "leaked-secret-key-xyz")
}
