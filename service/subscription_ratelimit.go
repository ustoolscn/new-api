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
	subLimitMu    sync.Mutex
	subLocalConc  = map[int]map[string]time.Time{}
	subLocalRpm   = map[int]map[string]time.Time{}
	subRpmAcquire = redis.NewScript(`
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now - window)
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[3]) then
	return 0
end
redis.call('ZADD', KEYS[1], now, ARGV[4])
redis.call('PEXPIRE', KEYS[1], window + 5000)
return 1
`)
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

// Each contributor is admitted once per request, including plans first used
// by an additional reservation. The caller serializes access via BillingSession.
type subscriptionLimits struct {
	requestID string
	held      map[int]bool
	releases  []func()
	undoRPM   []func()
}

func (l *subscriptionLimits) release() {
	for _, release := range l.releases {
		release()
	}
	l.releases = nil
	l.held = nil
	l.undoRPM = nil
}

func (l *subscriptionLimits) rollback() {
	for _, undo := range l.undoRPM {
		undo()
	}
	l.release()
}

func (l *subscriptionLimits) admit(subs []model.UserSubscription) error {
	var next subscriptionLimits
	var acquired []int
	for _, sub := range subs {
		if l.held[sub.Id] || (sub.MaxConcurrency <= 0 && sub.RpmLimit <= 0) {
			continue
		}
		if sub.MaxConcurrency > 0 {
			release, ok := acquireSubscriptionConcurrency(sub.Id, l.requestID, sub.MaxConcurrency)
			if !ok {
				next.rollback()
				return types.NewErrorWithStatusCode(
					fmt.Errorf("订阅套餐并发数已达上限（最多 %d 路并发），请等待当前请求完成后重试", sub.MaxConcurrency),
					types.ErrorCodeRateLimitExceeded, http.StatusTooManyRequests,
					types.ErrOptionWithSkipRetry(), types.ErrOptionWithNoRecordErrorLog())
			}
			next.releases = append(next.releases, release)
		}
		if sub.RpmLimit > 0 {
			undo, ok := acquireSubscriptionRPM(sub.Id, sub.RpmLimit)
			if !ok {
				next.rollback()
				return types.NewErrorWithStatusCode(
					fmt.Errorf("订阅套餐请求频率已达上限（每分钟最多 %d 次），请稍后重试", sub.RpmLimit),
					types.ErrorCodeRateLimitExceeded, http.StatusTooManyRequests,
					types.ErrOptionWithSkipRetry(), types.ErrOptionWithNoRecordErrorLog())
			}
			next.undoRPM = append(next.undoRPM, undo)
		}
		acquired = append(acquired, sub.Id)
	}
	for _, id := range acquired {
		if l.held == nil {
			l.held = make(map[int]bool)
		}
		l.held[id] = true
	}
	l.releases = append(l.releases, next.releases...)
	l.undoRPM = append(l.undoRPM, next.undoRPM...)
	return nil
}

func acquireSubscriptionRPM(subID, limit int) (func(), bool) {
	member := common.GetRandomString(20)
	if common.RedisEnabled && common.RDB != nil {
		ctx := context.Background()
		key := subRpmRedisKey(subID)
		client := common.RDB
		ok, err := subRpmAcquire.Run(ctx, client, []string{key}, time.Now().UnixMilli(), subRpmWindow.Milliseconds(), limit, member).Int()
		if err == nil {
			return func() { _ = client.ZRem(ctx, key, member).Err() }, ok != 0
		}
	}

	subLimitMu.Lock()
	defer subLimitMu.Unlock()
	now := time.Now()
	cutoff := now.Add(-subRpmWindow)
	stamps := subLocalRpm[subID]
	if stamps == nil {
		stamps = make(map[string]time.Time)
		subLocalRpm[subID] = stamps
	}
	for key, ts := range stamps {
		if !ts.After(cutoff) {
			delete(stamps, key)
		}
	}
	if len(stamps) >= limit {
		return nil, false
	}
	stamps[member] = now
	return func() {
		subLimitMu.Lock()
		defer subLimitMu.Unlock()
		delete(stamps, member)
	}, true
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
		client := common.RDB
		nowMs := time.Now().UnixMilli()
		res, err := subConcAcquire.Run(ctx, client, []string{key}, nowMs, subConcTTL.Milliseconds(), limit, member).Int()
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
						// A tick racing the release must not recreate a finished request.
						_ = client.ZAddXX(ctx, key, &redis.Z{Score: float64(exp), Member: member}).Err()
						_ = client.PExpire(ctx, key, subConcTTL+10*time.Second).Err()
					}
				}
			}()
			var once sync.Once
			return func() {
				once.Do(func() {
					close(stopCh)
					_ = client.ZRem(ctx, key, member).Err()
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
