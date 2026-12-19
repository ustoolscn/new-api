package service

import (
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestEstimateRequestToken_ResponsesSkipsImageDownloadAndBase64Decode(t *testing.T) {
	gin.SetMode(gin.TestMode)
	prevCount := constant.CountToken
	prevMedia := constant.GetMediaToken
	constant.CountToken = true
	constant.GetMediaToken = true
	defer func() {
		constant.CountToken = prevCount
		constant.GetMediaToken = prevMedia
	}()

	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest("POST", "/v1/responses", nil)
	common.SetContextKey(c, constant.ContextKeyOriginalModel, "gpt-5.4")

	info := &relaycommon.RelayInfo{
		RelayFormat: types.RelayFormatOpenAIResponses,
		IsStream:    true,
	}

	// Provide both an unreachable URL and invalid base64: if EstimateRequestToken
	// tried to download or base64-decode them, it would return an error.
	meta := &types.TokenCountMeta{
		TokenType:   types.TokenTypeTextNumber,
		CombineText: "inspect these images",
		Files: []*types.FileMeta{
			{
				FileType: types.FileTypeImage,
				Source:   types.NewURLFileSource("http://127.0.0.1:1/never-fetched.png"),
			},
			{
				FileType: types.FileTypeImage,
				Source:   types.NewBase64FileSource("data:image/png;base64,!!!NOT_VALID_BASE64!!!", "image/png"),
			},
		},
	}

	tokens, err := EstimateRequestToken(c, meta, info)
	require.NoError(t, err)
	require.GreaterOrEqual(t, tokens, 2048)
}
