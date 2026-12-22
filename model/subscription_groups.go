package model

import (
	"strconv"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/pkg/cachex"
	"github.com/samber/hot"
)

const subscriptionGrantedGroupsCacheNamespace = "new-api:subscription_granted_groups:v1"

var (
	subscriptionGrantedGroupsCacheOnce sync.Once
	subscriptionGrantedGroupsCache     *cachex.HybridCache[[]string]
)

func getSubscriptionGrantedGroupsCache() *cachex.HybridCache[[]string] {
	subscriptionGrantedGroupsCacheOnce.Do(func() {
		ttl := 60 * time.Second
		subscriptionGrantedGroupsCache = cachex.NewHybridCache[[]string](cachex.HybridCacheConfig[[]string]{
			Namespace: cachex.Namespace(subscriptionGrantedGroupsCacheNamespace),
			Redis:     common.RDB,
			RedisEnabled: func() bool {
				return common.RedisEnabled && common.RDB != nil
			},
			RedisCodec: cachex.JSONCodec[[]string]{},
			Memory: func() *hot.HotCache[string, []string] {
				return hot.NewHotCache[string, []string](hot.LRU, 10000).
					WithTTL(ttl).
					WithJanitor().
					Build()
			},
		})
	})
	return subscriptionGrantedGroupsCache
}

func InvalidateUserSubscriptionGroupCache(userId int) {
	if userId <= 0 {
		return
	}
	_, _ = getSubscriptionGrantedGroupsCache().DeleteMany([]string{strconv.Itoa(userId)})
}

func PurgeAllSubscriptionGroupCaches() {
	_ = getSubscriptionGrantedGroupsCache().Purge()
}

// GetUserSubscriptionGrantedGroups returns the deduplicated list of groups granted to a user
// by their currently active subscriptions with GrantGroupAccess enabled.
func GetUserSubscriptionGrantedGroups(userId int) ([]string, error) {
	if userId <= 0 {
		return nil, nil
	}
	cacheKey := strconv.Itoa(userId)
	if cached, found, err := getSubscriptionGrantedGroupsCache().Get(cacheKey); err == nil && found {
		return cached, nil
	}
	now := GetDBTimestamp()
	var subs []UserSubscription
	if err := DB.Select("id", "allowed_groups", "grant_group_access").
		Where("user_id = ? AND status IN ? AND start_time <= ? AND end_time > ? AND grant_group_access = ?",
			userId, []string{SubscriptionStatusActive, SubscriptionStatusScheduled}, now, now, true).
		Find(&subs).Error; err != nil {
		return nil, err
	}
	seen := make(map[string]struct{})
	groups := make([]string, 0)
	for _, sub := range subs {
		for _, g := range NormalizeStringList(unmarshalJSONString[string](sub.AllowedGroupsJSON)) {
			if _, ok := seen[g]; ok {
				continue
			}
			seen[g] = struct{}{}
			groups = append(groups, g)
		}
	}
	_ = getSubscriptionGrantedGroupsCache().SetWithTTL(cacheKey, groups, 60*time.Second)
	return groups, nil
}
