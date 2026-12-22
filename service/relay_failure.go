package service

import (
	"bufio"
	"context"
	"errors"
	"io"
	"net"

	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/types"
	"github.com/gin-gonic/gin"
)

// The monitor reads this on completion. Retry failures only go into their
// individual log rows, never into a subsequent successful request.
const FinalRelayFailureKey = "final_relay_failure"
const FinalRelayTTFTKey = "final_relay_ttft"

func failure(source, reason string) *types.FailureEvidence {
	return &types.FailureEvidence{Source: source, Reason: reason}
}

func relayRequestError(c *gin.Context) error {
	if c == nil || c.Request == nil {
		return nil
	}
	return c.Request.Context().Err()
}

func downstreamFailure(cause error) *types.FailureEvidence {
	if errors.Is(cause, context.DeadlineExceeded) {
		return failure(types.FailureGateway, "request_deadline")
	}
	if errors.Is(cause, context.Canceled) {
		return failure(types.FailureClient, "request_canceled")
	}
	return failure(types.FailureClient, "downstream_write")
}

// A timeout while waiting for a provider was enforced locally. It does not
// prove that the provider (or a specific end user behind a proxy) closed TCP.
func upstreamReadFailure(c *gin.Context, cause error) *types.FailureEvidence {
	if errors.Is(cause, context.Canceled) {
		if err := relayRequestError(c); err != nil {
			return downstreamFailure(err)
		}
		return failure(types.FailureUnknown, "canceled")
	}
	var timeout net.Error
	if errors.Is(cause, context.DeadlineExceeded) || (errors.As(cause, &timeout) && timeout.Timeout()) {
		if errors.Is(relayRequestError(c), context.DeadlineExceeded) {
			return failure(types.FailureGateway, "request_deadline")
		}
		return failure(types.FailureGateway, "upstream_timeout")
	}
	if errors.Is(cause, io.ErrUnexpectedEOF) || errors.Is(cause, io.EOF) {
		return failure(types.FailureUpstream, "upstream_eof")
	}
	return nil
}

func StreamFailure(c *gin.Context, ss *relaycommon.StreamStatus) *types.FailureEvidence {
	if ss == nil {
		return nil
	}
	switch ss.EndReason {
	case relaycommon.StreamEndReasonClientGone, relaycommon.StreamEndReasonPingFail:
		return downstreamFailure(ss.EndError)
	case relaycommon.StreamEndReasonTimeout:
		return failure(types.FailureGateway, "stream_timeout")
	case relaycommon.StreamEndReasonPanic:
		return failure(types.FailureGateway, "stream_panic")
	case relaycommon.StreamEndReasonScannerErr:
		if errors.Is(ss.EndError, bufio.ErrTooLong) {
			return failure(types.FailureGateway, "stream_limit")
		}
		if cause := upstreamReadFailure(c, ss.EndError); cause != nil {
			return cause
		}
		return failure(types.FailureUpstream, "upstream_read")
	}
	return nil
}

// Classify at the first boundary with evidence. A later downstream cancellation
// cannot overwrite a received HTTP error or a completed streaming diagnosis.
func IdentifyRelayFailure(c *gin.Context, info *relaycommon.RelayInfo, apiErr *types.NewAPIError) *types.FailureEvidence {
	if apiErr == nil {
		return nil
	}
	if apiErr.Failure == nil {
		apiErr.Failure = relayFailureEvidence(c, info, apiErr)
	}
	return apiErr.Failure
}

func relayFailureEvidence(c *gin.Context, info *relaycommon.RelayInfo, apiErr *types.NewAPIError) *types.FailureEvidence {
	if info != nil {
		if cause := StreamFailure(c, info.StreamStatus); cause != nil {
			return cause
		}
	}
	if errors.Is(apiErr, context.Canceled) || errors.Is(apiErr, context.DeadlineExceeded) {
		return upstreamReadFailure(c, apiErr)
	}
	status := apiErr.OriginalStatusCode
	if status == 0 {
		status = apiErr.StatusCode
	}
	switch apiErr.GetErrorCode() {
	case types.ErrorCodeDoRequestFailed, types.ErrorCodeReadResponseBodyFailed:
		if cause := upstreamReadFailure(c, apiErr); cause != nil {
			return cause
		}
		if apiErr.GetErrorCode() == types.ErrorCodeReadResponseBodyFailed {
			return failure(types.FailureUpstream, "upstream_read")
		}
		var networkErr net.Error
		if errors.As(apiErr, &networkErr) {
			return failure(types.FailureUpstream, "upstream_transport")
		}
	case types.ErrorCodeReadRequestBodyFailed, types.ErrorCodeInvalidRequest, types.ErrorCodeBadRequestBody:
		if errors.Is(apiErr, io.ErrUnexpectedEOF) {
			return failure(types.FailureClient, "downstream_read")
		}
		return failure(types.FailureClient, "invalid_request")
	case types.ErrorCodeChannelParamOverrideInvalid, types.ErrorCodeChannelHeaderOverrideInvalid,
		types.ErrorCodeCountTokenFailed, types.ErrorCodeGetChannelFailed, types.ErrorCodeConvertRequestFailed,
		types.ErrorCodeModelPriceError, types.ErrorCodeGenRelayInfoFailed, types.ErrorCodeInvalidApiType,
		types.ErrorCodeJsonMarshalFailed, types.ErrorCodeQueryDataError, types.ErrorCodeUpdateDataError:
		return failure(types.FailureGateway, "gateway_processing")
	case types.ErrorCodeInsufficientUserQuota, types.ErrorCodePreConsumeTokenQuotaFailed,
		types.ErrorCodeSensitiveWordsDetected, types.ErrorCodeAccessDenied:
		return failure(types.FailureGateway, "gateway_policy")
	case types.ErrorCodeBadResponse, types.ErrorCodeBadResponseBody, types.ErrorCodeEmptyResponse:
		if status != 499 {
			if info != nil && info.StreamStatus != nil && info.StreamStatus.EndReason == relaycommon.StreamEndReasonEOF {
				return failure(types.FailureUpstream, "upstream_eof")
			}
			if errors.Is(apiErr, relaycommon.ErrMissingTerminal) {
				return failure(types.FailureUpstream, "upstream_eof")
			}
			return failure(types.FailureUpstream, "upstream_response")
		}
	}
	return failure(types.FailureUnknown, "unconfirmed")
}

func RecordFinalRelayFailure(c *gin.Context, evidence *types.FailureEvidence) {
	if c != nil && evidence != nil {
		c.Set(FinalRelayFailureKey, evidence)
	}
}
