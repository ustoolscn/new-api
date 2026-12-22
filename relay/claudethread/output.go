package claudethread

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/types"
	"github.com/tidwall/gjson"
)

// Observe the client-facing Messages representation after protocol conversion.
// A stream is replayable only after message_stop, never on EOF or a delta.
type output struct {
	id, reason              string
	blocks                  []*block
	bytes                   int64
	sent, complete, invalid bool
}

type block struct {
	fields                                       map[string]json.RawMessage
	text, thinking, signature, input, compaction strings.Builder
	citations                                    []json.RawMessage
	done                                         bool
}

func (t *Turn) BeginAttempt() {
	t.native = false
	t.binding = ""
	t.output = output{}
}

func (t *Turn) Sent() bool     { return t.output.sent }
func (t *Turn) Complete() bool { return t.output.complete }

func (t *Turn) Interrupted(ctx context.Context) *types.NewAPIError {
	if err := ctx.Err(); err != nil {
		status := 499
		if errors.Is(err, context.DeadlineExceeded) {
			status = http.StatusGatewayTimeout
		}
		return types.NewErrorWithStatusCode(err, types.ErrorCodeBadResponse, status, types.ErrOptionWithSkipRetry())
	}
	return types.NewErrorWithStatusCode(errors.New("upstream ended before completing a Messages response"), types.ErrorCodeBadResponse, http.StatusBadGateway)
}

func (t *Turn) ObserveMessage(ctx context.Context, body []byte) {
	var msg struct {
		ID         string
		Type       string
		Role       string
		StopReason string `json:"stop_reason"`
		Content    json.RawMessage
	}
	if common.Unmarshal(body, &msg) != nil || msg.Type != "message" || msg.Role != "assistant" || common.GetJsonType(msg.Content) != "array" {
		return
	}
	t.commit(ctx, msg.ID, msg.StopReason, msg.Content)
	t.output.sent = t.output.complete
}

func (t *Turn) ObserveEvent(ctx context.Context, typ string, body []byte) {
	out := &t.output
	if out.complete || typ == "ping" {
		return
	}
	out.sent = true
	if typ == "message_stop" {
		if out.id == "" {
			return
		}
		content := make([]json.RawMessage, 0, len(out.blocks))
		for _, b := range out.blocks {
			if !b.done {
				out.invalid = true
				break
			}
			raw, err := common.Marshal(b.fields)
			if err != nil {
				out.invalid = true
				break
			}
			content = append(content, raw)
		}
		raw, err := common.Marshal(content)
		if err != nil {
			out.invalid = true
		}
		t.commit(ctx, out.id, out.reason, raw)
		return
	}
	if typ == "message_start" {
		if out.id != "" {
			out.invalid = true
			return
		}
		out.id = gjson.GetBytes(body, "message.id").String()
		if gjson.GetBytes(body, "message.content.#").Int() != 0 {
			out.invalid = true
		}
		return
	}
	if typ == "message_delta" {
		if reason := gjson.GetBytes(body, "delta.stop_reason").String(); reason != "" {
			out.reason = reason
		}
		return
	}
	if out.invalid {
		return
	}
	out.bytes += int64(len(body))
	if out.bytes > historyLimit() {
		out.invalid = true
		out.blocks = nil
		return
	}
	if !strings.HasPrefix(typ, "content_block_") {
		return
	}
	index := gjson.GetBytes(body, "index")
	i := index.Int()
	if out.id == "" || index.Type != gjson.Number || i < 0 || i > int64(len(out.blocks)) {
		out.invalid = true
		return
	}
	if typ == "content_block_start" {
		b := &block{}
		if i != int64(len(out.blocks)) || common.UnmarshalJsonStr(gjson.GetBytes(body, "content_block").Raw, &b.fields) != nil || b.fields == nil {
			out.invalid = true
			return
		}
		out.blocks = append(out.blocks, b)
		return
	}
	if i == int64(len(out.blocks)) || out.blocks[i].done {
		out.invalid = true
		return
	}
	b := out.blocks[i]
	switch typ {
	case "content_block_delta":
		d := gjson.GetBytes(body, "delta")
		switch d.Get("type").String() {
		case "text_delta":
			b.text.WriteString(d.Get("text").String())
		case "thinking_delta":
			b.thinking.WriteString(d.Get("thinking").String())
		case "signature_delta":
			b.signature.WriteString(d.Get("signature").String())
		case "input_json_delta":
			b.input.WriteString(d.Get("partial_json").String())
		case "compaction_delta":
			b.compaction.WriteString(d.Get("content").String())
		case "citations_delta":
			b.citations = append(b.citations, json.RawMessage(d.Get("citation").Raw))
		default:
			// Prefer an explicit replay request to silently dropping new data.
			out.invalid = true
		}
	case "content_block_stop":
		b.done = true
		if !b.finish() {
			out.invalid = true
		}
	}
}

func (b *block) finish() bool {
	for field, added := range map[string]string{"text": b.text.String(), "thinking": b.thinking.String(), "signature": b.signature.String(), "content": b.compaction.String()} {
		if added != "" {
			original := gjson.ParseBytes(b.fields[field]).String()
			b.fields[field], _ = common.Marshal(original + added)
		}
	}
	if b.input.Len() > 0 {
		raw := []byte(b.input.String())
		if !gjson.ValidBytes(raw) || common.GetJsonType(raw) != "object" {
			return false
		}
		b.fields["input"] = raw
	}
	if len(b.citations) > 0 {
		var previous []json.RawMessage
		if raw := b.fields["citations"]; len(raw) > 0 && common.Unmarshal(raw, &previous) != nil {
			return false
		}
		encoded, err := common.Marshal(append(previous, b.citations...))
		if err != nil {
			return false
		}
		b.fields["citations"] = encoded
	}
	return true
}
