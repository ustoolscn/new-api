package claudethread

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/gin-gonic/gin"
	"github.com/samber/hot"
	"github.com/tidwall/gjson"
	"github.com/tidwall/sjson"
)

const (
	Beta             = "message-threads-2026-08-12"
	CapabilityHeader = "X-New-Api-Message-Threads"
)

// Remember only explicit provider-level rejections. A conversation-specific
// error (e.g. incompatible compaction) says nothing about other conversations.
var unsupportedRoutes = hot.NewHotCache[string, bool](hot.LRU, 4096).WithTTL(10 * time.Minute).Build()

// Only use native continuations on a route whose *wire format* is Messages.
// Other providers still receive the full conversation through their converter.
func MessagesUpstream(info *relaycommon.RelayInfo) bool {
	switch info.ApiType {
	case constant.APITypeAnthropic:
		return true
	case constant.APITypeAdvancedCustom:
		if custom := info.ChannelOtherSettings.AdvancedCustom; custom != nil {
			route, ok := custom.MatchPathForModel("/v1/messages", info.OriginModelName)
			return ok && (route.Converter == "" || route.Converter == "none")
		}
	}
	return false
}

// Body carries the fully transformed request up to the last point where both
// the effective headers and upstream URL are known. Do not re-read a closed
// reader on a fallback, or run model conversion / overrides a second time.
type Body struct {
	*bytes.Reader
	turn       *Turn
	params     []byte
	overridden bool
}

func (t *Turn) Body(params []byte, overridden bool) *Body {
	return &Body{Reader: bytes.NewReader(params), turn: t, params: params, overridden: overridden}
}

func setBeta(h http.Header, enabled bool) {
	var keep []string
	for _, value := range h.Values("Anthropic-Beta") {
		for _, part := range strings.Split(value, ",") {
			token := strings.TrimSpace(part)
			if token != "" && !strings.HasPrefix(strings.ToLower(token), "message-threads-") {
				keep = append(keep, token)
			}
		}
	}
	if enabled {
		keep = append(keep, Beta)
	}
	if len(keep) == 0 {
		h.Del("Anthropic-Beta")
	} else {
		h.Set("Anthropic-Beta", strings.Join(keep, ","))
	}
}

// A successful create has no standardized acknowledgement. A third-party API
// can silently discard thread. Never entrust it with a bare delta on HTTP 200
// alone. Transparent gateways can advertise support or be marked native.
func confirmed(req *http.Request, resp *http.Response, mode string) bool {
	if hint := resp.Header.Get(CapabilityHeader); hint != "" {
		return hint == "1" || strings.EqualFold(hint, "true")
	}
	if mode == dto.ClaudeMessageThreadsModeNative || (req.URL.Scheme == "https" && strings.EqualFold(req.URL.Hostname(), "api.anthropic.com")) {
		return true
	}
	for _, token := range strings.Split(resp.Header.Get("Anthropic-Beta"), ",") {
		if strings.TrimSpace(token) == Beta {
			return true
		}
	}
	return false
}

// Bind a continuation to the channel, its final credentials and the fixed
// protocol fields. A key rotation in the same pool counts as a channel change.
func binding(req *http.Request, info *relaycommon.RelayInfo, fields map[string]json.RawMessage) (route, fingerprint string) {
	betas := strings.Split(req.Header.Get("Anthropic-Beta"), ",")
	sort.Strings(betas)
	data, err := common.Marshal([]any{info.ChannelId, info.ChannelType, info.ApiKey, info.Organization, info.ChannelSetting.Proxy, info.ChannelSetting.EffectiveClaudeMessageThreadsMode(),
		req.URL.String(), req.Host, req.Header.Get("X-Api-Key"), req.Header.Get("Authorization"), req.Header.Get("Anthropic-Workspace-Id"),
		req.Header.Get("Anthropic-Version"), betas, fields["model"]})
	if err != nil {
		return "", ""
	}
	route = common.GenerateHMAC(string(data))
	fixed := make(map[string]json.RawMessage)
	for _, key := range []string{"system", "tools", "tool_choice", "thinking", "output_config", "mcp_servers", "context_management", "cache_control", "fallbacks"} {
		if raw := fields[key]; len(raw) > 0 {
			fixed[key] = raw
		}
	}
	if skills := gjson.GetBytes(fields["container"], "skills"); skills.Exists() {
		fixed["skills"] = json.RawMessage(skills.Raw)
	}
	// MCP authorization tokens may refresh between turns. The server list
	// itself stays fixed. Never change the actual outbound credentials.
	if servers := fixed["mcp_servers"]; len(servers) > 0 {
		var items []map[string]json.RawMessage
		if common.Unmarshal(servers, &items) == nil {
			for _, item := range items {
				delete(item, "authorization_token")
			}
			fixed["mcp_servers"], err = common.Marshal(items)
			if err != nil {
				return "", ""
			}
		}
	}
	// Claude Code may re-send its CLI billing line with a different per-call
	// checksum. It isn't a change to the user's system instructions.
	if first := gjson.GetBytes(fixed["system"], "0.text").String(); strings.HasPrefix(first, "x-anthropic-billing-header: cc_version=") && !strings.ContainsAny(first, "\r\n") {
		if system, err := sjson.DeleteBytes(fixed["system"], "0"); err == nil {
			fixed["system"] = system
		}
	}
	data, err = common.Marshal(fixed)
	if err != nil {
		return "", ""
	}
	return route, common.GenerateHMAC(route + string(data))
}

func (b *Body) Do(c *gin.Context, req *http.Request, info *relaycommon.RelayInfo, send func(*http.Request) (*http.Response, error)) (*http.Response, error) {
	t := b.turn
	var fields map[string]json.RawMessage
	if err := common.Unmarshal(b.params, &fields); err != nil {
		return nil, err
	}
	delete(fields, "thread")
	if !b.overridden {
		// In the common case these are just slice references. A successful
		// continuation never needs to serialize the entire history.
		fields["messages"] = t.input.Messages
		if len(t.input.Tools) != 0 {
			fields["tools"] = t.input.Tools
		}
	}
	mode := info.ChannelSetting.EffectiveClaudeMessageThreadsMode()
	setBeta(req.Header, true)
	route, fingerprint := binding(req, info, fields)
	t.binding = fingerprint
	_, unsupported, _ := unsupportedRoutes.Get(route)
	operation := "create"
	switch {
	case b.overridden && !sameMessages(fields["messages"], t.input.Messages):
		// A channel rule rewrote the conversation. Do not reuse that state
		// when the rule changes, or cache it as an unsupported upstream.
		operation = "bridge"
		t.binding = ""
	case mode == dto.ClaudeMessageThreadsModeBridge || unsupported || t.binding == "" || t.binding == t.previousBridge:
		operation = "bridge"
	case t.previousID != "" && t.binding == t.previousBinding:
		operation = "continue"
	}
	// At most continue -> create -> bridge. Only explicit protocol rejections
	// are retried here. HTTP/transport failures stay with the outer relay.
	var remember, replayed bool
	for {
		data, err := t.requestBody(fields, operation)
		if err != nil {
			return nil, err
		}
		r := req.Clone(req.Context())
		setBeta(r.Header, operation != "bridge")
		reader, size, closer, err := relaycommon.NewOutboundJSONBody(data)
		if err != nil {
			return nil, err
		}
		r.Body = io.NopCloser(reader)
		r.ContentLength = size
		r.GetBody = nil
		info.UpstreamRequestBodySize = r.ContentLength
		c.Set("claude_thread_mode", operation)
		resp, err := send(r)
		_ = closer.Close()
		if err != nil {
			return nil, err
		}
		if resp.StatusCode == http.StatusOK {
			t.native = operation != "bridge" && confirmed(r, resp, mode)
			t.input.Replayed = t.native && replayed
			if remember {
				unsupportedRoutes.Set(route, true)
			}
			return resp, nil
		}
		if operation == "bridge" || req.Context().Err() != nil {
			return resp, nil
		}
		next, rejected := recovery(resp, operation)
		if next == "" {
			return resp, nil
		}
		if next == "create" && t.previousReplay {
			// If a just-recreated thread is already unavailable, this route
			// cannot retain this conversation. Stop probing on every turn.
			next = "bridge"
		}
		resp.Body.Close()
		remember = rejected
		replayed = next == "create"
		operation = next
	}
}

// Comparing the final messages guards against parameter overrides that change
// historical items. In that case the transformed full request must win.
func sameMessages(actual, expected json.RawMessage) bool {
	if bytes.Equal(actual, expected) {
		return true
	}
	a, err := common.Marshal(actual)
	if err != nil {
		return false
	}
	b, err := common.Marshal(expected)
	return err == nil && bytes.Equal(a, b)
}

func (t *Turn) requestBody(full map[string]json.RawMessage, operation string) ([]byte, error) {
	fields := make(map[string]json.RawMessage, len(full)+1)
	for k, v := range full {
		fields[k] = v
	}
	switch operation {
	case "create":
		fields["thread"] = json.RawMessage(`{"type":"create"}`)
	case "continue":
		delete(fields, "system")
		delete(fields, "tools")
		fields["messages"] = t.delta
		thread, err := common.Marshal(map[string]string{"type": "continue", "previous_message_id": t.previousID})
		if err != nil {
			return nil, err
		}
		fields["thread"] = thread
	case "bridge":
	default:
		return nil, fmt.Errorf("invalid thread operation %q", operation)
	}
	return common.Marshal(fields)
}

type replayBody struct {
	io.Reader
	io.Closer
}

// Only consume a small error prefix, and restore it for the regular relay
// error handler when the failure is unrelated (e.g. a model-not-found 404).
func recovery(resp *http.Response, operation string) (next string, unsupported bool) {
	switch resp.StatusCode {
	case http.StatusBadRequest, http.StatusNotFound, http.StatusUnprocessableEntity, http.StatusNotImplemented:
	default:
		return "", false
	}
	prefix, err := io.ReadAll(io.LimitReader(resp.Body, 64<<10))
	resp.Body = &replayBody{Reader: io.MultiReader(bytes.NewReader(prefix), resp.Body), Closer: resp.Body}
	if err != nil {
		return "", false
	}
	for _, path := range []string{"error.details.error_code", "error.code", "error.type", "code"} {
		switch gjson.GetBytes(prefix, path).String() {
		case "thread_not_found", "thread_fingerprint_mismatch", "thread_already_continued", "thread_continue_in_flight":
			if operation == "continue" {
				return "create", false
			}
			return "bridge", false
		case "thread_unsupported_request":
			return "bridge", false
		case "unsupported_thread":
			return "bridge", true
		}
	}
	msg := string(prefix)
	if gjson.ValidBytes(prefix) {
		// A validation error can echo the entire request, including user
		// messages. Match only error metadata, never the echoed input.
		var parts []string
		for _, path := range []string{"error.message", "error.param", "error.code", "error.type", "message", "detail.0.loc", "detail.0.msg"} {
			parts = append(parts, gjson.GetBytes(prefix, path).String())
		}
		msg = strings.Join(parts, " ")
	}
	msg = strings.ToLower(msg)
	if operation == "continue" && (strings.Contains(msg, "thread_not_found") || strings.Contains(msg, "thread not found")) {
		return "create", false
	}
	if strings.Contains(msg, "thread") || strings.Contains(msg, "previous_message_id") {
		for _, phrase := range []string{"not support", "unsupported", "unknown", "unrecognized", "unexpected", "extra inputs", "extra fields", "not permitted", "not allowed", "invalid field", "invalid beta", "not implemented", "not available", "not enabled"} {
			if strings.Contains(msg, phrase) {
				return "bridge", operation == "create"
			}
		}
		if strings.Contains(msg, "message-threads-") || strings.Contains(msg, "previous_message_id") {
			return "bridge", false
		}
	}
	return "", false
}
