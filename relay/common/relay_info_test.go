package common

import (
	"testing"
	"time"

	"github.com/QuantumNous/new-api/types"
	"github.com/stretchr/testify/require"
)

func TestStreamTTFTSameTickAndMissingResponse(t *testing.T) {
	start := time.Unix(123, 0)
	info := &RelayInfo{IsStream: true}
	require.False(t, info.HasSendResponse())
	info.StartTime = start
	info.BeginAttempt()
	_, timed := info.StreamTTFT()
	require.False(t, timed)

	info.FirstResponseTime = start
	require.True(t, info.HasSendResponse())
	ms, timed := info.StreamTTFT()
	require.True(t, timed)
	require.Zero(t, ms)

	retry := start.Add(2 * time.Second)
	_, timed = info.StreamTTFTSince(retry)
	require.False(t, timed)
	info.FirstResponseTime = retry
	ms, timed = info.StreamTTFTSince(retry)
	require.True(t, timed)
	require.Zero(t, ms)
	ms, timed = info.StreamTTFT()
	require.True(t, timed)
	require.EqualValues(t, 2000, ms)

	info.IsStream = false
	_, timed = info.StreamTTFTSince(retry)
	require.False(t, timed)
}

func TestRelayInfoGetFinalRequestRelayFormatPrefersExplicitFinal(t *testing.T) {
	info := &RelayInfo{
		RelayFormat:             types.RelayFormatOpenAI,
		RequestConversionChain:  []types.RelayFormat{types.RelayFormatOpenAI, types.RelayFormatClaude},
		FinalRequestRelayFormat: types.RelayFormatOpenAIResponses,
	}

	require.Equal(t, types.RelayFormat(types.RelayFormatOpenAIResponses), info.GetFinalRequestRelayFormat())
}

func TestRelayInfoGetFinalRequestRelayFormatFallsBackToConversionChain(t *testing.T) {
	info := &RelayInfo{
		RelayFormat:            types.RelayFormatOpenAI,
		RequestConversionChain: []types.RelayFormat{types.RelayFormatOpenAI, types.RelayFormatClaude},
	}

	require.Equal(t, types.RelayFormat(types.RelayFormatClaude), info.GetFinalRequestRelayFormat())
}

func TestRelayInfoGetFinalRequestRelayFormatFallsBackToRelayFormat(t *testing.T) {
	info := &RelayInfo{
		RelayFormat: types.RelayFormatGemini,
	}

	require.Equal(t, types.RelayFormat(types.RelayFormatGemini), info.GetFinalRequestRelayFormat())
}

func TestRelayInfoGetFinalRequestRelayFormatNilReceiver(t *testing.T) {
	var info *RelayInfo
	require.Equal(t, types.RelayFormat(""), info.GetFinalRequestRelayFormat())
}
