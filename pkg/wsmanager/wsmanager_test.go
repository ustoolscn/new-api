package wsmanager

import (
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

func TestRegisterAndCloseChannel(t *testing.T) {
	const channelID = 90001
	var closedCount atomic.Int32
	var lastReason atomic.Value

	unreg1 := Register(channelID, KindResponses, func(reason string) {
		closedCount.Add(1)
		lastReason.Store(reason)
	})
	unreg2 := Register(channelID, KindResponses, func(reason string) {
		closedCount.Add(1)
	})

	require.Equal(t, 2, ActiveCount(channelID))

	unreg2()
	require.Equal(t, 1, ActiveCount(channelID))

	n := CloseChannel(channelID, "channel disabled")
	require.Equal(t, 1, n)
	require.Equal(t, int32(1), closedCount.Load())
	require.Equal(t, "channel disabled", lastReason.Load())
	require.Equal(t, 0, ActiveCount(channelID))

	// Safe to unregister again after close.
	unreg1()
	require.Equal(t, 0, ActiveCount(channelID))
}

func TestUpstreamHTTPOnlyCapabilityCache(t *testing.T) {
	const channelID = 90002
	baseURL := "https://upstream.example.com/"
	ClearChannelCapability(channelID)

	require.False(t, IsUpstreamHTTPOnly(channelID, baseURL))

	MarkUpstreamHTTPOnly(channelID, baseURL, 200*time.Millisecond)
	require.True(t, IsUpstreamHTTPOnly(channelID, "https://upstream.example.com"))
	require.False(t, IsUpstreamHTTPOnly(channelID, "https://other.example.com"))

	ClearChannelCapability(channelID)
	require.False(t, IsUpstreamHTTPOnly(channelID, baseURL))

	MarkUpstreamHTTPOnly(channelID, baseURL, 20*time.Millisecond)
	time.Sleep(35 * time.Millisecond)
	require.False(t, IsUpstreamHTTPOnly(channelID, baseURL))
}
