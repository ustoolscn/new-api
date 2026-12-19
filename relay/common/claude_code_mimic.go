package common

import (
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"regexp"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/setting/model_setting"
	"github.com/gin-gonic/gin"
)

const (
	ClaudeCodeDefaultCLIVersion   = model_setting.DefaultClaudeCodeCLIVersion
	ClaudeCodeDefaultUserAgent    = "claude-cli/" + ClaudeCodeDefaultCLIVersion + " (external, cli)"
	ClaudeCodeDefaultApp          = model_setting.DefaultClaudeCodeApp
	ClaudeCodeDefaultAnthropicVer = model_setting.DefaultClaudeCodeAnthropicVer
	ClaudeCodeDefaultSystemPrompt = "You are Claude Code, Anthropic's official CLI for Claude."
	ClaudeCodeDirectBrowserAccess = model_setting.DefaultClaudeCodeBrowserAccess
)

var (
	claudeCodeUAPattern        = regexp.MustCompile(`(?i)^claude-cli/\d+\.\d+\.\d+`)
	claudeCodeLegacyUserIDExpr = regexp.MustCompile(`^user_[a-fA-F0-9]{64}_account_[a-fA-F0-9-]*_session_[a-fA-F0-9-]{36}$`)
)

// ShouldMimicClaudeCode reports whether requests routed to this channel should
// be normalized/mimicked as official Claude Code CLI traffic.
func ShouldMimicClaudeCode(info *RelayInfo) bool {
	if info == nil || info.ChannelMeta == nil {
		return false
	}
	return info.ApiType == constant.APITypeAnthropic && info.ChannelOtherSettings.ClaudeCodeMimic
}

// IsClaudeCodeUserAgent checks whether a User-Agent matches official Claude Code CLI.
func IsClaudeCodeUserAgent(ua string) bool {
	return claudeCodeUAPattern.MatchString(strings.TrimSpace(ua))
}

// IsIncomingClaudeCodeRequest reports whether the inbound request came from an
// official Claude Code client (never true for synthetic channel tests/probes).
func IsIncomingClaudeCodeRequest(c *gin.Context, info *RelayInfo) bool {
	if info == nil || info.IsChannelTest || c == nil || c.Request == nil {
		return false
	}
	return IsClaudeCodeUserAgent(c.Request.Header.Get("User-Agent"))
}

// EnsureClaudeCodeSessionID returns a per-request session UUID shared between
// X-Claude-Code-Session-Id and metadata.user_id.
func EnsureClaudeCodeSessionID(c *gin.Context, info *RelayInfo) string {
	if info != nil && info.ClaudeCodeSessionID != "" {
		return info.ClaudeCodeSessionID
	}
	if info != nil && !info.IsChannelTest && c != nil && c.Request != nil {
		if existing := strings.TrimSpace(c.Request.Header.Get("X-Claude-Code-Session-Id")); existing != "" {
			info.ClaudeCodeSessionID = existing
			return existing
		}
	}
	sessionID := generateUUIDv4()
	if info != nil {
		info.ClaudeCodeSessionID = sessionID
	}
	return sessionID
}

// BuildClaudeCodeDeviceID derives a deterministic 64-hex device_id scoped to the
// channel and caller so upstream sticky sessions and prompt caches stay stable.
func BuildClaudeCodeDeviceID(info *RelayInfo) string {
	seed := "new-api-cc-default"
	if info != nil {
		if info.IsChannelTest {
			seed = fmt.Sprintf("new-api-cc-probe:%d", info.ChannelId)
		} else {
			seed = fmt.Sprintf("new-api-cc-user:%d:%d:%d", info.ChannelId, info.UserId, info.TokenId)
		}
	}
	sum := sha256.Sum256([]byte(seed))
	return hex.EncodeToString(sum[:])
}

func generateUUIDv4() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		sum := sha256.Sum256([]byte("new-api-cc-fallback-session"))
		copy(b[:], sum[:16])
	}
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return fmt.Sprintf("%08x-%04x-%04x-%04x-%012x",
		b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}

func mergeAnthropicBetaHeader(existing string, required []string) string {
	var items []string
	seen := make(map[string]struct{})
	add := func(raw string) {
		for _, part := range strings.Split(raw, ",") {
			token := strings.TrimSpace(part)
			if token == "" {
				continue
			}
			lower := strings.ToLower(token)
			if _, ok := seen[lower]; ok {
				continue
			}
			seen[lower] = struct{}{}
			items = append(items, token)
		}
	}
	add(existing)
	for _, req := range required {
		add(req)
	}
	return strings.Join(items, ",")
}

// ApplyClaudeCodeMimicHeaders populates required Claude Code headers on the
// outbound request using the live auto-updated Claude Code client profile. It
// runs after wildcard header passthrough and before explicit channel
// header_override entries so explicit overrides still take precedence.
func ApplyClaudeCodeMimicHeaders(req *http.Request, c *gin.Context, info *RelayInfo) {
	if req == nil || !ShouldMimicClaudeCode(info) {
		return
	}
	profile := model_setting.GetClaudeCodeClientProfile()
	incomingCC := IsIncomingClaudeCodeRequest(c, info)
	var inHdr http.Header
	if !info.IsChannelTest && c != nil && c.Request != nil {
		inHdr = c.Request.Header
	}

	// 1. User-Agent: preserve valid claude-cli UA from real CC clients; otherwise mimic latest CLI.
	if !IsClaudeCodeUserAgent(req.Header.Get("User-Agent")) {
		if incomingCC && inHdr != nil {
			req.Header.Set("User-Agent", strings.TrimSpace(inHdr.Get("User-Agent")))
		} else {
			req.Header.Set("User-Agent", profile.UserAgent())
		}
	}

	// 2. x-app
	if incomingCC && inHdr != nil {
		if v := strings.TrimSpace(inHdr.Get("x-app")); v != "" {
			req.Header.Set("x-app", v)
		} else if strings.TrimSpace(req.Header.Get("x-app")) == "" {
			req.Header.Set("x-app", profile.App)
		}
	} else {
		req.Header.Set("x-app", profile.App)
	}

	// 3. anthropic-version
	if strings.TrimSpace(req.Header.Get("anthropic-version")) == "" {
		ver := ""
		if inHdr != nil {
			ver = strings.TrimSpace(inHdr.Get("anthropic-version"))
		}
		if ver == "" {
			ver = profile.AnthropicVersion
		}
		req.Header.Set("anthropic-version", ver)
	}

	// 4. anthropic-beta
	existingBeta := strings.TrimSpace(req.Header.Get("anthropic-beta"))
	if existingBeta == "" && inHdr != nil {
		existingBeta = strings.TrimSpace(inHdr.Get("anthropic-beta"))
	}
	if incomingCC && existingBeta != "" {
		// Real CC client already sent its exact beta set; ensure claude-code token exists without altering other flags.
		req.Header.Set("anthropic-beta", mergeAnthropicBetaHeader(existingBeta, profile.AnthropicBetas[:1]))
	} else {
		req.Header.Set("anthropic-beta", mergeAnthropicBetaHeader(existingBeta, profile.AnthropicBetas))
	}

	// 5. anthropic-dangerous-direct-browser-access
	if strings.TrimSpace(req.Header.Get("anthropic-dangerous-direct-browser-access")) == "" {
		val := ""
		if incomingCC && inHdr != nil {
			val = strings.TrimSpace(inHdr.Get("anthropic-dangerous-direct-browser-access"))
		}
		if val == "" {
			val = profile.DirectBrowserAccess
		}
		req.Header.Set("anthropic-dangerous-direct-browser-access", val)
	}

	// 6. X-Claude-Code-Session-Id (kept aligned with metadata.user_id.session_id)
	if strings.TrimSpace(req.Header.Get("X-Claude-Code-Session-Id")) == "" {
		req.Header.Set("X-Claude-Code-Session-Id", EnsureClaudeCodeSessionID(c, info))
	}

	// 7. X-Stainless-* headers: preserve real CC values, normalize non-CC clients (e.g. Python SDK).
	for _, pair := range profile.StainlessHeaders() {
		key, defVal := pair[0], pair[1]
		if incomingCC {
			if strings.TrimSpace(req.Header.Get(key)) == "" {
				if inHdr != nil {
					if v := strings.TrimSpace(inHdr.Get(key)); v != "" {
						req.Header.Set(key, v)
						continue
					}
				}
				req.Header.Set(key, defVal)
			}
		} else {
			req.Header.Set(key, defVal)
		}
	}
}

func hasClaudeCodeSystemBlock(entries []any) bool {
	for _, item := range entries {
		m, ok := item.(map[string]any)
		if !ok {
			continue
		}
		text, ok := m["text"].(string)
		if !ok || strings.TrimSpace(text) == "" {
			continue
		}
		if strings.HasPrefix(text, "x-anthropic-billing-header") && strings.Contains(text, "cc_entrypoint=") {
			return true
		}
		if strings.Contains(text, "You are Claude Code") || strings.Contains(text, "Claude Agent SDK") {
			return true
		}
	}
	return false
}

func isValidClaudeCodeMetadataUserID(raw string) bool {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return false
	}
	if raw[0] == '{' {
		var parsed struct {
			DeviceID  string `json:"device_id"`
			SessionID string `json:"session_id"`
		}
		if err := json.Unmarshal([]byte(raw), &parsed); err != nil {
			return false
		}
		return strings.TrimSpace(parsed.DeviceID) != "" && strings.TrimSpace(parsed.SessionID) != ""
	}
	return claudeCodeLegacyUserIDExpr.MatchString(raw)
}

func formatClaudeCodeMetadataUserID(deviceID, sessionID string) string {
	b, _ := json.Marshal(struct {
		DeviceID    string `json:"device_id"`
		AccountUUID string `json:"account_uuid"`
		SessionID   string `json:"session_id"`
	}{
		DeviceID:    deviceID,
		AccountUUID: "",
		SessionID:   sessionID,
	})
	return string(b)
}

// ApplyClaudeCodeMimicBody ensures an Anthropic /v1/messages JSON payload contains
// a valid Claude Code system prompt array and metadata.user_id while preserving
// caller-supplied system instructions, messages, tools, cache controls, and model.
func ApplyClaudeCodeMimicBody(jsonData []byte, c *gin.Context, info *RelayInfo) ([]byte, error) {
	if len(jsonData) == 0 || !ShouldMimicClaudeCode(info) {
		return jsonData, nil
	}

	var body map[string]any
	dec := json.NewDecoder(bytes.NewReader(jsonData))
	dec.UseNumber()
	if err := dec.Decode(&body); err != nil || body == nil {
		return jsonData, err
	}

	// Keep mapped upstream model name aligned when modifying pass-through bodies.
	if info.IsModelMapped && strings.TrimSpace(info.UpstreamModelName) != "" {
		body["model"] = info.UpstreamModelName
	}

	// 1. Ensure system is a JSON array containing a Claude Code identity block.
	ccBlock := map[string]any{
		"type": "text",
		"text": ClaudeCodeDefaultSystemPrompt,
	}
	switch sys := body["system"].(type) {
	case nil:
		body["system"] = []any{ccBlock}
	case string:
		trimmed := strings.TrimSpace(sys)
		if trimmed == "" {
			body["system"] = []any{ccBlock}
		} else if strings.Contains(trimmed, "You are Claude Code") || strings.Contains(trimmed, "Claude Agent SDK") {
			body["system"] = []any{map[string]any{"type": "text", "text": sys}}
		} else {
			body["system"] = []any{
				ccBlock,
				map[string]any{"type": "text", "text": sys},
			}
		}
	case []any:
		if !hasClaudeCodeSystemBlock(sys) {
			body["system"] = append([]any{ccBlock}, sys...)
		}
	default:
		body["system"] = []any{ccBlock}
	}

	// 2. Ensure metadata.user_id conforms to Claude Code format.
	metadata, _ := body["metadata"].(map[string]any)
	if metadata == nil {
		metadata = map[string]any{}
	}
	existingUserID, _ := metadata["user_id"].(string)
	if !isValidClaudeCodeMetadataUserID(existingUserID) {
		metadata["user_id"] = formatClaudeCodeMetadataUserID(
			BuildClaudeCodeDeviceID(info),
			EnsureClaudeCodeSessionID(c, info),
		)
	}
	body["metadata"] = metadata

	// 3. Ensure max_tokens is positive for Anthropic /v1/messages.
	needsMaxTokens := true
	if rawMax, ok := body["max_tokens"]; ok && rawMax != nil {
		switch v := rawMax.(type) {
		case json.Number:
			if n, err := strconv.ParseInt(v.String(), 10, 64); err == nil && n > 0 {
				needsMaxTokens = false
			}
		case float64:
			if v > 0 {
				needsMaxTokens = false
			}
		case int:
			if v > 0 {
				needsMaxTokens = false
			}
		case int64:
			if v > 0 {
				needsMaxTokens = false
			}
		}
	}
	if needsMaxTokens {
		modelName, _ := body["model"].(string)
		defaultMax := model_setting.GetClaudeSettings().GetDefaultMaxTokens(modelName)
		if defaultMax <= 0 {
			defaultMax = 4096
		}
		body["max_tokens"] = defaultMax
	}

	return common.Marshal(body)
}
