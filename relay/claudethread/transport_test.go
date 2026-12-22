package claudethread

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/dto"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestMessageThreadCapability(t *testing.T) {
	for _, tc := range []struct {
		url, mode, hint, echo string
		want                  bool
	}{
		{"https://api.anthropic.com/v1/messages", "auto", "", "", true},
		{"https://example.org/v1/messages", "auto", "", "", false},
		{"https://example.org/v1/messages", "auto", "1", "", true},
		{"https://example.org/v1/messages", "auto", "", "other-beta, " + Beta, true},
		{"https://example.org/v1/messages", "native", "", "", true},
		{"https://example.org/v1/messages", "native", "0", "", false},
	} {
		r := httptest.NewRequest("POST", tc.url, nil)
		reply := &http.Response{Header: make(http.Header)}
		reply.Header.Set(CapabilityHeader, tc.hint)
		reply.Header.Set("Anthropic-Beta", tc.echo)
		assert.Equal(t, tc.want, confirmed(r, reply, tc.mode), tc)
	}
}

func TestMessageThreadRecoveryOnlyForProtocolErrors(t *testing.T) {
	for _, tc := range []struct {
		status                int
		operation, body, next string
		cache                 bool
	}{
		{400, "continue", `{"error":{"details":{"error_code":"thread_fingerprint_mismatch"}}}`, "create", false},
		{400, "continue", `{"error":{"code":"thread_already_continued"}}`, "create", false},
		{400, "continue", `{"error":{"type":"thread_continue_in_flight"}}`, "create", false},
		{404, "continue", `{"error":{"details":{"error_code":"thread_not_found"}}}`, "create", false},
		{400, "continue", `{"error":{"details":{"error_code":"thread_unsupported_request"}}}`, "bridge", false},
		{422, "create", `{"detail":[{"loc":["body","thread"],"msg":"Extra inputs are not permitted"}]}`, "bridge", true},
		{400, "create", `{"error":{"type":"unsupported_beta","message":"unknown message-threads-2026-08-12"}}`, "bridge", true},
		{400, "create", `{"error":{"code":"unsupported_beta","message":"unknown another-beta"}}`, "", false},
		{400, "create", `{"error":{"message":"invalid model","request":{"messages":[{"content":"unknown thread"}]}}}`, "", false},
		{404, "continue", `{"error":{"type":"not_found_error","message":"unknown model"}}`, "", false},
		{401, "continue", "unsupported thread", "", false},
		{429, "continue", "thread_not_found", "", false},
		{500, "continue", "thread_not_found", "", false},
		{400, "create", strings.Repeat("x", 70<<10), "", false},
	} {
		resp := &http.Response{StatusCode: tc.status, Body: io.NopCloser(strings.NewReader(tc.body))}
		next, cache := recovery(resp, tc.operation)
		assert.Equal(t, tc.next, next)
		assert.Equal(t, tc.cache, cache)
		raw, err := io.ReadAll(resp.Body)
		require.NoError(t, err)
		require.NoError(t, resp.Body.Close())
		assert.Equal(t, tc.body, string(raw))
	}
}

func TestMessageThreadFingerprint(t *testing.T) {
	req := httptest.NewRequest("POST", "https://example.org/v1/messages", nil)
	req.Header.Set("X-Api-Key", "upstream-a")
	req.Header.Set("Anthropic-Beta", "beta-b,beta-a")
	info := &relaycommon.RelayInfo{ChannelMeta: &relaycommon.ChannelMeta{ChannelId: 7, ChannelSetting: dto.ChannelSettings{ClaudeMessageThreadsMode: " AUTO "}}}
	fields := map[string]json.RawMessage{
		"model":       []byte(`"test"`),
		"system":      []byte(`[{"type":"text","text":"x-anthropic-billing-header: cc_version=1; cch=1"},{"type":"text","text":"sys"}]`),
		"mcp_servers": []byte(`[{"name":"server","authorization_token":"old"}]`),
		"max_tokens":  []byte("1024"),
	}
	route, original := binding(req, info, fields)
	require.NotEmpty(t, original)
	req.Header.Set("Anthropic-Beta", "beta-a,beta-b")
	info.ChannelSetting.ClaudeMessageThreadsMode = ""
	fields["system"] = []byte(`[{"type":"text","text":"x-anthropic-billing-header: cc_version=1; cch=2"},{"type":"text","text":"sys"}]`)
	fields["max_tokens"] = []byte("256")
	fields["mcp_servers"] = []byte(`[{"name":"server","authorization_token":"new"}]`)
	newRoute, updated := binding(req, info, fields)
	assert.Equal(t, route, newRoute)
	assert.Equal(t, original, updated)
	assert.Contains(t, string(fields["mcp_servers"]), `"new"`)
	fields["system"] = []byte(`"new instructions"`)
	newRoute, updated = binding(req, info, fields)
	assert.Equal(t, route, newRoute)
	assert.NotEqual(t, original, updated)
	req.Header.Set("X-Api-Key", "upstream-b")
	newRoute, _ = binding(req, info, fields)
	assert.NotEqual(t, route, newRoute)
}
