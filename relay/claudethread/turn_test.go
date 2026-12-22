package claudethread

import (
	"context"
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

func prepareTurn(t *testing.T, user, token int, raw string) (*Turn, *dto.ClaudeRequest, *types.NewAPIError) {
	t.Helper()
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest("POST", "/v1/messages", strings.NewReader(raw))
	c.Request.Header.Set("Content-Type", "application/json")
	c.Request.Header.Set("Anthropic-Beta", Beta+",some-other-beta")
	common.SetContextKey(c, constant.ContextKeyUserId, user)
	common.SetContextKey(c, constant.ContextKeyTokenId, token)
	defer common.CleanupBodyStorage(c)
	var req dto.ClaudeRequest
	require.NoError(t, common.UnmarshalBodyReusable(c, &req))
	turn, err := Prepare(c, &req)
	if turn != nil {
		t.Cleanup(turn.Close)
		require.Same(t, turn, FromContext(c))
		require.Nil(t, req.Thread)
		assert.Equal(t, "some-other-beta", c.Request.Header.Get("Anthropic-Beta"))
	}
	return turn, &req, err
}

const firstRequest = `{"thread":{"type":"create"},"model":"test","messages":[{"role":"user","content":"first"}],"system":"sys","tools":[{"name":"call"}]}`

func TestPrepareScopeAndReservation(t *testing.T) {
	id := common.GetUUID()
	start, _, err := prepareTurn(t, 1, 2, firstRequest)
	require.Nil(t, err)
	answer := fmt.Sprintf(`{"type":"message","id":%q,"role":"assistant","stop_reason":"end_turn","content":[{"type":"text","text":"second"}]}`, id)
	start.ObserveMessage(context.Background(), []byte(answer))
	require.True(t, start.Complete())
	next := fmt.Sprintf(`{"thread":{"type":"continue","previous_message_id":%q},"model":"test","messages":[{"role":"user","content":"third"}]}`, id)
	for _, owner := range [][2]int{{2, 2}, {1, 3}, {1, 0}} {
		_, _, err = prepareTurn(t, owner[0], owner[1], next)
		require.NotNil(t, err)
		assert.Equal(t, 404, err.StatusCode)
		assert.Equal(t, "thread_not_found", err.ToClaudeError().Details.ErrorCode)
	}
	turn, req, err := prepareTurn(t, 1, 2, next)
	require.Nil(t, err)
	assert.Equal(t, "sys", req.System)
	assert.Len(t, req.GetTools(), 1)
	require.Len(t, req.Messages, 3)
	assert.Equal(t, "assistant", req.Messages[1].Role)
	assert.Equal(t, "third", req.Messages[2].Content)
	_, _, err = prepareTurn(t, 1, 2, next)
	require.NotNil(t, err)
	assert.Equal(t, "thread_continue_in_flight", err.ToClaudeError().Details.ErrorCode)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	turn.ObserveMessage(ctx, []byte(answer))
	assert.False(t, turn.Complete())
	turn.Close()
	turn, _, err = prepareTurn(t, 1, 2, next)
	require.Nil(t, err)
	turn.ObserveMessage(context.Background(), []byte(strings.Replace(answer, id, id+"-ok", 1)))
	_, _, err = prepareTurn(t, 1, 2, next)
	require.NotNil(t, err)
	assert.Equal(t, 404, err.StatusCode)
}

func TestInvalidThread(t *testing.T) {
	for _, thread := range []string{`{}`, `{"type":"partial"}`, `{"type":"create","previous_message_id":"msg_1"}`, `{"type":"continue"}`, `{"type":"continue","previous_message_id":"invalid id"}`} {
		_, _, err := prepareTurn(t, 1, 2, strings.Replace(firstRequest, `{"type":"create"}`, thread, 1))
		require.NotNil(t, err, thread)
		assert.Equal(t, 400, err.StatusCode)
	}
}

func TestReplayStripsOnlyHistoricalMessageBreakpoints(t *testing.T) {
	input := []byte(`[
        {"role":"user","content":"文字"},
        {"role":"assistant","content":[{"type":"tool_use","input":{"cache_control":"leave this untouched","arg":9007199254740993},"cache_control":{"type":"ephemeral"}}]},
        {"role":"user","content":[{"cache_control":{"type":"ephemeral"},"type":"tool_result","content":"a"},{"type":"text","text":"b","cache_control":{"type":"ephemeral"}}]}
    ]`)
	result := stripMessageBreakpoints(input)
	require.True(t, gjson.ValidBytes(result))
	assert.True(t, gjson.GetBytes(input, "1.content.0.cache_control").Exists(), "the request in use must not be modified")
	assert.Equal(t, "文字", gjson.GetBytes(result, "0.content").String())
	assert.Equal(t, "leave this untouched", gjson.GetBytes(result, "1.content.0.input.cache_control").String())
	assert.Equal(t, "9007199254740993", gjson.GetBytes(result, "1.content.0.input.arg").Raw)
	assert.False(t, gjson.GetBytes(result, "1.content.0.cache_control").Exists())
	assert.JSONEq(t, `[{"type":"tool_result","content":"a"},{"type":"text","text":"b"}]`, gjson.GetBytes(result, "2.content").Raw)
}
