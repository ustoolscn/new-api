package common

import (
	"strings"
	"time"

	"github.com/tidwall/gjson"
)

// ObserveStreamData runs on the upstream reader, before conversion or downstream
// writes. Keep event arrival distinct from useful output, even for tool-only turns.
func (info *RelayInfo) ObserveStreamData(data string) {
	if !info.FirstReasoningTime.IsZero() && !info.FirstTextTime.IsZero() && !info.FirstToolTime.IsZero() {
		return
	}
	at := time.Now()
	if info.FirstEventTime.IsZero() {
		info.FirstEventTime = at
	}
	text, tool, media, reasoning := streamOutput(data)
	if reasoning && info.FirstReasoningTime.IsZero() {
		info.FirstReasoningTime = at
	}
	if text && info.FirstTextTime.IsZero() {
		info.FirstTextTime = at
	}
	if tool && info.FirstToolTime.IsZero() {
		info.FirstToolTime = at
	}
	if (text || tool || media || reasoning) && info.FirstResponseTime.IsZero() {
		info.FirstResponseTime = at
	}
}

// A reasoning delta or summary counts as output. A thinking status, signature,
// encrypted blob or token count alone provides no observable reasoning text.
func streamOutput(data string) (text, tool, media, reasoning bool) {
	if !gjson.Valid(data) {
		return
	}
	event := gjson.Parse(data)
	if event.Get("error").IsObject() {
		return
	}
	switch event.Get("type").Str {
	case "response.reasoning_summary_text.delta", "response.reasoning_text.delta", "response.reasoning.delta":
		reasoning = hasPayload(event.Get("delta"))
	case "response.reasoning_summary_text.done", "response.reasoning_text.done", "response.reasoning.done":
		reasoning = hasPayload(event.Get("text"))
	case "response.reasoning_summary_part.added", "response.reasoning_summary_part.done":
		reasoning = hasPayload(event.Get("part.text"))
	case "response.output_text.delta", "response.text.delta", "response.refusal.delta":
		text = hasPayload(event.Get("delta"))
	case "response.output_text.done", "response.text.done":
		text = hasPayload(event.Get("text"))
	case "response.code_interpreter_call_code.delta", "response.function_call_arguments.delta", "response.custom_tool_call_input.delta", "response.mcp_call_arguments.delta":
		tool = hasPayload(event.Get("delta"))
	case "response.code_interpreter_call_code.done":
		tool = hasPayload(event.Get("code"))
	case "response.function_call_arguments.done", "response.mcp_call_arguments.done":
		tool = hasPayload(event.Get("arguments"))
	case "response.custom_tool_call_input.done":
		tool = hasPayload(event.Get("input"))
	case "response.output_item.added", "response.output_item.done":
		text, tool, media, reasoning = outputItem(event.Get("item"))
	case "response.content_part.added", "response.content_part.done":
		part := event.Get("part")
		text = visiblePart(part)
		reasoning = reasoningPart(part)
	case "response.completed", "response.done", "response.incomplete":
		// Some upstreams send a complete item without deltas.
		for _, item := range event.Get("response.output").Array() {
			t, f, m, r := outputItem(item)
			reasoning = reasoning || r
			text, tool, media = text || t, tool || f, media || m
		}
	case "response.audio.delta", "response.output_audio.delta", "audio.delta":
		media = hasPayload(event.Get("delta"))
	case "image_generation.partial_image", "image_generation.completed", "image_edit.partial_image", "image_edit.completed", "response.image_generation_call.partial_image":
		media = hasPayload(event.Get("b64_json")) || hasPayload(event.Get("partial_image_b64"))
	case "content_block_start":
		block := event.Get("content_block")
		text = visiblePart(block)
		reasoning = reasoningPart(block)
		switch block.Get("type").Str {
		case "tool_use", "server_tool_use", "mcp_tool_use":
			tool = hasPayload(block.Get("name"))
		}
	case "content_block_delta":
		delta := event.Get("delta")
		switch delta.Get("type").Str {
		case "thinking_delta":
			reasoning = hasPayload(delta.Get("thinking"))
		case "text_delta":
			text = hasPayload(delta.Get("text"))
		case "input_json_delta":
			tool = hasPayload(delta.Get("partial_json"))
		}
	default:
		for _, choice := range event.Get("choices").Array() {
			delta := choice.Get("delta")
			if !delta.Exists() {
				delta = choice.Get("message")
			}
			reasoning = reasoning || hasPayload(delta.Get("reasoning_content")) || hasPayload(delta.Get("reasoning"))
			for _, detail := range delta.Get("reasoning_details").Array() {
				reasoning = reasoning || reasoningPart(detail)
			}
			content := delta.Get("content")
			text = text || hasPayload(choice.Get("text")) || hasPayload(content) || hasPayload(delta.Get("refusal"))
			if content.IsArray() {
				for _, part := range content.Array() {
					text = text || visiblePart(part)
					reasoning = reasoning || reasoningPart(part)
				}
			}
			tool = tool || functionPayload(delta.Get("function_call"))
			for _, call := range delta.Get("tool_calls").Array() {
				tool = tool || functionPayload(call.Get("function")) || functionPayload(call.Get("custom"))
			}
			media = media || hasPayload(delta.Get("audio.data"))
		}
		for _, candidate := range event.Get("candidates").Array() {
			for _, part := range candidate.Get("content.parts").Array() {
				if part.Get("thought").Bool() {
					reasoning = reasoning || hasPayload(part.Get("text"))
					continue
				}
				text = text || hasPayload(part.Get("text"))
				tool = tool || functionPayload(part.Get("functionCall")) || functionPayload(part.Get("function_call"))
				media = media || hasPayload(part.Get("inlineData.data")) || hasPayload(part.Get("inline_data.data"))
			}
		}
		// Baidu, Dify and Cohere.
		if event.Get("type").Str == "" {
			text = text || hasPayload(event.Get("result")) || hasPayload(event.Get("answer")) || hasPayload(event.Get("text"))
			tool = tool || functionPayload(event.Get("function_call"))
		}
	}
	return
}

func hasPayload(v gjson.Result) bool {
	return v.Type == gjson.String && strings.TrimSpace(v.Str) != ""
}

func reasoningPart(part gjson.Result) bool {
	switch part.Get("type").Str {
	case "reasoning_text", "summary_text", "reasoning.text", "reasoning":
		return hasPayload(part.Get("text"))
	case "reasoning.summary":
		return hasPayload(part.Get("summary"))
	case "thinking":
		return hasPayload(part.Get("thinking"))
	}
	return false
}

func visiblePart(part gjson.Result) bool {
	switch part.Get("type").Str {
	case "text", "output_text":
		return hasPayload(part.Get("text"))
	case "refusal":
		return hasPayload(part.Get("refusal"))
	}
	return false
}

func functionPayload(call gjson.Result) bool {
	return hasPayload(call.Get("name")) || hasPayload(call.Get("arguments")) || hasPayload(call.Get("input"))
}

func outputItem(item gjson.Result) (text, tool, media, reasoning bool) {
	switch item.Get("type").Str {
	case "reasoning":
		for _, part := range item.Get("summary").Array() {
			reasoning = reasoning || hasPayload(part.Get("text"))
		}
		for _, part := range item.Get("content").Array() {
			reasoning = reasoning || hasPayload(part.Get("text"))
		}
	case "function_call", "custom_tool_call", "mcp_call":
		tool = functionPayload(item)
	case "web_search_call", "computer_call", "shell_call", "local_shell_call":
		tool = hasPayload(item.Get("action.type")) || hasPayload(item.Get("action.query")) || hasPayload(item.Get("action.commands.0"))
	case "file_search_call":
		tool = hasPayload(item.Get("queries.0"))
	case "code_interpreter_call":
		tool = hasPayload(item.Get("code"))
	case "apply_patch_call":
		tool = hasPayload(item.Get("operation.type"))
	case "message":
		for _, part := range item.Get("content").Array() {
			text = text || visiblePart(part)
			reasoning = reasoning || reasoningPart(part)
		}
	case "image_generation_call":
		media = hasPayload(item.Get("result"))
	}
	return
}

// TimingEnd fixes log, service and routing samples to the same response
// boundary. Billing and log writes should not inflate generation time.
func (info *RelayInfo) TimingEnd() time.Time {
	if !info.ResponseEndTime.IsZero() {
		return info.ResponseEndTime
	}
	return time.Now()
}

func (info *RelayInfo) AppendTiming(other map[string]any) {
	if info.StartTime.IsZero() {
		return
	}
	other["use_time_ms"] = max(int64(0), info.TimingEnd().Sub(info.StartTime).Milliseconds())
	if ms, ok := info.StreamTTFT(); ok {
		other["frt"] = ms
	}
	if info.IsStream {
		for key, at := range map[string]time.Time{
			"first_event_ms":     info.FirstEventTime,
			"first_reasoning_ms": info.FirstReasoningTime,
			"first_text_ms":      info.FirstTextTime,
			"first_tool_ms":      info.FirstToolTime,
		} {
			if !at.IsZero() && !at.Before(info.StartTime) {
				other[key] = at.Sub(info.StartTime).Milliseconds()
			}
		}
	}
}
