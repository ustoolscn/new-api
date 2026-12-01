package volcengine

import (
	"bytes"
	"encoding/base64"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/textproto"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/dto"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/types"

	"github.com/gin-gonic/gin"
	"github.com/samber/lo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func convertJSONImageForTest(t *testing.T, relayMode int, originModel, upstreamModel string, payload map[string]any) (map[string]any, *relaycommon.RelayInfo, error) {
	t.Helper()
	gin.SetMode(gin.TestMode)

	raw, err := common.Marshal(payload)
	require.NoError(t, err)

	var req dto.ImageRequest
	require.NoError(t, common.Unmarshal(raw, &req))
	if req.N == nil || *req.N == 0 {
		req.N = lo.ToPtr(uint(1))
	}
	if upstreamModel != "" {
		req.Model = upstreamModel
	}

	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", bytes.NewReader(raw))
	c.Request.Header.Set("Content-Type", "application/json")

	info := &relaycommon.RelayInfo{
		RelayMode:       relayMode,
		OriginModelName: originModel,
		ChannelMeta: &relaycommon.ChannelMeta{
			UpstreamModelName: upstreamModel,
		},
	}

	adaptor := &Adaptor{}
	converted, convErr := adaptor.ConvertImageRequest(c, info, req)
	if convErr != nil {
		return nil, info, convErr
	}
	body, ok := converted.(map[string]any)
	require.True(t, ok)
	return body, info, nil
}

func TestVolcengineSeedream55OpenAICompatAndCapabilities(t *testing.T) {
	const (
		v55 = "doubao-seedream-5-5-261028"
		pro = "doubao-seedream-5-0-pro-260628"
		ref = "https://cdn.example/first.png"
	)

	t.Run("5.5 aspect ratio + 3K resolution, aliases and jpg normalization", func(t *testing.T) {
		body, _, err := convertJSONImageForTest(t, constant.RelayModeImagesGenerations, v55, v55, map[string]any{
			"model":             v55,
			"prompt":            "Nordic coffee kettle",
			"image_urls":        []string{ref, "https://cdn.example/second.png"},
			"size":              "16:9",
			"resolution":        "3K",
			"output_format":     "jpg",
			"background":        "opaque",
			"watermark":         false,
			"safety_identifier": "user_hash_01",
		})
		require.NoError(t, err)
		assert.Equal(t, v55, body["model"])
		assert.Equal(t, "3840x2160", body["size"])
		assert.Equal(t, "jpeg", body["output_format"])
		assert.Equal(t, "opaque", body["background"])
		assert.Equal(t, false, body["watermark"])
		assert.Equal(t, "user_hash_01", body["safety_identifier"])
		assert.Equal(t, []string{ref, "https://cdn.example/second.png"}, body["image"])
		assert.NotContains(t, body, "resolution")
		assert.NotContains(t, body, "image_urls")
		assert.NotContains(t, body, "n")
	})

	t.Run("5.5 mapped shorthand model honors 3K shorthand and native transparent text-to-image", func(t *testing.T) {
		body, _, err := convertJSONImageForTest(t, constant.RelayModeImagesGenerations, "seedream-5-5", v55, map[string]any{
			"model":      "seedream-5-5",
			"prompt":     "glass fox",
			"size":       "3K",
			"background": "transparent",
		})
		require.NoError(t, err)
		assert.Equal(t, v55, body["model"])
		assert.Equal(t, "2880x2880", body["size"])
		assert.Equal(t, "transparent", body["background"])
	})

	t.Run("5.5 endpoint ID mapping preserves 5.5 rules while sending upstream endpoint model", func(t *testing.T) {
		body, _, err := convertJSONImageForTest(t, constant.RelayModeImagesGenerations, v55, "ep-20261028-seedream", map[string]any{
			"model":      v55,
			"prompt":     "a panoramic mountain",
			"size":       "3840x2160",
			"background": "auto",
		})
		require.NoError(t, err)
		assert.Equal(t, "ep-20261028-seedream", body["model"])
		assert.Equal(t, "3840x2160", body["size"])
		assert.Equal(t, "auto", body["background"])
	})

	t.Run("5.5 layer decomposition without prompt with max_images and rich-text OCR", func(t *testing.T) {
		body, _, err := convertJSONImageForTest(t, constant.RelayModeImagesGenerations, v55, v55, map[string]any{
			"model":               v55,
			"image":               ref,
			"layer_decomposition": true,
			"size":                "auto",
			"layer_decomposition_options": map[string]any{
				"max_images":       100,
				"text_recognition": true,
			},
		})
		require.NoError(t, err)
		assert.Equal(t, ref, body["image"])
		assert.Equal(t, true, body["layer_decomposition"])
		assert.Equal(t, "auto", body["size"])
		assert.NotContains(t, body, "prompt")
		layerOpts, ok := body["layer_decomposition_options"].(map[string]any)
		require.True(t, ok)
		assert.Equal(t, int64(100), layerOpts["max_images"])
		assert.Equal(t, true, layerOpts["text_recognition"])
	})

	t.Run("5.5 transparent image with multiple reference images", func(t *testing.T) {
		body, _, err := convertJSONImageForTest(t, constant.RelayModeImagesEdits, v55, v55, map[string]any{
			"model":         v55,
			"prompt":        "extract stickers",
			"image":         []string{ref, "https://cdn.example/second.png"},
			"background":    "transparent",
			"output_format": "png",
			"size":          "2k",
		})
		require.NoError(t, err)
		assert.Equal(t, "2K", body["size"])
		assert.Equal(t, "transparent", body["background"])
		assert.Equal(t, "png", body["output_format"])
	})

	t.Run("5.0 pro accepts fast optimize_prompt_options", func(t *testing.T) {
		body, _, err := convertJSONImageForTest(t, constant.RelayModeImagesGenerations, pro, pro, map[string]any{
			"model":                   pro,
			"prompt":                  "a cat",
			"optimize_prompt_options": map[string]any{"mode": "fast"},
		})
		require.NoError(t, err)
		assert.Equal(t, map[string]any{"mode": "fast"}, body["optimize_prompt_options"])
	})

	t.Run("5.0 lite accepts web_search tools and stream", func(t *testing.T) {
		const lite = "doubao-seedream-5-0-lite-260128"
		body, info, err := convertJSONImageForTest(t, constant.RelayModeImagesGenerations, lite, lite, map[string]any{
			"model":  lite,
			"prompt": "latest weather poster",
			"size":   "2K",
			"tools":  []map[string]any{{"type": "web_search"}},
			"stream": true,
		})
		require.NoError(t, err)
		assert.Equal(t, true, body["stream"])
		assert.True(t, info.IsStream)
		assert.Len(t, body["tools"], 1)
	})
}

func TestVolcengineSeedreamValidationErrors(t *testing.T) {
	const (
		v55 = "doubao-seedream-5-5-261028"
		pro = "doubao-seedream-5-0-pro-260628"
		v40 = "doubao-seedream-4-0-250828"
		ref = "https://cdn.example/first.png"
	)

	cases := []struct {
		name      string
		relayMode int
		model     string
		payload   map[string]any
		wantErr   string
	}{
		{
			name:      "5.5 exceeds pixel ceiling 2881x2880",
			relayMode: constant.RelayModeImagesGenerations,
			model:     v55,
			payload:   map[string]any{"model": v55, "prompt": "a cat", "size": "2881x2880"},
			wantErr:   "outside the model's pixel",
		},
		{
			name:      "5.5 layer decomposition rejects background",
			relayMode: constant.RelayModeImagesGenerations,
			model:     v55,
			payload:   map[string]any{"model": v55, "image": ref, "layer_decomposition": true, "background": "auto"},
			wantErr:   "background is not supported with layer_decomposition",
		},
		{
			name:      "5.5 layer max_images bounded at 100",
			relayMode: constant.RelayModeImagesGenerations,
			model:     v55,
			payload:   map[string]any{"model": v55, "image": ref, "layer_decomposition": true, "layer_decomposition_options": map[string]any{"max_images": 101}},
			wantErr:   "max_images must be an integer between 2 and 100",
		},
		{
			name:      "5.5 layer text_recognition must be boolean",
			relayMode: constant.RelayModeImagesGenerations,
			model:     v55,
			payload:   map[string]any{"model": v55, "image": ref, "layer_decomposition": true, "layer_decomposition_options": map[string]any{"text_recognition": "yes"}},
			wantErr:   "text_recognition must be a boolean",
		},
		{
			name:      "5.0 pro rejects layer max_images",
			relayMode: constant.RelayModeImagesGenerations,
			model:     pro,
			payload:   map[string]any{"model": pro, "image": ref, "layer_decomposition": true, "layer_decomposition_options": map[string]any{"max_images": 10}},
			wantErr:   "max_images is not supported by this model",
		},
		{
			name:      "5.0 pro rejects layer text_recognition",
			relayMode: constant.RelayModeImagesGenerations,
			model:     pro,
			payload:   map[string]any{"model": pro, "image": ref, "layer_decomposition": true, "layer_decomposition_options": map[string]any{"text_recognition": true}},
			wantErr:   "text_recognition is not supported by this model",
		},
		{
			name:      "layer_decomposition_options needs layer_decomposition",
			relayMode: constant.RelayModeImagesGenerations,
			model:     v55,
			payload:   map[string]any{"model": v55, "prompt": "a cat", "layer_decomposition_options": map[string]any{"max_images": 10}},
			wantErr:   "layer_decomposition_options requires layer_decomposition: true",
		},
		{
			name:      "5.0 pro rejects background auto",
			relayMode: constant.RelayModeImagesGenerations,
			model:     pro,
			payload:   map[string]any{"model": pro, "prompt": "a cat", "image": ref, "background": "auto"},
			wantErr:   "background must be opaque or transparent",
		},
		{
			name:      "5.0 pro transparent background needs one input image",
			relayMode: constant.RelayModeImagesGenerations,
			model:     pro,
			payload:   map[string]any{"model": pro, "prompt": "a cat", "background": "transparent"},
			wantErr:   "requires exactly one input image",
		},
		{
			name:      "transparent background rejects jpeg output",
			relayMode: constant.RelayModeImagesGenerations,
			model:     v55,
			payload:   map[string]any{"model": v55, "prompt": "a cat", "background": "transparent", "output_format": "jpg"},
			wantErr:   "cannot be combined with output_format jpeg",
		},
		{
			name:      "safety_identifier length bounded at 64",
			relayMode: constant.RelayModeImagesGenerations,
			model:     v55,
			payload:   map[string]any{"model": v55, "prompt": "a cat", "safety_identifier": strings.Repeat("a", 65)},
			wantErr:   "safety_identifier must be a string of at most 64 characters",
		},
		{
			name:      "4.0 rejects safety_identifier",
			relayMode: constant.RelayModeImagesGenerations,
			model:     v40,
			payload:   map[string]any{"model": v40, "prompt": "a cat", "safety_identifier": "user_1"},
			wantErr:   "safety_identifier is not supported",
		},
		{
			name:      "4.0 rejects output_format",
			relayMode: constant.RelayModeImagesGenerations,
			model:     v40,
			payload:   map[string]any{"model": v40, "prompt": "a cat", "output_format": "png"},
			wantErr:   "output_format is not supported",
		},
		{
			name:      "edit mode requires image",
			relayMode: constant.RelayModeImagesEdits,
			model:     v55,
			payload:   map[string]any{"model": v55, "prompt": "edit this"},
			wantErr:   "image is required",
		},
		{
			name:      "n > 1 rejected",
			relayMode: constant.RelayModeImagesGenerations,
			model:     v55,
			payload:   map[string]any{"model": v55, "prompt": "a cat", "n": 2},
			wantErr:   "n must be 1",
		},
		{
			name:      "mask rejected",
			relayMode: constant.RelayModeImagesEdits,
			model:     v55,
			payload:   map[string]any{"model": v55, "prompt": "edit", "image": ref, "mask": "https://cdn.example/mask.png"},
			wantErr:   "mask is not supported",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, _, err := convertJSONImageForTest(t, tc.relayMode, tc.model, tc.model, tc.payload)
			require.Error(t, err)
			assert.Contains(t, err.Error(), tc.wantErr)
		})
	}
}

func TestVolcengineSeedreamMultipartEditConversion(t *testing.T) {
	gin.SetMode(gin.TestMode)
	const v55 = "doubao-seedream-5-5-261028"

	var rawBody bytes.Buffer
	writer := multipart.NewWriter(&rawBody)
	require.NoError(t, writer.WriteField("model", v55))
	require.NoError(t, writer.WriteField("layer_decomposition", "true"))
	require.NoError(t, writer.WriteField("layer_decomposition_options", `{"max_images":12,"text_recognition":true}`))
	require.NoError(t, writer.WriteField("output_format", "png"))
	require.NoError(t, writer.WriteField("size", "1.5K"))
	require.NoError(t, writer.WriteField("safety_identifier", "user-42"))

	h := make(textproto.MIMEHeader)
	h.Set("Content-Disposition", `form-data; name="image"; filename="poster.PNG"`)
	h.Set("Content-Type", "IMAGE/PNG; charset=binary")
	part, err := writer.CreatePart(h)
	require.NoError(t, err)
	rawImageBytes := []byte("fake-png-bytes")
	_, err = part.Write(rawImageBytes)
	require.NoError(t, err)
	require.NoError(t, writer.Close())

	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", &rawBody)
	c.Request.Header.Set("Content-Type", writer.FormDataContentType())

	imageReq, err := helper.GetAndValidOpenAIImageRequest(c, constant.RelayModeImagesEdits)
	require.NoError(t, err)

	info := &relaycommon.RelayInfo{
		RelayMode:       constant.RelayModeImagesEdits,
		OriginModelName: v55,
		ChannelMeta: &relaycommon.ChannelMeta{
			UpstreamModelName: v55,
		},
	}
	adaptor := &Adaptor{}
	converted, err := adaptor.ConvertImageRequest(c, info, *imageReq)
	require.NoError(t, err)

	body, ok := converted.(map[string]any)
	require.True(t, ok)
	assert.Equal(t, v55, body["model"])
	assert.Equal(t, true, body["layer_decomposition"])
	assert.Equal(t, "1.5K", body["size"])
	assert.Equal(t, "png", body["output_format"])
	assert.Equal(t, "user-42", body["safety_identifier"])
	assert.NotContains(t, body, "prompt")

	expectedDataURI := "data:image/png;base64," + base64.StdEncoding.EncodeToString(rawImageBytes)
	assert.Equal(t, []string{expectedDataURI}, body["image"])

	layerOpts, ok := body["layer_decomposition_options"].(map[string]any)
	require.True(t, ok)
	assert.Equal(t, int64(12), layerOpts["max_images"])
	assert.Equal(t, true, layerOpts["text_recognition"])

	header := make(http.Header)
	require.NoError(t, adaptor.SetupRequestHeader(c, &header, info))
	assert.Equal(t, gin.MIMEJSON, header.Get("Content-Type"))

	url, err := adaptor.GetRequestURL(info)
	require.NoError(t, err)
	assert.True(t, strings.HasSuffix(url, "/api/v3/images/generations"))
}

func TestVolcengineSeedreamResponsePreservesLayerOCRAndUsage(t *testing.T) {
	gin.SetMode(gin.TestMode)
	const v55 = "doubao-seedream-5-5-261028"

	upstreamJSON := `{
		"model": "doubao-seedream-5-5-261028",
		"created": 1795880120,
		"data": [
			{"url": "https://ark-content.example/base.png", "size": "2560x1440", "output_format": "png", "background": "opaque", "z_index": 0},
			{
				"url": "https://ark-content.example/layer6.png",
				"size": "1166x899",
				"output_format": "png",
				"background": "transparent",
				"z_index": 6,
				"name": "Presenter info",
				"description": "Regular two-line presenter caption",
				"bounding_box": {"absolute": [1142, 528, 1474, 784], "normalized": [643, 529, 830, 786]},
				"text_recognition": {"text": "Presented By : Anna"}
			},
			{"url": "https://ark-content.example/uhd.png", "size": "3840x2160", "output_format": "png", "background": "opaque"}
		],
		"usage": {"input_images": 1, "generated_images": 3}
	}`

	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", nil)

	info := &relaycommon.RelayInfo{
		RelayMode:       constant.RelayModeImagesGenerations,
		OriginModelName: v55,
		ChannelMeta: &relaycommon.ChannelMeta{
			UpstreamModelName: v55,
		},
		PriceData: types.PriceData{
			UsePrice:   true,
			ModelPrice: 0.05,
		},
	}
	resp := &http.Response{
		StatusCode: http.StatusOK,
		Header:     http.Header{"Content-Type": []string{"application/json"}},
		Body:       io.NopCloser(strings.NewReader(upstreamJSON)),
	}

	adaptor := &Adaptor{}
	_, apiErr := adaptor.DoResponse(c, resp, info)
	require.Nil(t, apiErr)

	// Image count multiplier updates to actual delivered image count (3).
	assert.Equal(t, float64(3), info.PriceData.OtherRatios()["n"])

	var got map[string]any
	require.NoError(t, common.Unmarshal(w.Body.Bytes(), &got))
	data, ok := got["data"].([]any)
	require.True(t, ok)
	require.Len(t, data, 3)

	layer := data[1].(map[string]any)
	assert.Equal(t, float64(6), layer["z_index"])
	assert.Equal(t, "transparent", layer["background"])
	assert.Equal(t, "Presenter info", layer["name"])
	assert.Equal(t, map[string]any{"text": "Presented By : Anna"}, layer["text_recognition"])
	assert.Equal(t, map[string]any{"input_images": float64(1), "generated_images": float64(3)}, got["usage"])
}

func TestVolcengineSeedreamThirdPartyProxyAndAliases(t *testing.T) {
	adaptor := &Adaptor{}

	t.Run("custom third-party base URL and /api/v3 deduplication", func(t *testing.T) {
		for _, baseURL := range []string{
			"https://api.apikey.fan",
			"https://api.apikey.fan/",
			"https://api.apikey.fan/api/v3",
			"https://api.apikey.fan/api/v3/",
		} {
			info := &relaycommon.RelayInfo{
				RelayMode: constant.RelayModeImagesGenerations,
				ChannelMeta: &relaycommon.ChannelMeta{
					ChannelBaseUrl: baseURL,
				},
			}
			gotURL, err := adaptor.GetRequestURL(info)
			require.NoError(t, err)
			assert.Equal(t, "https://api.apikey.fan/api/v3/images/generations", gotURL)
		}
	})

	t.Run("seedream-5-5 shorthand profile, webp->png and user->safety_identifier", func(t *testing.T) {
		body, _, err := convertJSONImageForTest(t, constant.RelayModeImagesGenerations, "seedream-5-5", "seedream-5-5", map[string]any{
			"model":         "seedream-5-5",
			"prompt":        "minimalist glass badge",
			"size":          "16:9",
			"resolution":    "3K",
			"output_format": "webp",
			"background":    "transparent",
			"user":          "end_user_99",
		})
		require.NoError(t, err)
		assert.Equal(t, "seedream-5-5", body["model"])
		assert.Equal(t, "3840x2160", body["size"])
		assert.Equal(t, "png", body["output_format"])
		assert.Equal(t, "transparent", body["background"])
		assert.Equal(t, "end_user_99", body["safety_identifier"])
		assert.NotContains(t, body, "user")
	})

	t.Run("explicit safety_identifier takes precedence over user", func(t *testing.T) {
		body, _, err := convertJSONImageForTest(t, constant.RelayModeImagesGenerations, "seedream-5-5", "seedream-5-5", map[string]any{
			"model":             "seedream-5-5",
			"prompt":            "a cat",
			"user":              "fallback_user",
			"safety_identifier": "explicit_id",
		})
		require.NoError(t, err)
		assert.Equal(t, "explicit_id", body["safety_identifier"])
	})
}
