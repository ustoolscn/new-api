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

func TestEstimateRequestToken_AllFormatsSkipMediaDownloadAndBase64Decode(t *testing.T) {
	gin.SetMode(gin.TestMode)
	prevCount := constant.CountToken
	prevMedia := constant.GetMediaToken
	prevMediaNotStream := constant.GetMediaTokenNotStream
	constant.CountToken = true
	constant.GetMediaToken = true
	constant.GetMediaTokenNotStream = true
	defer func() {
		constant.CountToken = prevCount
		constant.GetMediaToken = prevMedia
		constant.GetMediaTokenNotStream = prevMediaNotStream
	}()

	cases := []struct {
		name        string
		path        string
		model       string
		relayFormat types.RelayFormat
		isStream    bool
	}{
		{name: "openai-responses-stream", path: "/v1/responses", model: "gpt-5.4", relayFormat: types.RelayFormatOpenAIResponses, isStream: true},
		{name: "openai-chat-stream", path: "/v1/chat/completions", model: "gpt-4o", relayFormat: types.RelayFormatOpenAI, isStream: true},
		{name: "openai-chat-nonstream", path: "/v1/chat/completions", model: "gpt-4o", relayFormat: types.RelayFormatOpenAI, isStream: false},
		{name: "claude-messages", path: "/v1/messages", model: "claude-sonnet-4-5", relayFormat: types.RelayFormatClaude, isStream: true},
		{name: "gemini", path: "/v1beta/models/gemini-2.5-pro:generateContent", model: "gemini-2.5-pro", relayFormat: types.RelayFormatGemini, isStream: false},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rec := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(rec)
			c.Request = httptest.NewRequest("POST", tc.path, nil)
			common.SetContextKey(c, constant.ContextKeyOriginalModel, tc.model)

			info := &relaycommon.RelayInfo{
				RelayFormat: tc.relayFormat,
				IsStream:    tc.isStream,
			}

			// Provide unreachable URLs, invalid base64, and an unknown-type URL:
			// if EstimateRequestToken tried to fetch or decode any media, it would error.
			meta := &types.TokenCountMeta{
				TokenType:   types.TokenTypeTextNumber,
				CombineText: "inspect these media files",
				Files: []*types.FileMeta{
					{
						FileType: types.FileTypeImage,
						Source:   types.NewURLFileSource("http://127.0.0.1:1/never-fetched.png"),
					},
					{
						FileType: types.FileTypeImage,
						Source:   types.NewBase64FileSource("data:image/png;base64,!!!NOT_VALID_BASE64!!!", "image/png"),
					},
					{
						FileType: "",
						Source:   types.NewURLFileSource("http://127.0.0.1:1/never-fetched-video.mp4"),
					},
					{
						FileType: "",
						Source:   types.NewBase64FileSource("!!!NOT_VALID_BASE64!!!", "video/mp4"),
					},
				},
			}

			tokens, err := EstimateRequestToken(c, meta, info)
			require.NoError(t, err)
			require.GreaterOrEqual(t, tokens, 10000)
		})
	}
}
