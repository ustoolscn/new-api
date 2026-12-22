package claudethread

import (
	"context"
	"fmt"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

func TestMessageThreadAssemblesBlocksInIndexOrder(t *testing.T) {
	turn, _, err := prepareTurn(t, 1, 2, firstRequest)
	require.Nil(t, err)
	id := common.GetUUID()
	ctx := context.Background()
	turn.ObserveEvent(ctx, "ping", nil)
	assert.False(t, turn.Sent())
	turn.ObserveEvent(ctx, "message_start", []byte(fmt.Sprintf(`{"message":{"id":%q,"content":[]}}`, id)))
	for _, line := range []string{
		`{"type":"content_block_start","index":0,"content_block":{"type":"text","text":"A","citations":[]}}`,
		`{"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"a","input":{}}}`,
		`{"type":"content_block_start","index":2,"content_block":{"type":"tool_use","id":"b","input":{}}}`,
		`{"type":"content_block_delta","index":2,"delta":{"type":"input_json_delta","partial_json":"{\"x\":2}"}}`,
		`{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"B"}}`,
		`{"type":"content_block_delta","index":0,"delta":{"type":"citations_delta","citation":{"type":"char_location","start_char_index":3}}}`,
		`{"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\"x\":1}"}}`,
		`{"type":"content_block_stop","index":2}`,
		`{"type":"content_block_stop","index":1}`,
		`{"type":"content_block_stop","index":0}`,
		`{"type":"message_delta","delta":{"stop_reason":"tool_use"}}`,
	} {
		turn.ObserveEvent(ctx, gjson.Get(line, "type").String(), []byte(line))
	}
	assert.True(t, turn.Sent())
	assert.False(t, turn.Complete())
	_, _, loadErr := acquire(ctx, turn.key(id))
	require.ErrorIs(t, loadErr, errMissing)
	turn.ObserveEvent(ctx, "message_stop", nil)
	require.True(t, turn.Complete())
	state, release, loadErr := acquire(ctx, turn.key(id))
	require.NoError(t, loadErr)
	defer release(true)
	assert.Equal(t, "tool_use", state.StopReason)
	assert.JSONEq(t, `[
        {"type":"text","text":"AB","citations":[{"type":"char_location","start_char_index":3}]},
        {"type":"tool_use","id":"a","input":{"x":1}},
        {"type":"tool_use","id":"b","input":{"x":2}}
    ]`, gjson.GetBytes(state.Messages, "1.content").Raw)
}

func TestMessageThreadNeverReplaysAnUnusableReply(t *testing.T) {
	for _, tc := range []struct{ name, delta, reason string }{
		{"truncated tool", `{"type":"input_json_delta","partial_json":"{\"x\":"}`, "max_tokens"},
		{"unknown delta", `{"type":"future_delta"}`, "end_turn"},
		{"refusal", `{"type":"input_json_delta","partial_json":"{}"}`, "refusal"},
		{"failed schema", `{"type":"input_json_delta","partial_json":"{}"}`, "schema_enforcement_failed"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			turn, _, err := prepareTurn(t, 1, 2, firstRequest)
			require.Nil(t, err)
			id := common.GetUUID()
			ctx := context.Background()
			turn.ObserveEvent(ctx, "message_start", []byte(fmt.Sprintf(`{"message":{"id":%q}}`, id)))
			turn.ObserveEvent(ctx, "content_block_start", []byte(`{"index":0,"content_block":{"type":"tool_use","input":{}}}`))
			turn.ObserveEvent(ctx, "content_block_delta", []byte(`{"index":0,"delta":`+tc.delta+`}`))
			turn.ObserveEvent(ctx, "content_block_stop", []byte(`{"index":0}`))
			turn.ObserveEvent(ctx, "message_delta", []byte(fmt.Sprintf(`{"delta":{"stop_reason":%q}}`, tc.reason)))
			turn.ObserveEvent(ctx, "message_stop", nil)
			_, _, loadErr := acquire(ctx, turn.key(id))
			assert.ErrorIs(t, loadErr, errMissing)
		})
	}
}
