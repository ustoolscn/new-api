package claudethread

import (
	"container/list"
	"context"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/alicebob/miniredis/v2"
	"github.com/go-redis/redis/v8"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestLocalHistoryBoundedAndSingleUse(t *testing.T) {
	m := &memoryStore{items: make(map[string]*list.Element)}
	t.Cleanup(func() {
		m.mu.Lock()
		defer m.mu.Unlock()
		if m.timer != nil {
			m.timer.Stop()
		}
	})
	state := &snapshot{Messages: []byte(`[{"role":"user","content":"local"}]`)}
	limit := state.size()
	require.ErrorIs(t, m.save("large", state, limit-1, time.Minute), errMissing)
	require.NoError(t, m.save("first", state, limit, time.Minute))
	_, release, err := m.acquire("first")
	require.NoError(t, err)
	_, _, err = m.acquire("first")
	assert.ErrorIs(t, err, errBusy)
	release(false)
	_, release, err = m.acquire("first")
	require.NoError(t, err)
	require.NoError(t, m.save("second", state, limit, time.Minute))
	release(true)
	assert.Equal(t, limit, m.used)
	_, _, err = m.acquire("first")
	assert.ErrorIs(t, err, errMissing)
	_, release, err = m.acquire("second")
	require.NoError(t, err)
	release(true)
	assert.Zero(t, m.used)
	assert.Empty(t, m.items)
	require.NoError(t, m.save("expired", state, limit, -time.Minute))
	_, _, err = m.acquire("expired")
	assert.ErrorIs(t, err, errMissing)
	require.NoError(t, m.save("reused", state, limit, time.Minute))
	assert.ErrorIs(t, m.save("reused", state, limit, time.Minute), errMissing)
	_, _, err = m.acquire("reused")
	assert.ErrorIs(t, err, errMissing)
}

func TestRedisHistoryIsEncryptedScopedAndSingleUse(t *testing.T) {
	s := miniredis.RunT(t)
	rdb := redis.NewClient(&redis.Options{Addr: s.Addr()})
	saved, enabled, seconds := common.RDB, common.RedisEnabled, constant.ClaudeThreadTTLSeconds
	t.Cleanup(func() {
		common.RDB, common.RedisEnabled, constant.ClaudeThreadTTLSeconds = saved, enabled, seconds
		_ = rdb.Close()
	})
	common.RDB, common.RedisEnabled, constant.ClaudeThreadTTLSeconds = rdb, true, 15
	ctx := context.Background()
	state := &snapshot{
		Messages: []byte(`[{"role":"user","content":"sensitive user prompt"}]`),
		System:   []byte(`"sensitive system"`), Tools: []byte(`[{"name":"read"}]`),
		NativeBinding: "test-channel-fingerprint", StopReason: "end_turn",
	}
	key := (&Turn{owner: "42:1:"}).key("msg_secret")
	require.NoError(t, save(ctx, key, state))
	assert.NotContains(t, key, "msg_secret")
	raw, err := s.Get(key)
	require.NoError(t, err)
	assert.NotContains(t, raw, "sensitive")
	assert.Equal(t, 15*time.Second, s.TTL(key))
	otherKey := (&Turn{owner: "42:2:"}).key("msg_secret")
	require.NoError(t, s.Set(otherKey, raw))
	_, _, err = acquire(ctx, otherKey)
	require.Error(t, err, "a copied ciphertext must not load under a different token")
	assert.False(t, s.Exists(otherKey+":inflight"))
	got, release, err := acquire(ctx, key)
	require.NoError(t, err)
	assert.Equal(t, state, got)
	_, _, err = acquire(ctx, key)
	assert.ErrorIs(t, err, errBusy)
	release(false)
	_, release, err = acquire(ctx, key)
	require.NoError(t, err)
	release(true)
	assert.False(t, s.Exists(key))
	assert.False(t, s.Exists(key+":inflight"))
	require.NoError(t, save(ctx, key, state))
	s.FastForward(16 * time.Second)
	_, _, err = acquire(ctx, key)
	assert.Error(t, err)
	assert.False(t, s.Exists(key+":inflight"))
}

func TestLocalHistorySweepsIdleEntries(t *testing.T) {
	m := &memoryStore{items: make(map[string]*list.Element)}
	state := &snapshot{Messages: []byte(`[{"role":"user","content":"first"}]`)}
	require.NoError(t, m.save("first", state, 2*state.size(), time.Minute))
	require.NoError(t, m.save("second", state, 2*state.size(), time.Minute))
	// Advance only the front entry and drive the timer callback directly.
	require.True(t, m.timer.Stop())
	m.items["first"].Value.(*memoryEntry).expires = time.Now().Add(-time.Second)
	m.sweep()
	assert.Nil(t, m.items["first"])
	require.NotNil(t, m.items["second"])
	assert.Equal(t, state.size(), m.used)
	require.True(t, m.timer.Stop())
	m.items["second"].Value.(*memoryEntry).expires = time.Now().Add(-time.Second)
	m.sweep()
	assert.Empty(t, m.items)
	assert.Nil(t, m.timer)
	assert.Zero(t, m.used)
}
