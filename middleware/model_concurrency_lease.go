package middleware

import (
	"context"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/go-redis/redis/v8"
)

const concurrencyLeaseTTL = 30 * time.Second

// Keep legacy INCR/DECR clients away from the sorted set during upgrades.
func leaseKey(key string) string { return key + ":leases:v2" }

// All nodes use the Redis clock. A busy user's surviving requests can extend
// the key TTL, but only their own scores. A rejection never extends either.
const redisLeaseClock = `
local t = redis.call('TIME')
local now = t[1] * 1000 + math.floor(t[2] / 1000)
`

var countRedisConcurrency = redis.NewScript(redisLeaseClock + `
return redis.call('ZCOUNT', KEYS[1], '(' .. now, '+inf')
`)

// Older Redis versions require command replication for writes after TIME.
var updateRedisConcurrency = redis.NewScript("redis.replicate_commands()\n" + redisLeaseClock + `
local key, id, ttl, limit = KEYS[1], ARGV[1], tonumber(ARGV[2]), tonumber(ARGV[3])
redis.call('ZREMRANGEBYSCORE', key, '-inf', now)
-- A retry of an accepted command has the same ID. A heartbeat (limit 0)
-- restores a still-running handler even after a Redis outage.
if limit > 0 and redis.call('ZCARD', key) >= limit and not redis.call('ZSCORE', key, id) then
    return 0
end
redis.call('ZADD', key, now + ttl, id)
redis.call('PEXPIRE', key, ttl)
return 1
`)

type concurrencyLease struct {
	client  *redis.Client
	key, id string
}

func (l concurrencyLease) update(limit int) (bool, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	return updateRedisConcurrency.Run(ctx, l.client, []string{l.key}, l.id, concurrencyLeaseTTL.Milliseconds(), limit).Bool()
}

func (l concurrencyLease) release() {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if err := l.client.ZRem(ctx, l.key, l.id).Err(); err != nil {
		common.SysError("concurrency lease release failed: " + err.Error())
	}
}

func acquireRedisModelRequestConcurrency(client *redis.Client, key string, limit int) (func(), error) {
	l := concurrencyLease{client, leaseKey(key), common.GetUUID()}
	if ok, err := l.update(limit); err != nil || !ok {
		return nil, err
	}

	// Follow handler lifetime, including work after client disconnect. Join
	// the heartbeat before ZREM so a late renewal cannot undo a release.
	stop, done := make(chan struct{}), make(chan struct{})
	go func() {
		defer close(done)
		ticker := time.NewTicker(concurrencyLeaseTTL / 3)
		defer ticker.Stop()
		for {
			select {
			case <-stop:
				return
			case <-ticker.C:
				if _, err := l.update(0); err != nil {
					common.SysError("concurrency lease renewal failed: " + err.Error())
				}
			}
		}
	}()
	return func() {
		close(stop)
		<-done
		l.release()
	}, nil
}
