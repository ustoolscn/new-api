package claudethread

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/types"
	"github.com/gin-gonic/gin"
	"github.com/tidwall/gjson"
	"github.com/tidwall/sjson"
)

const contextKey = "claude_message_thread"

// Turn holds the client's logical history, independent of channel mapping,
// provider-specific prompts, and any failed attempts on this request.
type Turn struct {
	owner           string
	previousID      string
	previousBinding string
	previousBridge  string
	previousReplay  bool
	release         func(bool)
	input           snapshot
	delta           json.RawMessage
	native          bool
	binding         string
	output          output
}

func FromContext(c *gin.Context) *Turn {
	if c == nil {
		return nil
	}
	v, _ := c.Get(contextKey)
	turn, _ := v.(*Turn)
	return turn
}

func threadError(status int, code, message string) *types.NewAPIError {
	detail := types.ClaudeError{Type: "invalid_request_error", Message: message}
	if status == http.StatusNotFound {
		detail.Type = "not_found_error"
	}
	if code != "" {
		detail.Details = &types.ClaudeErrorDetails{ErrorCode: code}
	}
	return types.WithClaudeError(detail, status, types.ErrOptionWithSkipRetry())
}

func notFound() *types.NewAPIError {
	return threadError(http.StatusNotFound, "thread_not_found", "No thread state was found for the requested previous_message_id. Replay the full conversation with thread.type=create.")
}

func validID(id string) bool {
	if len(id) == 0 || len(id) > 512 {
		return false
	}
	for _, ch := range id {
		if ch < 33 || ch > 126 {
			return false
		}
	}
	return true
}

func (t *Turn) key(id string) string {
	return "claude-thread:v1:{" + common.GenerateHMAC(t.owner+id) + "}"
}

// Prepare restores the full request before moderation, token estimation and
// pre-consumption. Never resolve a client-supplied ID against a shared upstream
// credential unless we have its authenticated replay copy.
func Prepare(c *gin.Context, req *dto.ClaudeRequest) (*Turn, *types.NewAPIError) {
	if req.Thread == nil {
		return nil, nil
	}
	param := req.Thread
	switch param.Type {
	case "create":
		if param.PreviousMessageID != nil {
			return nil, threadError(400, "", "thread.create cannot include previous_message_id")
		}
	case "continue":
		if param.PreviousMessageID == nil || !validID(*param.PreviousMessageID) {
			return nil, threadError(400, "", "thread.continue requires a valid previous_message_id")
		}
	default:
		return nil, threadError(400, "", "thread.type must be create or continue")
	}
	userID := common.GetContextKeyInt(c, constant.ContextKeyUserId)
	tokenID := common.GetContextKeyInt(c, constant.ContextKeyTokenId)
	if userID <= 0 || tokenID <= 0 {
		return nil, notFound()
	}
	t := &Turn{owner: fmt.Sprintf("%d:%d:", userID, tokenID)}
	var fields struct{ Messages, System, Tools json.RawMessage }
	if err := common.UnmarshalBodyReusable(c, &fields); err != nil || common.GetJsonType(fields.Messages) != "array" {
		return nil, threadError(400, "", "Invalid thread messages")
	}
	t.delta = fields.Messages
	t.input = snapshot{Messages: fields.Messages, System: fields.System, Tools: fields.Tools}
	if param.Type == "continue" {
		t.previousID = *param.PreviousMessageID
		prev, release, err := acquire(c.Request.Context(), t.key(t.previousID))
		if errors.Is(err, errBusy) {
			return nil, threadError(400, "thread_continue_in_flight", "A continuation is already in progress for this message.")
		}
		if err != nil {
			return nil, notFound()
		}
		t.release = release
		if err := t.restore(req, prev); err != nil {
			t.Close()
			return nil, err
		}
	}
	// Protocol fields must never leak to other adaptors. Only the actual
	// Messages transport may re-attach thread and its beta after conversion.
	req.Thread = nil
	setBeta(c.Request.Header, false)
	c.Set(contextKey, t)
	// Another gateway can use this signal to distinguish thread support
	// from a proxy which accepts unknown JSON fields but discards them.
	c.Header(CapabilityHeader, "1")
	return t, nil
}

func (t *Turn) restore(req *dto.ClaudeRequest, prev *snapshot) *types.NewAPIError {
	if (len(req.Messages) == 0) != (prev.StopReason == "pause_turn") {
		return threadError(400, "", "Only a pause_turn response can be resumed with an empty messages array, and it requires one.")
	}
	// A client may repeat creation fields. Count only the effective ones.
	if len(t.input.System) == 0 {
		t.input.System = prev.System
	}
	if len(t.input.Tools) == 0 {
		t.input.Tools = prev.Tools
	}
	if t.input.size()+int64(len(prev.Messages)) > historyLimit() {
		return notFound()
	}
	var history []dto.ClaudeMessage
	if common.Unmarshal(prev.Messages, &history) != nil || len(history) == 0 {
		return notFound()
	}
	req.Messages = append(history, req.Messages...)
	t.input.Messages = joinMessages(prev.Messages, t.delta)
	if req.System == nil && len(t.input.System) > 0 {
		if common.Unmarshal(t.input.System, &req.System) != nil {
			return notFound()
		}
	}
	if req.Tools == nil && len(t.input.Tools) > 0 {
		if common.Unmarshal(t.input.Tools, &req.Tools) != nil {
			return notFound()
		}
	}
	t.previousBinding = prev.NativeBinding
	t.previousBridge = prev.BridgeBinding
	t.previousReplay = prev.Replayed
	return nil
}

// The validated arrays contain opaque blocks (including signed thinking,
// base64 media and arbitrary-precision tool arguments). Avoid float64 round trips.
func joinMessages(first, second json.RawMessage) json.RawMessage {
	tail := bytes.TrimSpace(second[1 : len(second)-1])
	if len(tail) == 0 {
		return first
	}
	b := make([]byte, 0, len(first)+len(tail)+1)
	b = append(b, first[:len(first)-1]...)
	b = append(b, ',')
	b = append(b, tail...)
	return append(b, ']')
}

// PatchPassthrough preserves opaque extensions, restoring the creation fields
// before any gateway-injected system prompt. Only the transport may add a
// thread to the upstream request, including with duplicate or mixed-case keys.
func (t *Turn) PatchPassthrough(body []byte, native bool) ([]byte, error) {
	var fields map[string]json.RawMessage
	if err := common.Unmarshal(body, &fields); err != nil {
		return nil, err
	}
	for key := range fields {
		switch strings.ToLower(key) {
		case "thread", "messages", "tools", "system":
			delete(fields, key)
		}
	}
	if len(t.input.System) > 0 {
		fields["system"] = t.input.System
	}
	if len(t.input.Tools) > 0 {
		fields["tools"] = t.input.Tools
	}
	if !native {
		fields["messages"] = t.input.Messages
	}
	return common.Marshal(fields)
}

// WithMessages lets channel overrides operate on the entire logical request.
func (t *Turn) WithMessages(body []byte) ([]byte, error) {
	return sjson.SetRawBytes(body, "messages", t.input.Messages)
}

func (t *Turn) Close() {
	if t.release != nil {
		t.release(false)
		t.release = nil
	}
}

// Prior message cache breakpoints must not accumulate when replaying many
// turns. Never edit cache_control inside a tool argument or result payload.
func stripMessageBreakpoints(messages json.RawMessage) json.RawMessage {
	if !bytes.Contains(messages, []byte(`"cache_control"`)) {
		return messages
	}
	// Splice only the affected blocks, in input order. Rewriting the full
	// history for each breakpoint would be quadratic for large payloads.
	var result []byte
	offset := 0
	for _, msg := range gjson.ParseBytes(messages).Array() {
		content := msg.Get("content")
		if !content.IsArray() {
			continue
		}
		for _, block := range content.Array() {
			if !block.Get("cache_control").Exists() {
				continue
			}
			edited, err := sjson.Delete(block.Raw, "cache_control")
			if err != nil || block.Index < offset || block.Index+len(block.Raw) > len(messages) {
				continue
			}
			if result == nil {
				result = make([]byte, 0, len(messages))
			}
			result = append(result, messages[offset:block.Index]...)
			result = append(result, edited...)
			offset = block.Index + len(block.Raw)
		}
	}
	if result == nil {
		return messages
	}
	return append(result, messages[offset:]...)
}

func (t *Turn) commit(ctx context.Context, id, reason string, content json.RawMessage) {
	if t.output.complete || ctx.Err() != nil {
		return
	}
	t.output.complete = true
	if !validID(id) || len(content) == 0 || t.output.invalid || reason == "refusal" || reason == "schema_enforcement_failed" {
		return
	}
	if t.input.size()+int64(len(content)) > historyLimit() {
		return
	}
	assistant, err := common.Marshal([]struct {
		Role    string          `json:"role"`
		Content json.RawMessage `json:"content"`
	}{{"assistant", content}})
	if err != nil {
		return
	}
	state := t.input
	state.Messages = joinMessages(stripMessageBreakpoints(state.Messages), assistant)
	state.StopReason = strings.Clone(reason)
	if t.native {
		state.NativeBinding = t.binding
	} else {
		state.BridgeBinding = t.binding
	}
	if err = save(ctx, t.key(id), &state); err != nil {
		logger.LogWarn(ctx, "Could not retain Messages history. The next continuation will require full replay.")
	}
	if t.release != nil {
		t.release(true)
		t.release = nil
	}
}
