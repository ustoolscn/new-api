// Package claudethread keeps a short-lived replay copy of opt-in Messages
// conversations. Only the last successfully completed response is addressable.
package claudethread

import (
	"bytes"
	"compress/gzip"
	"container/list"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"io"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/go-redis/redis/v8"
)

type snapshot struct {
	Messages   json.RawMessage
	System     json.RawMessage `json:",omitempty"`
	Tools      json.RawMessage `json:",omitempty"`
	StopReason string
	// A digest of the actual upstream identity and fixed request parameters.
	// No API keys, bearer tokens, or upstream request headers are retained.
	NativeBinding string
	BridgeBinding string
	Replayed      bool
}

func (s *snapshot) size() int64 {
	return int64(len(s.Messages)+len(s.System)+len(s.Tools)+len(s.StopReason)+len(s.NativeBinding)+len(s.BridgeBinding)) + 512
}

func historyLimit() int64 {
	mb := constant.ClaudeThreadHistoryLimitMB
	if mb <= 0 {
		mb = 64
	}
	if constant.MaxRequestBodyMB > 0 {
		mb = min(mb, constant.MaxRequestBodyMB)
	}
	return int64(min(mb, 1024)) << 20
}

func lifetime() time.Duration {
	seconds := constant.ClaudeThreadTTLSeconds
	if seconds <= 0 {
		seconds = 600
	}
	return time.Duration(min(seconds, 3600)) * time.Second
}

var (
	errMissing = errors.New("message thread unavailable")
	errBusy    = errors.New("message thread continuation in progress")
	memory     = &memoryStore{items: make(map[string]*list.Element)}
)

type memoryEntry struct {
	key     string
	state   *snapshot
	expires time.Time
	busy    bool
}

// A byte limit also bounds the number of tiny entries. Expiry runs even if
// all traffic stops. No goroutine or timer per conversation is needed.
type memoryStore struct {
	mu    sync.Mutex
	items map[string]*list.Element
	order list.List
	used  int64
	timer *time.Timer
}

func (m *memoryStore) remove(e *list.Element) {
	item := e.Value.(*memoryEntry)
	delete(m.items, item.key)
	m.order.Remove(e)
	m.used -= item.state.size()
}

func (m *memoryStore) sweep() {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.timer = nil
	for m.order.Len() > 0 {
		e := m.order.Front()
		if delay := time.Until(e.Value.(*memoryEntry).expires); delay > 0 {
			m.timer = time.AfterFunc(delay, m.sweep)
			return
		}
		m.remove(e)
	}
}

func (m *memoryStore) save(key string, state *snapshot, limit int64, ttl time.Duration) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if old := m.items[key]; old != nil {
		// Never silently associate a reused ID with a different conversation.
		m.remove(old)
		return errMissing
	}
	if state.size() > limit {
		return errMissing
	}
	for m.used+state.size() > limit {
		m.remove(m.order.Front())
	}
	m.items[key] = m.order.PushBack(&memoryEntry{key: key, state: state, expires: time.Now().Add(ttl)})
	m.used += state.size()
	if m.timer == nil {
		m.timer = time.AfterFunc(ttl, m.sweep)
	}
	return nil
}

func (m *memoryStore) acquire(key string) (*snapshot, func(bool), error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	e := m.items[key]
	if e == nil {
		return nil, nil, errMissing
	}
	item := e.Value.(*memoryEntry)
	if !time.Now().Before(item.expires) {
		m.remove(e)
		return nil, nil, errMissing
	}
	if item.busy {
		return nil, nil, errBusy
	}
	item.busy = true
	return item.state, func(consumed bool) {
		m.mu.Lock()
		defer m.mu.Unlock()
		if m.items[key] != e {
			return
		}
		if consumed {
			m.remove(e)
		} else {
			item.busy = false
		}
	}, nil
}

// Redis enables continuation on another gateway node. Encrypt compressed
// snapshots with the cluster secret and bind each value to its scoped key.
func cacheCipher() (cipher.AEAD, error) {
	key := sha256.Sum256([]byte("new-api/claude-threads/v1\x00" + common.CryptoSecret))
	block, err := aes.NewCipher(key[:])
	if err != nil {
		return nil, err
	}
	return cipher.NewGCMWithRandomNonce(block)
}

func save(ctx context.Context, key string, state *snapshot) error {
	if state.size() > historyLimit() {
		return errMissing
	}
	if !common.RedisEnabled || common.RDB == nil {
		mb := constant.ClaudeThreadProcessLimitMB
		if mb <= 0 {
			mb = 512
		}
		return memory.save(key, state, int64(min(mb, 1<<20))<<20, lifetime())
	}
	data, err := common.Marshal(state)
	if err != nil {
		return err
	}
	if int64(len(data)) > historyLimit() {
		return errMissing
	}
	var buf bytes.Buffer
	gz, err := gzip.NewWriterLevel(&buf, gzip.BestSpeed)
	if err != nil {
		return err
	}
	if _, err = gz.Write(data); err != nil {
		return err
	}
	if err = gz.Close(); err != nil {
		return err
	}
	aead, err := cacheCipher()
	if err != nil {
		return err
	}
	encoded := aead.Seal(nil, nil, buf.Bytes(), []byte(key))
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	ok, err := common.RDB.SetNX(ctx, key, encoded, lifetime()).Result()
	if err != nil {
		return err
	}
	if !ok {
		_ = common.RDB.Del(ctx, key).Err()
		return errMissing
	}
	return nil
}

// A failed/cancelled request releases its reservation without advancing
// history. The lock also expires if its owner crashes.
var releaseScript = redis.NewScript(`
if redis.call("GET",KEYS[1]) == ARGV[1] then
    redis.call("DEL",KEYS[1])
    if ARGV[2] == "1" then redis.call("DEL",KEYS[2]) end
end
return 1`)

func acquire(ctx context.Context, key string) (*snapshot, func(bool), error) {
	rdb := common.RDB
	if !common.RedisEnabled || rdb == nil {
		return memory.acquire(key)
	}
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	lock, owner := key+":inflight", common.GetUUID()
	ok, err := rdb.SetNX(ctx, lock, owner, lifetime()).Result()
	if err != nil {
		return nil, nil, err
	}
	if !ok {
		return nil, nil, errBusy
	}
	release := func(consumed bool) {
		c, done := context.WithTimeout(context.Background(), 2*time.Second)
		defer done()
		_ = releaseScript.Run(c, rdb, []string{lock, key}, owner, consumed).Err()
	}
	state, err := loadRedis(ctx, rdb, key)
	if err != nil {
		release(false)
		return nil, nil, err
	}
	return state, release, nil
}

func loadRedis(ctx context.Context, rdb *redis.Client, key string) (*snapshot, error) {
	raw, err := rdb.Get(ctx, key).Bytes()
	if err != nil {
		return nil, err
	}
	aead, err := cacheCipher()
	if err != nil {
		return nil, err
	}
	compressed, err := aead.Open(raw[:0], nil, raw, []byte(key))
	if err != nil {
		return nil, err
	}
	gz, err := gzip.NewReader(bytes.NewReader(compressed))
	if err != nil {
		return nil, err
	}
	defer gz.Close()
	data, err := io.ReadAll(io.LimitReader(gz, historyLimit()+1))
	if err != nil || int64(len(data)) > historyLimit() {
		return nil, errMissing
	}
	state := &snapshot{}
	if err = common.Unmarshal(data, state); err != nil {
		return nil, err
	}
	if state.size() > historyLimit() || len(state.Messages) < 2 {
		return nil, errMissing
	}
	return state, nil
}
