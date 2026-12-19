package wsmanager

import (
	"fmt"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

type Kind string

const (
	KindResponses Kind = "responses"
	KindRealtime  Kind = "realtime"
)

type registration struct {
	id      uint64
	kind    Kind
	closeFn func(reason string)
}

var (
	nextRegID atomic.Uint64

	sessionsMu sync.RWMutex
	sessions   = make(map[int]map[uint64]registration)

	capabilityMu       sync.RWMutex
	upstreamHTTPOnly   = make(map[string]time.Time)
	channelCapKeys     = make(map[int]map[string]struct{})
)

// Register registers an active WebSocket connection bound to a channel so that
// disabling, deleting, or updating that channel can close it immediately.
func Register(channelID int, kind Kind, closeFn func(reason string)) func() {
	if channelID <= 0 || closeFn == nil {
		return func() {}
	}
	id := nextRegID.Add(1)
	sessionsMu.Lock()
	byID := sessions[channelID]
	if byID == nil {
		byID = make(map[uint64]registration)
		sessions[channelID] = byID
	}
	byID[id] = registration{
		id:      id,
		kind:    kind,
		closeFn: closeFn,
	}
	sessionsMu.Unlock()

	var once sync.Once
	return func() {
		once.Do(func() {
			sessionsMu.Lock()
			if byID := sessions[channelID]; byID != nil {
				delete(byID, id)
				if len(byID) == 0 {
					delete(sessions, channelID)
				}
			}
			sessionsMu.Unlock()
		})
	}
}

// CloseChannel closes every active WebSocket session bound to channelID.
func CloseChannel(channelID int, reason string) int {
	if channelID <= 0 {
		return 0
	}
	sessionsMu.Lock()
	byID := sessions[channelID]
	if len(byID) == 0 {
		sessionsMu.Unlock()
		return 0
	}
	callbacks := make([]func(string), 0, len(byID))
	for _, reg := range byID {
		callbacks = append(callbacks, reg.closeFn)
	}
	delete(sessions, channelID)
	sessionsMu.Unlock()

	for _, fn := range callbacks {
		fn(reason)
	}
	return len(callbacks)
}

// ActiveCount returns the number of active registered WebSocket sessions for channelID.
func ActiveCount(channelID int) int {
	sessionsMu.RLock()
	defer sessionsMu.RUnlock()
	return len(sessions[channelID])
}

func capabilityKey(channelID int, baseURL string) string {
	return fmt.Sprintf("%d|%s", channelID, strings.TrimRight(strings.TrimSpace(baseURL), "/"))
}

// MarkUpstreamHTTPOnly caches that an upstream channel rejected WebSocket upgrade
// so auto-mode sessions skip redundant handshake attempts until ttl expires.
func MarkUpstreamHTTPOnly(channelID int, baseURL string, ttl time.Duration) {
	if channelID <= 0 || ttl <= 0 {
		return
	}
	key := capabilityKey(channelID, baseURL)
	until := time.Now().Add(ttl)

	capabilityMu.Lock()
	upstreamHTTPOnly[key] = until
	keys := channelCapKeys[channelID]
	if keys == nil {
		keys = make(map[string]struct{})
		channelCapKeys[channelID] = keys
	}
	keys[key] = struct{}{}
	capabilityMu.Unlock()
}

// IsUpstreamHTTPOnly reports whether channelID+baseURL is currently known to be HTTP-only.
func IsUpstreamHTTPOnly(channelID int, baseURL string) bool {
	if channelID <= 0 {
		return false
	}
	key := capabilityKey(channelID, baseURL)

	capabilityMu.RLock()
	until, ok := upstreamHTTPOnly[key]
	capabilityMu.RUnlock()
	if !ok {
		return false
	}
	if time.Now().After(until) {
		capabilityMu.Lock()
		if current, exists := upstreamHTTPOnly[key]; exists && time.Now().After(current) {
			delete(upstreamHTTPOnly, key)
			if keys := channelCapKeys[channelID]; keys != nil {
				delete(keys, key)
				if len(keys) == 0 {
					delete(channelCapKeys, channelID)
				}
			}
		}
		capabilityMu.Unlock()
		return false
	}
	return true
}

// ClearChannelCapability clears cached WebSocket capability entries for channelID.
func ClearChannelCapability(channelID int) {
	if channelID <= 0 {
		return
	}
	capabilityMu.Lock()
	if keys := channelCapKeys[channelID]; keys != nil {
		for key := range keys {
			delete(upstreamHTTPOnly, key)
		}
		delete(channelCapKeys, channelID)
	}
	capabilityMu.Unlock()
}
