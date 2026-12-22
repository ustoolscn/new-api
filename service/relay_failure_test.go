package service

import (
	"bufio"
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestFailureSourceRequiresEvidenceBeyond499(t *testing.T) {
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	c.Request = httptest.NewRequest("POST", "/v1/responses", nil).WithContext(ctx)
	upstream := RelayErrorHandler(ctx, &http.Response{StatusCode: 499, Body: io.NopCloser(strings.NewReader(`{"error":{"message":"canceled"}}`))}, false)
	ResetStatusCode(upstream, `{"499":"502"}`)
	require.Equal(t, 502, upstream.StatusCode)
	cancel()
	for _, test := range []struct {
		name           string
		api            *types.NewAPIError
		source, reason string
		original       int
	}{
		{"upstream HTTP precedes a late downstream close", upstream, types.FailureUpstream, "upstream_http", 499},
		{"unclassified status", types.NewErrorWithStatusCode(errors.New("client disconnected"), types.ErrorCodeBadResponse, 499), types.FailureUnknown, "unconfirmed", 0},
		{"downstream context", relaycommon.ResponsesInterrupted(ctx.Err()), types.FailureClient, "request_canceled", 0},
		{"masked transport retains cancellation", types.NewError(context.Canceled, types.ErrorCodeDoRequestFailed, types.ErrOptionWithHideErrMsg("upstream error")), types.FailureClient, "request_canceled", 0},
		{"early upstream EOF", relaycommon.ResponsesInterrupted(nil), types.FailureUpstream, "upstream_eof", 0},
	} {
		t.Run(test.name, func(t *testing.T) {
			cause := IdentifyRelayFailure(c, nil, test.api)
			require.NotNil(t, cause)
			assert.Equal(t, test.source, cause.Source)
			assert.Equal(t, test.reason, cause.Reason)
			assert.Equal(t, test.original, cause.UpstreamStatus)
			if cause.Source == types.FailureClient {
				assert.False(t, IsUpstreamAvailabilityError(test.api))
				assert.False(t, ShouldDisableChannel(test.api))
			}
		})
	}
	_, _, eventErr := relaycommon.ResponsesOutcome("response.cancelled", nil)
	require.NotNil(t, eventErr)
	cause := IdentifyRelayFailure(c, nil, eventErr)
	assert.Equal(t, types.FailureUpstream, cause.Source)
	assert.Equal(t, "upstream_canceled", cause.Reason)
}

func TestStreamFailurePreservesFirstBoundaryAcrossRetries(t *testing.T) {
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest("POST", "/v1/messages", nil)
	info := &relaycommon.RelayInfo{IsStream: true}
	for _, test := range []struct {
		end            relaycommon.StreamEndReason
		cause          error
		source, reason string
	}{
		{relaycommon.StreamEndReasonTimeout, nil, "gateway", "stream_timeout"},
		{relaycommon.StreamEndReasonPanic, nil, "gateway", "stream_panic"},
		{relaycommon.StreamEndReasonClientGone, context.DeadlineExceeded, "gateway", "request_deadline"},
		{relaycommon.StreamEndReasonClientGone, context.Canceled, "client", "request_canceled"},
		{relaycommon.StreamEndReasonScannerErr, bufio.ErrTooLong, "gateway", "stream_limit"},
		{relaycommon.StreamEndReasonScannerErr, io.ErrUnexpectedEOF, "upstream", "upstream_eof"},
		{relaycommon.StreamEndReasonScannerErr, context.Canceled, "unknown", "canceled"},
		{relaycommon.StreamEndReasonPingFail, io.ErrClosedPipe, "client", "downstream_write"},
	} {
		info.BeginAttempt()
		assert.Nil(t, info.StreamStatus)
		info.StreamStatus = relaycommon.NewStreamStatus()
		info.StreamStatus.SetEndReason(test.end, test.cause)
		info.StreamStatus.SetEndReason(relaycommon.StreamEndReasonEOF, nil)
		cause := IdentifyRelayFailure(c, info, relaycommon.ResponsesInterrupted(nil))
		require.NotNil(t, cause)
		assert.Equal(t, test.source, cause.Source)
		assert.Equal(t, test.reason, cause.Reason)
	}
	assert.Nil(t, StreamFailure(c, nil))
}
