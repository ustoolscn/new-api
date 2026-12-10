package model

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func retryTestInt64Ptr(v int64) *int64 {
	return &v
}

func setupChannelCacheForRetryTest(t *testing.T, group, modelName string, channels []*Channel) {
	t.Helper()

	oldMemoryCache := common.MemoryCacheEnabled
	common.MemoryCacheEnabled = true

	channelSyncLock.Lock()
	oldGroup2Model2Channels := group2model2channels
	oldChannelsIDM := channelsIDM

	channelsIDM = make(map[int]*Channel, len(channels))
	ids := make([]int, 0, len(channels))
	for _, ch := range channels {
		channelsIDM[ch.Id] = ch
		ids = append(ids, ch.Id)
	}
	group2model2channels = map[string]map[string][]int{
		group: {
			modelName: ids,
		},
	}
	channelSyncLock.Unlock()

	t.Cleanup(func() {
		channelSyncLock.Lock()
		group2model2channels = oldGroup2Model2Channels
		channelsIDM = oldChannelsIDM
		channelSyncLock.Unlock()
		common.MemoryCacheEnabled = oldMemoryCache
	})
}

func TestSelectTargetPriority(t *testing.T) {
	tests := []struct {
		name      string
		all       []int
		available []int
		retry     int
		want      int
	}{
		{
			name:      "retry 0 selects highest priority",
			all:       []int{3, 2, 1},
			available: []int{3, 2, 1},
			retry:     0,
			want:      3,
		},
		{
			name:      "retry 1 after priority 3 excluded selects priority 2 instead of skipping to 1",
			all:       []int{3, 2, 1},
			available: []int{2, 1},
			retry:     1,
			want:      2,
		},
		{
			name:      "retry 2 after priorities 3 and 2 excluded selects priority 1",
			all:       []int{3, 2, 1},
			available: []int{1},
			retry:     2,
			want:      1,
		},
		{
			name:      "retry beyond all priorities wraps to highest remaining available priority",
			all:       []int{3, 2, 1},
			available: []int{3, 2},
			retry:     3,
			want:      3,
		},
		{
			name:      "desired priority missing falls through to next lower available priority",
			all:       []int{3, 2, 1},
			available: []int{3, 1},
			retry:     1,
			want:      1,
		},
		{
			name:      "negative retry clamps to 0",
			all:       []int{3, 2, 1},
			available: []int{3, 2, 1},
			retry:     -1,
			want:      3,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := selectTargetPriority(tc.all, tc.available, tc.retry)
			assert.Equal(t, tc.want, got)
		})
	}
}

func TestGetRandomSatisfiedChannelExcludingPriorityOrder(t *testing.T) {
	t.Run("single channel per priority 3-2-1 retries strictly in order", func(t *testing.T) {
		setupChannelCacheForRetryTest(t, "default", "gpt-4o", []*Channel{
			{Id: 101, Priority: retryTestInt64Ptr(1)},
			{Id: 102, Priority: retryTestInt64Ptr(2)},
			{Id: 103, Priority: retryTestInt64Ptr(3)},
		})

		excluded := map[int]bool{}
		var gotPriorities []int64
		for retry := 0; retry < 4; retry++ {
			ch, err := GetRandomSatisfiedChannelExcluding("default", "gpt-4o", retry, "", excluded)
			require.NoError(t, err)
			if retry == 3 {
				assert.Nil(t, ch)
				continue
			}
			require.NotNil(t, ch)
			gotPriorities = append(gotPriorities, ch.GetPriority())
			excluded[ch.Id] = true
		}
		assert.Equal(t, []int64{3, 2, 1}, gotPriorities)
	})

	t.Run("five priorities 5-4-3-2-1 retry strictly in descending order", func(t *testing.T) {
		setupChannelCacheForRetryTest(t, "default", "gpt-4o", []*Channel{
			{Id: 201, Priority: retryTestInt64Ptr(1)},
			{Id: 202, Priority: retryTestInt64Ptr(2)},
			{Id: 203, Priority: retryTestInt64Ptr(3)},
			{Id: 204, Priority: retryTestInt64Ptr(4)},
			{Id: 205, Priority: retryTestInt64Ptr(5)},
		})

		excluded := map[int]bool{}
		var gotPriorities []int64
		for retry := 0; retry < 5; retry++ {
			ch, err := GetRandomSatisfiedChannelExcluding("default", "gpt-4o", retry, "", excluded)
			require.NoError(t, err)
			require.NotNil(t, ch)
			gotPriorities = append(gotPriorities, ch.GetPriority())
			excluded[ch.Id] = true
		}
		assert.Equal(t, []int64{5, 4, 3, 2, 1}, gotPriorities)
	})

	t.Run("multiple channels in same priority step down then wrap back to remaining highest", func(t *testing.T) {
		setupChannelCacheForRetryTest(t, "default", "gpt-4o", []*Channel{
			{Id: 301, Priority: retryTestInt64Ptr(3)},
			{Id: 302, Priority: retryTestInt64Ptr(3)},
			{Id: 303, Priority: retryTestInt64Ptr(2)},
			{Id: 304, Priority: retryTestInt64Ptr(2)},
			{Id: 305, Priority: retryTestInt64Ptr(1)},
		})

		excluded := map[int]bool{}
		var gotPriorities []int64
		var gotIDs []int
		for retry := 0; retry < 6; retry++ {
			ch, err := GetRandomSatisfiedChannelExcluding("default", "gpt-4o", retry, "", excluded)
			require.NoError(t, err)
			if retry == 5 {
				assert.Nil(t, ch)
				continue
			}
			require.NotNil(t, ch)
			gotPriorities = append(gotPriorities, ch.GetPriority())
			gotIDs = append(gotIDs, ch.Id)
			excluded[ch.Id] = true
		}
		assert.Equal(t, []int64{3, 2, 1, 3, 2}, gotPriorities)
		assert.Len(t, excluded, 5)
		assert.Len(t, gotIDs, 5)
	})
}

func TestGetChannelExcludingPriorityOrderDB(t *testing.T) {
	truncateTables(t)

	channels := []Channel{
		{Id: 401, Name: "p3-a", Key: "sk-1", Status: common.ChannelStatusEnabled, Priority: retryTestInt64Ptr(3)},
		{Id: 402, Name: "p3-b", Key: "sk-2", Status: common.ChannelStatusEnabled, Priority: retryTestInt64Ptr(3)},
		{Id: 403, Name: "p2-a", Key: "sk-3", Status: common.ChannelStatusEnabled, Priority: retryTestInt64Ptr(2)},
		{Id: 404, Name: "p1-a", Key: "sk-4", Status: common.ChannelStatusEnabled, Priority: retryTestInt64Ptr(1)},
	}
	require.NoError(t, DB.Create(&channels).Error)

	abilities := []Ability{
		{Group: "default", Model: "gpt-4o", ChannelId: 401, Enabled: true, Priority: retryTestInt64Ptr(3), Weight: 10},
		{Group: "default", Model: "gpt-4o", ChannelId: 402, Enabled: true, Priority: retryTestInt64Ptr(3), Weight: 10},
		{Group: "default", Model: "gpt-4o", ChannelId: 403, Enabled: true, Priority: retryTestInt64Ptr(2), Weight: 10},
		{Group: "default", Model: "gpt-4o", ChannelId: 404, Enabled: true, Priority: retryTestInt64Ptr(1), Weight: 10},
	}
	require.NoError(t, DB.Create(&abilities).Error)

	t.Run("multi-channel DB path steps down 3-2-1 then wraps to remaining 3", func(t *testing.T) {
		excluded := map[int]bool{}
		var gotPriorities []int64
		for retry := 0; retry < 5; retry++ {
			ch, err := GetChannelExcluding("default", "gpt-4o", retry, "", excluded)
			require.NoError(t, err)
			if retry == 4 {
				assert.Nil(t, ch)
				continue
			}
			require.NotNil(t, ch)
			gotPriorities = append(gotPriorities, ch.GetPriority())
			excluded[ch.Id] = true
		}
		assert.Equal(t, []int64{3, 2, 1, 3}, gotPriorities)
	})

	t.Run("single-channel per priority DB path steps 3-2-1 without skipping 2", func(t *testing.T) {
		require.NoError(t, DB.Where("channel_id = ?", 402).Delete(&Ability{}).Error)

		excluded := map[int]bool{}
		var gotPriorities []int64
		for retry := 0; retry < 4; retry++ {
			ch, err := GetChannelExcluding("default", "gpt-4o", retry, "", excluded)
			require.NoError(t, err)
			if retry == 3 {
				assert.Nil(t, ch)
				continue
			}
			require.NotNil(t, ch)
			gotPriorities = append(gotPriorities, ch.GetPriority())
			excluded[ch.Id] = true
		}
		assert.Equal(t, []int64{3, 2, 1}, gotPriorities)
	})
}
