package common

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestStreamOutputByProtocol(t *testing.T) {
	for _, tc := range []struct {
		name, data string
		text, tool bool
	}{
		{"created", `{"type":"response.created","response":{"instructions":"secret"}}`, false, false},
		{"in progress", `{"type":"response.in_progress"}`, false, false},
		{"empty item", `{"type":"response.output_item.added","item":{"type":"message","content":[]}}`, false, false},
		{"unidentified tool", `{"type":"response.output_item.added","item":{"type":"function_call","call_id":"c"}}`, false, false},
		{"empty reasoning", `{"type":"response.reasoning_summary_text.delta","delta":" \n"}`, false, false},
		{"reasoning status", `{"type":"response.output_item.added","item":{"type":"reasoning","status":"in_progress","summary":[]}}`, false, false},
		{"encrypted only", `{"type":"response.output_item.done","item":{"type":"reasoning","encrypted_content":"abc"}}`, false, false},
		{"reasoning usage only", `{"type":"response.completed","response":{"usage":{"output_tokens_details":{"reasoning_tokens":5}}}}`, false, false},
		{"blank", `{"type":"response.output_text.delta","delta":" \n"}`, false, false},
		{"bad JSON", `{"type":"response.output_text.delta","delta":"x"`, false, false},
		{"text", `{"type":"response.output_text.delta","delta":"你好"}`, true, false},
		{"tool name", `{"type":"response.output_item.added","item":{"type":"function_call","name":"get_weather","arguments":""}}`, false, true},
		{"tool arguments", `{"type":"response.function_call_arguments.delta","delta":"{"}`, false, true},
		{"search status", `{"type":"response.output_item.added","item":{"type":"web_search_call","status":"in_progress"}}`, false, false},
		{"search action", `{"type":"response.output_item.done","item":{"type":"web_search_call","action":{"type":"search","query":"oslo"}}}`, false, true},
		{"custom tool", `{"type":"response.custom_tool_call_input.delta","delta":"patch"}`, false, true},
		{"finished without output", `{"type":"response.completed","response":{"usage":{"output_tokens":128}}}`, false, false},
		{"result only", `{"type":"response.completed","response":{"output":[{"type":"message","content":[{"type":"output_text","text":"final"}]}]}}`, true, false},
		{"chat preamble", `{"choices":[{"delta":{"role":"assistant","content":"","reasoning_content":""}}]}`, false, false},
		{"chat", `{"choices":[{"delta":{"content":"answer"}}]}`, true, false},
		{"chat tool", `{"choices":[{"delta":{"tool_calls":[{"function":{"arguments":"{}"}}]}}]}`, false, true},
		{"chat legacy tool", `{"choices":[{"delta":{"function_call":{"name":"read"}}}]}`, false, true},
		{"claude signature", `{"type":"content_block_delta","delta":{"type":"signature_delta","signature":"abc"}}`, false, false},
		{"claude", `{"type":"content_block_delta","delta":{"type":"text_delta","text":"answer"}}`, true, false},
		{"claude tool", `{"type":"content_block_start","content_block":{"type":"tool_use","name":"read","input":{}}}`, false, true},
		{"claude args", `{"type":"content_block_delta","delta":{"type":"input_json_delta","partial_json":"{"}}`, false, true},
		{"gemini signature", `{"candidates":[{"content":{"parts":[{"thought":true,"thoughtSignature":"abc"}]}}]}`, false, false},
		{"gemini mixed", `{"candidates":[{"content":{"parts":[{"text":"here"},{"functionCall":{"name":"read"}}]}}]}`, true, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			info := &RelayInfo{StartTime: time.Now(), IsStream: true}
			info.ObserveStreamData(tc.data)
			_, timed := info.StreamTTFT()
			assert.Equal(t, tc.text || tc.tool, timed)
			assert.Equal(t, tc.text, !info.FirstTextTime.IsZero())
			assert.Equal(t, tc.tool, !info.FirstToolTime.IsZero())
		})
	}
}

func TestStreamTimingRetryAndContentOrder(t *testing.T) {
	info := &RelayInfo{IsStream: true, StartTime: time.Now()}
	info.BeginAttempt()
	info.ObserveStreamData(`{"type":"response.output_text.delta","delta":"old"}`)
	info.BeginAttempt()
	info.ObserveStreamData(`{"type":"response.created"}`)
	log := map[string]any{}
	info.AppendTiming(log)
	require.Contains(t, log, "first_event_ms")
	assert.NotContains(t, log, "first_text_ms")
	assert.NotContains(t, log, "frt")
	info.ObserveStreamData(`{"type":"response.function_call_arguments.delta","delta":"{}"}`)
	first := info.FirstToolTime
	require.False(t, first.IsZero())
	info.ObserveStreamData(`{"type":"response.output_text.delta","delta":"output"}`)
	info.ObserveStreamData(`{"type":"response.completed"}`)
	assert.Equal(t, first, info.FirstResponseTime)
	assert.False(t, info.FirstTextTime.IsZero())
	info.BeginAttempt()
	assert.True(t, info.FirstEventTime.IsZero())
	assert.True(t, info.FirstToolTime.IsZero())
	assert.True(t, info.FirstTextTime.IsZero())
}

func TestStreamTimingAcrossSecondBoundary(t *testing.T) {
	start := time.Unix(123, 50_000_000)
	info := &RelayInfo{IsStream: true, StartTime: start, FirstEventTime: start, FirstTextTime: start.Add(11530 * time.Millisecond), FirstResponseTime: start.Add(11530 * time.Millisecond), ResponseEndTime: start.Add(11583 * time.Millisecond)}
	log := map[string]any{}
	info.AppendTiming(log)
	assert.Equal(t, map[string]any{"first_event_ms": int64(0), "first_text_ms": int64(11530), "frt": int64(11530), "use_time_ms": int64(11583)}, log)
	info.IsStream = false
	log = map[string]any{}
	info.AppendTiming(log)
	assert.Equal(t, map[string]any{"use_time_ms": int64(11583)}, log)
}

func TestReasoningOnlyCountsAsFirstOutput(t *testing.T) {
	for name, event := range map[string]string{
		"responses summary":      `{"type":"response.reasoning_summary_text.delta","delta":"step"}`,
		"responses reasoning":    `{"type":"response.reasoning_text.delta","delta":"step"}`,
		"summary part":           `{"type":"response.reasoning_summary_part.done","part":{"type":"summary_text","text":"step"}}`,
		"terminal reasoning":     `{"type":"response.completed","response":{"output":[{"type":"reasoning","summary":[{"type":"summary_text","text":"step"}]}]}}`,
		"chat reasoning":         `{"choices":[{"delta":{"reasoning":"step"}}]}`,
		"chat reasoning content": `{"choices":[{"delta":{"reasoning_content":"step"}}]}`,
		"chat reasoning details": `{"choices":[{"delta":{"reasoning_details":[{"type":"reasoning.summary","summary":"step"}]}}]}`,
		"claude thinking":        `{"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"step"}}`,
		"claude block":           `{"type":"content_block_start","content_block":{"type":"thinking","thinking":"step"}}`,
		"gemini thought":         `{"candidates":[{"content":{"parts":[{"thought":true,"text":"step"}]}}]}`,
	} {
		t.Run(name, func(t *testing.T) {
			info := &RelayInfo{IsStream: true, StartTime: time.Now()}
			info.BeginAttempt()
			info.ObserveStreamData(`{"type":"response.created"}`)
			assert.True(t, info.FirstResponseTime.IsZero())
			info.ObserveStreamData(event)
			first := info.FirstReasoningTime
			require.False(t, first.IsZero())
			require.Equal(t, first, info.FirstResponseTime)
			log := map[string]any{}
			info.AppendTiming(log)
			require.Contains(t, log, "frt")
			assert.Equal(t, log["frt"], log["first_reasoning_ms"])
			assert.NotContains(t, log, "first_text_ms")
			assert.NotContains(t, log, "first_tool_ms")
			info.ObserveStreamData(`{"type":"response.output_text.delta","delta":"answer"}`)
			info.ObserveStreamData(`{"type":"response.function_call_arguments.delta","delta":"{}"}`)
			assert.Equal(t, first, info.FirstResponseTime)
			assert.False(t, info.FirstTextTime.IsZero())
			assert.False(t, info.FirstToolTime.IsZero())
			info.BeginAttempt()
			assert.True(t, info.FirstReasoningTime.IsZero())
			_, measured := info.StreamTTFT()
			assert.False(t, measured)
		})
	}
}
