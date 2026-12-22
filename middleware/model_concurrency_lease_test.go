package middleware

import (
	"context"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/alicebob/miniredis/v2"
	"github.com/go-redis/redis/v8"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func concurrencyRedis(t *testing.T) (*miniredis.Miniredis, *redis.Client) {
	s := miniredis.RunT(t)
	c := redis.NewClient(&redis.Options{Addr: s.Addr()})
	prev, enabled := common.RDB, common.RedisEnabled
	common.RDB, common.RedisEnabled = c, true
	t.Cleanup(func() { common.RDB, common.RedisEnabled = prev, enabled; c.Close() })
	return s, c
}

func TestConcurrencyCrashDuringRollout(t *testing.T) {
	s, c := concurrencyRedis(t)
	base := time.Unix(1800000000, 0)
	s.SetTime(base)
	key := modelRequestConcurrencyKey(42)
	// One terminated pod, one surviving stream, then a replacement pod.
	lost := concurrencyLease{c, leaseKey(key), "lost"}
	stream := concurrencyLease{c, leaseKey(key), "stream"}
	for _, l := range []concurrencyLease{lost, stream, stream} {
		ok, err := l.update(2)
		require.NoError(t, err)
		require.True(t, ok)
	}
	assert.Equal(t, 2, GetUserCurrentConcurrency(nil, 42))
	for _, elapsed := range []time.Duration{10, 20, 29} {
		s.SetTime(base.Add(elapsed * time.Second))
		ok, err := stream.update(0)
		require.NoError(t, err)
		require.True(t, ok)
		release, err := acquireRedisModelRequestConcurrency(c, key, 2)
		require.NoError(t, err)
		require.Nil(t, release)
	}
	s.SetTime(base.Add(30 * time.Second))
	assert.Equal(t, 1, GetUserCurrentConcurrency(nil, 42))
	release, err := acquireRedisModelRequestConcurrency(c, key, 2)
	require.NoError(t, err)
	require.NotNil(t, release)
	lost.release()
	assert.Equal(t, 2, GetUserCurrentConcurrency(nil, 42))
	release()
	assert.Equal(t, 1, GetUserCurrentConcurrency(nil, 42))
	stream.release()
	assert.Zero(t, GetUserCurrentConcurrency(nil, 42))
}

func TestConcurrencyRejectionDoesNotKeepDeadPodAlive(t *testing.T) {
	s, c := concurrencyRedis(t)
	key := modelRequestConcurrencyKey(77)
	require.NoError(t, c.Set(context.Background(), key, 5, 20*time.Minute).Err())
	dead := concurrencyLease{c, leaseKey(key), "dead"}
	ok, err := dead.update(1)
	require.NoError(t, err)
	require.True(t, ok)
	for i := 0; i < 3; i++ {
		release, err := acquireRedisModelRequestConcurrency(c, key, 1)
		require.NoError(t, err)
		require.Nil(t, release)
		s.FastForward(10 * time.Second)
	}
	assert.Zero(t, GetUserCurrentConcurrency(nil, 77))
	assert.Equal(t, "5", c.Get(context.Background(), key).Val())
}
