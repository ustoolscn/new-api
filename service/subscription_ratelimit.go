package service

import (
	"context"
	"fmt"
	"net/http"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/types"
	"github.com/go-redis/redis/v8"
)

const (
	subConcTTL       = 30 * time.Second
	subConcRenewTick = 10 * time.Second
	subRpmWindow     = 60 * time.Second
)

var (
	subLimitMu     sync.Mutex
	subLocalConc   = map[int]map[string]time.Time{}
	subLocalRpm    = map[int][]time.Time{}
	subConcAcquire = redis.NewScript(`
local key = KEYS[1]
local now = tonumber(ARGV[1])
local ttl = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]
redis.call('ZREMRANGEBYSCORE', key, '-inf', now)
local count = redis.call('ZCARD', key)
if count >= limit then
	return 0
end
redis.call('ZADD', key, now + ttl, member)
redis.call('PEXPIRE', key, ttl + 10000)
return 1
`)
)

func subConcRedisKey(subID int) string {
	return fmt.Sprintf("SUB:conc:v1:%d", subID)
}

func subRpmRedisKey(subID int) string {
	return fmt.Sprintf("SUB:rpm:v1:%d", subID)
}

// AcquireSubscriptionRateLimits checks optional plan-level concurrency and RPM limits
// on matched subscriptions that actually configure limits (> 0).
// Returns a release callback (always non-nil) or a 429 NewAPIError when blocked.
func AcquireSubscriptionRateLimits(requestID string, subs []model.UserSubscription) (func(), *types.NewAPIError) {
	if len(subs) == 0 {
		return func() {}, nil
	}
	var releases []func()
	releaseAll := func() {
		for _, fn := range releases {
			fn()
		}
	}

	for _, sub := range subs {
		if sub.MaxConcurrency <= 0 && sub.RpmLimit <= 0 {
			continue
		}
		if sub.RpmLimit > 0 {
			if !allowSubscriptionRPM(sub.Id, sub.RpmLimit) {
				releaseAll()
				return func() {}, types.NewErrorWithStatusCode(
					fmt.Errorf("订阅套餐请求频率已达上限（每分钟最多 %d 次），请稍后重试", sub.RpmLimit),
					types.ErrorCodeRateLimitExceeded,
					http.StatusTooManyRequests,
					types.ErrOptionWithSkipRetry(),
					types.ErrOptionWithNoRecordErrorLog(),
				)
			}
		}
		if sub.MaxConcurrency > 0 {
			rel, ok := acquireSubscriptionConcurrency(sub.Id, requestID, sub.MaxConcurrency)
			if !ok {
				releaseAll()
				return func() {}, types.NewErrorWithStatusCode(
					fmt.Errorf("订阅套餐并发数已达上限（最多 %d 路并发），请等待当前请求完成后重试", sub.MaxConcurrency),
					types.ErrorCodeRateLimitExceeded,
					http.StatusTooManyRequests,
					types.ErrOptionWithSkipRetry(),
					types.ErrOptionWithNoRecordErrorLog(),
				)
			}
			releases = append(releases, rel)
		}
		// Only enforce limits on the highest-priority matched subscription that would be drained first.
		break
	}

	if len(releases) == 0 {
		return func() {}, nil
	}
	var once sync.Once
	return func() {
		once.Do(releaseAll)
	}, nil
}

func allowSubscriptionRPM(subID int, limit int) bool {
	if limit <= 0 {
		return true
	}
	if common.RedisEnabled && common.RDB != nil {
		ctx := context.Background()
		key := subRpmRedisKey(subID)
		nowMs := time.Now().UnixMilli()
		cutoff := nowMs - subRpmWindow.Milliseconds()
		pipe := common.RDB.Pipeline()
		pipe.ZRemRangeByScore(ctx, key, "-inf", fmt.Sprintf("%d", cutoff))
		countCmd := pipe.ZCard(ctx, key)
		_, err := pipe.Exec(ctx)
		if err == nil {
			if int(countCmd.Val()) >= limit {
				return false
			}
			member := fmt.Sprintf("%d-%s", nowMs, common.GetRandomString(6))
			pipe2 := common.RDB.Pipeline()
			pipe2.ZAdd(ctx, key, &redis.Z{Score: float64(nowMs), Member: member})
			pipe2.PExpire(ctx, key, subRpmWindow+5*time.Second)
			_, _ = pipe2.Exec(ctx)
			return true
		}
	}

	subLimitMu.Lock()
	defer subLimitMu.Unlock()
	now := time.Now()
	cutoff := now.Add(-subRpmWindow)
	stamps := subLocalRpm[subID]
	kept := stamps[:0]
	for _, ts := range stamps {
		if ts.After(cutoff) {
			kept = append(kept, ts)
		}
	}
	if len(kept) >= limit {
		subLocalRpm[subID] = kept
		return false
	}
	kept = append(kept, now)
	subLocalRpm[subID] = kept
	return true
}

func acquireSubscriptionConcurrency(subID int, requestID string, limit int) (func(), bool) {
	if limit <= 0 {
		return func() {}, true
	}
	member := requestID
	if member == "" {
		member = common.GetRandomString(12)
	}
	if common.RedisEnabled && common.RDB != nil {
		ctx := context.Background()
		key := subConcRedisKey(subID)
		nowMs := time.Now().UnixMilli()
		res, err := subConcAcquire.Run(ctx, common.RDB, []string{key}, nowMs, subConcTTL.Milliseconds(), limit, member).Int()
		if err == nil {
			if res == 0 {
				return nil, false
			}
			stopCh := make(chan struct{})
			go func() {
				ticker := time.NewTicker(subConcRenewTick)
				defer ticker.Stop()
				for {
					select {
					case <-stopCh:
						return
					case <-ticker.C:
						exp := time.Now().Add(subConcTTL).UnixMilli()
						_ = common.RDB.ZAdd(context.Background(), key, &redis.Z{Score: float64(exp), Member: member}).Err()
						_ = common.RDB.PExpire(context.Background(), key, subConcTTL+10*time.Second).Err()
					}
				}
			}()
			var once sync.Once
			return func() {
				once.Do(func() {
					close(stopCh)
					_ = common.RDB.ZRem(context.Background(), key, member).Err()
				})
			}, true
		}
	}

	subLimitMu.Lock()
	defer subLimitMu.Unlock()
	now := time.Now()
	active := subLocalConc[subID]
	if active == nil {
		active = make(map[string]time.Time)
		subLocalConc[subID] = active
	}
	for k, exp := range active {
		if now.After(exp) {
			delete(active, k)
		}
	}
	if len(active) >= limit {
		return nil, false
	}
	active[member] = now.Add(subConcTTL)

	stopCh := make(chan struct{})
	go func() {
		ticker := time.NewTicker(subConcRenewTick)
		defer ticker.Stop()
		for {
			select {
			case <-stopCh:
				return
			case <-ticker.C:
				subLimitMu.Lock()
				if m, ok := subLocalConc[subID]; ok {
					if _, exists := m[member]; exists {
						m[member] = time.Now().Add(subConcTTL)
					}
				}
				subLimitMu.Unlock()
			}
		}
	}()
	var once sync.Once
	return func() {
		once.Do(func() {
			close(stopCh)
			subLimitMu.Lock()
			if m, ok := subLocalConc[subID]; ok {
				delete(m, member)
				if len(m) == 0 {
					delete(subLocalConc, subID)
				}
			}
			subLimitMu.Unlock()
		})
	}, true
}
