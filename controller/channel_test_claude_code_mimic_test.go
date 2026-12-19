package controller

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/model_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestChannelProbe_ClaudeCodeMimicPassesStrictCCUpstream(t *testing.T) {
	model_setting.ResetClaudeCodeClientProfile()
	t.Cleanup(model_setting.ResetClaudeCodeClientProfile)

	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.GroupRoute{}))

	redis := common.RedisEnabled
	common.RedisEnabled = false
	t.Cleanup(func() { common.RedisEnabled = redis })
	oldDB, logs, timeout := model.DB, common.LogConsumeEnabled, constant.StreamingTimeout
	t.Cleanup(func() { model.DB, common.LogConsumeEnabled, constant.StreamingTimeout = oldDB, logs, timeout })
	model.DB, common.LogConsumeEnabled, constant.StreamingTimeout = db, false, 10

	user := model.User{Username: "root", Role: common.RoleRootUser, Group: "default"}
	require.NoError(t, db.Create(&user).Error)
	service.InitHttpClient()
	ratio_setting.InitRatioSettings()

	// Strict mock upstream reproducing Sub2API ClaudeCodeValidator checks.
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		reject := func(reason string) {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusForbidden)
			_, _ = io.WriteString(w, `{"type":"error","error":{"type":"permission_error","message":"`+reason+`"}}`)
		}
		if r.URL.Path != "/v1/messages" || r.URL.Query().Get("beta") != "true" {
			reject("requires /v1/messages?beta=true")
			return
		}
		if !strings.HasPrefix(strings.ToLower(r.Header.Get("User-Agent")), "claude-cli/") {
			reject("invalid User-Agent")
			return
		}
		if r.Header.Get("X-App") == "" || r.Header.Get("anthropic-beta") == "" || r.Header.Get("anthropic-version") == "" {
			reject("missing CC headers")
			return
		}
		sessionHdr := r.Header.Get("X-Claude-Code-Session-Id")
		if sessionHdr == "" {
			reject("missing session id header")
			return
		}
		raw, err := io.ReadAll(r.Body)
		if err != nil {
			reject("read body failed")
			return
		}
		var body map[string]any
		if err := json.Unmarshal(raw, &body); err != nil {
			reject("invalid json")
			return
		}
		sys, ok := body["system"].([]any)
		if !ok || len(sys) == 0 {
			reject("missing system array")
			return
		}
		firstText, _ := sys[0].(map[string]any)["text"].(string)
		if !strings.Contains(firstText, "You are Claude Code") {
			reject("missing Claude Code system prompt")
			return
		}
		meta, ok := body["metadata"].(map[string]any)
		if !ok {
			reject("missing metadata")
			return
		}
		uidRaw, _ := meta["user_id"].(string)
		var uidObj struct {
			DeviceID  string `json:"device_id"`
			SessionID string `json:"session_id"`
		}
		if err := json.Unmarshal([]byte(uidRaw), &uidObj); err != nil || len(uidObj.DeviceID) != 64 || uidObj.SessionID != sessionHdr {
			reject("invalid metadata.user_id")
			return
		}

		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = io.WriteString(w, "event: message_start\n"+
			`data: {"type":"message_start","message":{"id":"msg_1","type":"message","role":"assistant","model":"claude-3-5-sonnet-20241022","content":[],"usage":{"input_tokens":12,"output_tokens":1}}}`+"\n\n"+
			"event: content_block_delta\n"+
			`data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"hi"}}`+"\n\n"+
			"event: message_delta\n"+
			`data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":2}}`+"\n\n"+
			"event: message_stop\n"+
			`data: {"type":"message_stop"}`+"\n\n")
	}))
	t.Cleanup(upstream.Close)

	headerOverride := `{"*": true}`
	baseChannel := &model.Channel{
		Id:             148,
		Name:           "CC Mock",
		Type:           constant.ChannelTypeAnthropic,
		BaseURL:        &upstream.URL,
		Key:            "sk-ant-mock",
		Status:         common.ChannelStatusEnabled,
		HeaderOverride: &headerOverride,
	}

	// Without mimic enabled -> rejected with 403
	resOff := runChannelTest(context.Background(), baseChannel, user.Id, "claude-3-5-sonnet-20241022", string(constant.EndpointTypeOpenAI), true, "default", nil)
	require.Error(t, resOff.localErr)
	require.NotNil(t, resOff.probeError, "localErr=%v", resOff.localErr)
	require.Equal(t, http.StatusForbidden, resOff.probeError.StatusCode)

	// With mimic enabled -> passes every strict CC check and streams 200 OK
	mimicChannel := *baseChannel
	mimicChannel.SetOtherSettings(dto.ChannelOtherSettings{ClaudeCodeMimic: true})
	resOn := runChannelTest(context.Background(), &mimicChannel, user.Id, "claude-3-5-sonnet-20241022", string(constant.EndpointTypeOpenAI), true, "default", nil)
	require.NoError(t, resOn.localErr)
	require.Nil(t, resOn.newAPIError)
	require.True(t, resOn.hasTTFT)
	ok, count := probeOutcome(resOn, nil)
	require.True(t, ok)
	require.True(t, count)
}
