package relay

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/gorilla/websocket"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

func TestResponsesWSBridgeState_IncrementalReplayAndInheritance(t *testing.T) {
	beforeBytes := ResponsesWSBridgeProcessBytes()
	state := newResponsesWSBridgeState()
	defer func() {
		state.Close()
		require.Equal(t, beforeBytes, ResponsesWSBridgeProcessBytes())
	}()

	bigImage := "data:image/png;base64," + strings.Repeat("AAAA", 1024)
	turn1Body := []byte(`{
		"model": "gpt-5.4",
		"instructions": "You are a coding assistant.",
		"tools": [{"type": "function", "name": "read_file"}],
		"input": [{
			"type": "message",
			"role": "user",
			"content": [
				{"type": "input_text", "text": "Inspect this screenshot"},
				{"type": "input_image", "image_url": "` + bigImage + `"}
			]
		}]
	}`)

	prepared1, err := state.PrepareTurn(turn1Body, nil)
	require.NoError(t, err)
	require.False(t, prepared1.IsPrewarm)
	require.True(t, gjson.GetBytes(prepared1.HTTPBody, "stream").Bool())
	require.False(t, gjson.GetBytes(prepared1.HTTPBody, "previous_response_id").Exists())
	require.Equal(t, 1, len(gjson.GetBytes(prepared1.HTTPBody, "input").Array()))

	// Collect turn 1 upstream outputs: a message, a function_call, an encrypted reasoning item,
	// and a bare reasoning item without encrypted_content (which should be dropped).
	collector := &responsesWSOutputCollector{}
	collector.ObserveEvent([]byte(`{"type":"response.created","response":{"id":"resp_turn_1"}}`))
	collector.ObserveEvent([]byte(`{"type":"response.output_item.done","item":{"id":"rs_bare","type":"reasoning","summary":[]}}`))
	collector.ObserveEvent([]byte(`{"type":"response.output_item.done","item":{"id":"rs_enc","type":"reasoning","encrypted_content":"enc_blob_123"}}`))
	collector.ObserveEvent([]byte(`{"type":"response.output_item.done","item":{"id":"fc_1","type":"function_call","call_id":"call_read_1","name":"read_file","arguments":"{}"}}`))
	// Duplicate item in response.completed must be deduplicated cleanly.
	collector.ObserveEvent([]byte(`{"type":"response.completed","response":{"id":"resp_turn_1","output":[{"id":"fc_1","type":"function_call","call_id":"call_read_1","name":"read_file","arguments":"{}"}]}}`))

	require.Equal(t, "resp_turn_1", collector.ResponseID())
	require.Len(t, collector.Items(), 2) // rs_enc + fc_1 (rs_bare filtered, fc_1 deduped)

	state.CommitTurn(collector.ResponseID(), prepared1, collector.Items())
	require.Greater(t, ResponsesWSBridgeProcessBytes(), beforeBytes)

	// Turn 2: Client sends ONLY a tiny incremental function_call_output with previous_response_id,
	// omitting the huge image, instructions, and tools.
	turn2Body := []byte(`{
		"model": "gpt-5.4",
		"previous_response_id": "resp_turn_1",
		"input": [{
			"type": "function_call_output",
			"call_id": "call_read_1",
			"output": "file contents ok"
		}]
	}`)

	prepared2, err := state.PrepareTurn(turn2Body, nil)
	require.NoError(t, err)
	require.False(t, gjson.GetBytes(prepared2.HTTPBody, "previous_response_id").Exists())
	require.True(t, gjson.GetBytes(prepared2.HTTPBody, "stream").Bool())
	// Sticky instructions and tools must be inherited automatically.
	require.Equal(t, "You are a coding assistant.", gjson.GetBytes(prepared2.HTTPBody, "instructions").String())
	require.Equal(t, "read_file", gjson.GetBytes(prepared2.HTTPBody, "tools.0.name").String())

	// Reconstructed input must contain: turn1 user message (with big image) + rs_enc + fc_1 + function_call_output!
	inputs := gjson.GetBytes(prepared2.HTTPBody, "input").Array()
	require.Len(t, inputs, 4)
	require.Equal(t, bigImage, inputs[0].Get("content.1.image_url").String())
	require.Equal(t, "rs_enc", inputs[1].Get("id").String())
	require.Equal(t, "function_call", inputs[2].Get("type").String())
	require.Equal(t, "call_read_1", inputs[2].Get("call_id").String())
	require.Equal(t, "function_call_output", inputs[3].Get("type").String())
	require.Equal(t, "call_read_1", inputs[3].Get("call_id").String())

	// Mismatched previous_response_id must return ErrResponsesWSPreviousResponseNotFound.
	badTurn := []byte(`{"model":"gpt-5.4","previous_response_id":"resp_unknown","input":"hi"}`)
	_, err = state.PrepareTurn(badTurn, nil)
	require.ErrorIs(t, err, ErrResponsesWSPreviousResponseNotFound)
}

func TestResponsesWSBridgeState_MemoryBudgetProtection(t *testing.T) {
	beforeBytes := ResponsesWSBridgeProcessBytes()
	state := newResponsesWSBridgeState()
	state.budget.connLimit = 256 // tiny limit to trigger overflow
	defer func() {
		state.Close()
		require.Equal(t, beforeBytes, ResponsesWSBridgeProcessBytes())
	}()

	largeBody := []byte(`{"model":"gpt-5.4","input":"` + strings.Repeat("x", 512) + `"}`)
	prepared, err := state.PrepareTurn(largeBody, nil)
	require.NoError(t, err)

	state.CommitTurn("resp_over_limit", prepared, nil)
	require.True(t, state.historyLost)
	require.Equal(t, beforeBytes, ResponsesWSBridgeProcessBytes())

	// Next incremental turn must fail with ErrResponsesWSBridgeHistoryLimit (signals 1013 reconnect).
	_, err = state.PrepareTurn([]byte(`{"model":"gpt-5.4","previous_response_id":"resp_over_limit","input":"next"}`), nil)
	require.ErrorIs(t, err, ErrResponsesWSBridgeHistoryLimit)

	// A fresh self-contained turn without previous_response_id resets cleanly.
	smallPrepared, err := state.PrepareTurn([]byte(`{"model":"gpt-5.4","input":"ok"}`), nil)
	require.NoError(t, err)
	state.CommitTurn("resp_small", smallPrepared, nil)
	require.False(t, state.historyLost)
}

func TestResponsesSSEToWSWriter_StreamingAndJSONFallback(t *testing.T) {
	t.Run("SSE stream ignores pings and DONE", func(t *testing.T) {
		var events []string
		w := newResponsesSSEToWSWriter(func(eventJSON []byte) error {
			events = append(events, string(eventJSON))
			return nil
		})
		_, err := w.Write([]byte(": PING\n\n"))
		require.NoError(t, err)
		_, err = w.Write([]byte("event: response.created\ndata: {\"type\":\"response.created\",\"response\":{\"id\":\"resp_1\"}}\n\n"))
		require.NoError(t, err)
		_, err = w.Write([]byte("data: {\"type\":\"response.output_text.delta\",\"delta\":\"hi\"}\n"))
		require.NoError(t, err)
		_, err = w.Write([]byte("data: [DONE]\n\n"))
		require.NoError(t, err)
		require.NoError(t, w.FlushFinal())

		require.Len(t, events, 2)
		require.Equal(t, "response.created", gjson.Get(events[0], "type").String())
		require.Equal(t, "hi", gjson.Get(events[1], "delta").String())
	})

	t.Run("Non-SSE JSON wraps as response.completed", func(t *testing.T) {
		var events []json.RawMessage
		w := newResponsesSSEToWSWriter(func(eventJSON []byte) error {
			events = append(events, append([]byte(nil), eventJSON...))
			return nil
		})
		_, err := w.Write([]byte(`{"id":"resp_json_1","object":"response","status":"completed","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"done"}]}]}`))
		require.NoError(t, err)
		require.NoError(t, w.FlushFinal())

		require.Len(t, events, 1)
		require.Equal(t, "response.completed", gjson.GetBytes(events[0], "type").String())
		require.Equal(t, "resp_json_1", gjson.GetBytes(events[0], "response.id").String())
	})
}

func TestIsUnsupportedWebSocketHandshake(t *testing.T) {
	require.True(t, isUnsupportedWebSocketHandshake(&http.Response{StatusCode: http.StatusNotFound}, websocket.ErrBadHandshake))
	require.True(t, isUnsupportedWebSocketHandshake(&http.Response{StatusCode: http.StatusMethodNotAllowed}, websocket.ErrBadHandshake))
	require.True(t, isUnsupportedWebSocketHandshake(&http.Response{StatusCode: http.StatusUpgradeRequired}, websocket.ErrBadHandshake))
	require.True(t, isUnsupportedWebSocketHandshake(&http.Response{StatusCode: http.StatusOK}, websocket.ErrBadHandshake))
	require.False(t, isUnsupportedWebSocketHandshake(&http.Response{StatusCode: http.StatusTooManyRequests}, websocket.ErrBadHandshake))
	require.False(t, isUnsupportedWebSocketHandshake(&http.Response{StatusCode: http.StatusUnauthorized}, websocket.ErrBadHandshake))
	require.False(t, isUnsupportedWebSocketHandshake(&http.Response{StatusCode: http.StatusServiceUnavailable}, websocket.ErrBadHandshake))
}
