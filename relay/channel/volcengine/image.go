package volcengine

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"mime/multipart"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/dto"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/types"

	"github.com/gin-gonic/gin"
)

const (
	seedreamMaxInputImageBytes = 31457280 // 30 MiB per Ark reference image limit
)

type seedreamImageProfile struct {
	Presets            []string
	MinPixels          int64
	MaxPixels          int64
	MaxReferenceImages int
	Sequential         bool
	Layers             bool
	OutputFormat       bool
	Background         bool
	Tools              bool
	FastPromptMode     bool
	RGBA               bool
	LayerImages        int
	OCR                bool
	HighResTier        bool
	SafetyIdentifier   bool
}

var (
	seedreamImageResolutions = []string{"1K", "1.5K", "2K", "3K", "4K"}
	seedreamLayerSizePresets = []string{"1K", "1.5K", "2K"}

	seedreamImageProfiles = map[string]seedreamImageProfile{
		"doubao-seedream-5-5-261028": {
			Presets:            []string{"1K", "1.5K", "2K"},
			MinPixels:          921600,
			MaxPixels:          8294400,
			MaxReferenceImages: 10,
			Sequential:         false,
			Layers:             true,
			OutputFormat:       true,
			Background:         true,
			Tools:              false,
			FastPromptMode:     false,
			RGBA:               true,
			LayerImages:        100,
			OCR:                true,
			HighResTier:        true,
			SafetyIdentifier:   true,
		},
		"seedream-5-5": {
			Presets:            []string{"1K", "1.5K", "2K"},
			MinPixels:          921600,
			MaxPixels:          8294400,
			MaxReferenceImages: 10,
			Sequential:         false,
			Layers:             true,
			OutputFormat:       true,
			Background:         true,
			Tools:              false,
			FastPromptMode:     false,
			RGBA:               true,
			LayerImages:        100,
			OCR:                true,
			HighResTier:        true,
			SafetyIdentifier:   true,
		},
		"doubao-seedream-5-0-pro-260628": {
			Presets:            []string{"1K", "1.5K", "2K"},
			MinPixels:          921600,
			MaxPixels:          4624220,
			MaxReferenceImages: 10,
			Sequential:         false,
			Layers:             true,
			OutputFormat:       true,
			Background:         true,
			Tools:              false,
			FastPromptMode:     true,
			SafetyIdentifier:   true,
		},
		"doubao-seedream-5-0-flash-260915": {
			Presets:            []string{"1K", "1.5K", "2K"},
			MinPixels:          921600,
			MaxPixels:          4624220,
			MaxReferenceImages: 10,
			Sequential:         false,
			Layers:             true,
			OutputFormat:       true,
			Background:         true,
			Tools:              false,
			FastPromptMode:     false,
			SafetyIdentifier:   true,
		},
		"doubao-seedream-5-0-lite-260128": {
			Presets:            []string{"2K", "3K", "4K"},
			MinPixels:          3686400,
			MaxPixels:          16777216,
			MaxReferenceImages: 14,
			Sequential:         true,
			Layers:             false,
			OutputFormat:       true,
			Background:         false,
			Tools:              true,
			FastPromptMode:     false,
		},
		"doubao-seedream-5-0-260128": {
			Presets:            []string{"2K", "3K", "4K"},
			MinPixels:          3686400,
			MaxPixels:          16777216,
			MaxReferenceImages: 14,
			Sequential:         true,
			Layers:             false,
			OutputFormat:       true,
			Background:         false,
			Tools:              true,
			FastPromptMode:     false,
		},
		"doubao-seedream-4-5-251128": {
			Presets:            []string{"2K", "4K"},
			MinPixels:          3686400,
			MaxPixels:          16777216,
			MaxReferenceImages: 14,
			Sequential:         true,
			Layers:             false,
			OutputFormat:       false,
			Background:         false,
			Tools:              false,
			FastPromptMode:     false,
		},
		"doubao-seedream-4-0-250828": {
			Presets:            []string{"1K", "2K", "4K"},
			MinPixels:          921600,
			MaxPixels:          16777216,
			MaxReferenceImages: 14,
			Sequential:         true,
			Layers:             false,
			OutputFormat:       false,
			Background:         false,
			Tools:              false,
			FastPromptMode:     true,
		},
		"seedream-4-0-250828": {
			Presets:            []string{"1K", "2K", "4K"},
			MinPixels:          921600,
			MaxPixels:          16777216,
			MaxReferenceImages: 14,
			Sequential:         true,
			Layers:             false,
			OutputFormat:       false,
			Background:         false,
			Tools:              false,
			FastPromptMode:     true,
		},
	}

	// Permissive fallback for Ark endpoint IDs (ep-...) or future models.
	defaultSeedreamImageProfile = seedreamImageProfile{
		Presets:            seedreamImageResolutions,
		MinPixels:          921600,
		MaxPixels:          16777216,
		MaxReferenceImages: 14,
		Sequential:         true,
		Layers:             true,
		OutputFormat:       true,
		Background:         true,
		Tools:              true,
		FastPromptMode:     true,
		RGBA:               true,
		LayerImages:        100,
		OCR:                true,
		HighResTier:        true,
		SafetyIdentifier:   true,
	}

	// Aspect-ratio to WxH lookup used on the OpenAI-compatible image routes
	// (/v1/images/generations and /v1/images/edits) when clients pass aspect-ratio
	// sizes such as "16:9" with an optional `resolution` tier.
	seedreamOpenAIAspectSizes = map[string]map[string]string{
		"1:1":  {"1K": "1024x1024", "1.5K": "1536x1536", "2K": "2048x2048", "3K": "2880x2880"},
		"16:9": {"1K": "1280x720", "1.5K": "1920x1080", "2K": "2560x1440", "3K": "3840x2160"},
		"9:16": {"1K": "720x1280", "1.5K": "1080x1920", "2K": "1440x2560", "3K": "2160x3840"},
		"4:3":  {"1K": "1152x864", "1.5K": "1728x1296", "2K": "2304x1728", "3K": "3200x2400"},
		"3:4":  {"1K": "864x1152", "1.5K": "1296x1728", "2K": "1728x2304", "3K": "2400x3200"},
		"3:2":  {"1K": "1248x832", "1.5K": "1920x1280", "2K": "2496x1664", "3K": "3456x2304"},
		"2:3":  {"1K": "832x1248", "1.5K": "1280x1920", "2K": "1664x2496", "3K": "2304x3456"},
		"21:9": {"1K": "1512x648", "1.5K": "2268x972", "2K": "3024x1296", "3K": "4200x1800"},
		"2:1":  {"1K": "1440x720", "1.5K": "2048x1024", "2K": "2880x1440", "3K": "4000x2000"},
		"1:2":  {"1K": "720x1440", "1.5K": "1024x2048", "2K": "1440x2880", "3K": "2000x4000"},
	}

	seedreamImageDataURIRegex   = regexp.MustCompile(`^data:image/[a-z0-9.+-]+;base64,[A-Za-z0-9+/]+={0,2}$`)
	seedreamImageSizeRegex      = regexp.MustCompile(`^(\d+)\s*[xX×*]\s*(\d+)$`)
	seedreamAspectSepRegex      = regexp.MustCompile(`\s*[xX×/:]\s*`)
	seedreamMIMETypeRegex       = regexp.MustCompile(`^image/[a-z0-9.+-]+$`)
	seedreamMultipartImageField = regexp.MustCompile(`^image(\[\d*\])?$`)
)

func resolveSeedreamImageProfile(info *relaycommon.RelayInfo, requestModel string) seedreamImageProfile {
	candidates := make([]string, 0, 3)
	if info != nil {
		if info.ChannelMeta != nil {
			if m := strings.TrimSpace(info.UpstreamModelName); m != "" {
				candidates = append(candidates, m)
			}
		}
		if m := strings.TrimSpace(info.OriginModelName); m != "" {
			candidates = append(candidates, m)
		}
	}
	if m := strings.TrimSpace(requestModel); m != "" {
		candidates = append(candidates, m)
	}
	for _, candidate := range candidates {
		if profile, ok := seedreamImageProfiles[strings.ToLower(candidate)]; ok {
			return profile
		}
	}
	return defaultSeedreamImageProfile
}

func convertVolcengineImageRequest(c *gin.Context, info *relaycommon.RelayInfo, request dto.ImageRequest) (map[string]any, error) {
	model := strings.TrimSpace(request.Model)
	if model == "" && info != nil && info.ChannelMeta != nil {
		model = strings.TrimSpace(info.UpstreamModelName)
	}
	if model == "" {
		return nil, errors.New("model is required")
	}

	isMultipart := c != nil && c.Request != nil && c.Request.MultipartForm != nil
	raw := make(map[string]any)

	if isMultipart {
		if err := populateRawFromMultipart(c.Request.MultipartForm, raw); err != nil {
			return nil, err
		}
	} else {
		if err := populateRawFromImageRequest(request, raw); err != nil {
			return nil, err
		}
	}

	// Enforce OpenAI-compatible n / mask constraints before building Ark body.
	if err := validateOpenAIImageN(request.N, raw); err != nil {
		return nil, err
	}
	if maskVal, exists := raw["mask"]; exists && maskVal != nil {
		return nil, errors.New("mask is not supported")
	}
	if isMultipart && c.Request.MultipartForm.File != nil {
		for fieldName, files := range c.Request.MultipartForm.File {
			if len(files) == 0 {
				continue
			}
			if fieldName == "mask" {
				return nil, errors.New("mask is not supported")
			}
			if !seedreamMultipartImageField.MatchString(fieldName) {
				return nil, fmt.Errorf("%s is not supported", fieldName)
			}
		}
	}

	// Collect reference images from `image`, aliases (`image_urls`, `images`, `image_url`),
	// and uploaded multipart files.
	images, imageWasArray, err := collectSeedreamReferenceImages(c, request, raw, isMultipart)
	if err != nil {
		return nil, err
	}

	profile := resolveSeedreamImageProfile(info, model)

	// Build outbound Ark request body. Unknown vendor fields from Extra/multipart
	// pass through while OpenAI-only aliases and unsupported parameters are stripped.
	body := make(map[string]any, len(raw)+2)
	for key, val := range raw {
		switch key {
		case "model", "n", "mask", "resolution", "image", "image_urls", "images", "image_url",
			"quality", "style", "user", "moderation", "output_compression", "partial_images", "input_fidelity":
			continue
		default:
			body[key] = val
		}
	}
	body["model"] = model

	// Stream handling.
	if streamVal, exists := body["stream"]; exists {
		streamBool, ok := streamVal.(bool)
		if !ok {
			return nil, errors.New("stream must be a boolean")
		}
		if streamBool {
			body["stream"] = true
			if info != nil {
				info.IsStream = true
			}
		} else {
			delete(body, "stream")
		}
	}

	// Boolean flags.
	for _, key := range []string{"watermark", "optimize_prompt", "layer_decomposition"} {
		if val, exists := body[key]; exists {
			if _, ok := val.(bool); !ok {
				return nil, fmt.Errorf("%s must be a boolean", key)
			}
		}
	}

	layered, _ := body["layer_decomposition"].(bool)
	if layered && !profile.Layers {
		return nil, errors.New("layer_decomposition is not supported by this model")
	}

	// Prompt validation (optional when layer_decomposition is true).
	if promptVal, exists := body["prompt"]; exists {
		promptStr, ok := promptVal.(string)
		if !ok {
			return nil, errors.New("prompt must be a string")
		}
		if strings.TrimSpace(promptStr) == "" {
			if !layered {
				return nil, errors.New("prompt is required")
			}
			delete(body, "prompt")
		}
	} else if !layered {
		return nil, errors.New("prompt is required")
	}

	// Reference image validation.
	for _, img := range images {
		if !isValidSeedreamImageReference(img) {
			return nil, errors.New("image must be an HTTP URL or a data:image/<format>;base64 URL with a lowercase format")
		}
	}
	if layered && len(images) != 1 {
		return nil, errors.New("layer decomposition requires exactly one input image")
	}
	if len(images) > profile.MaxReferenceImages {
		return nil, fmt.Errorf("at most %d reference images are supported", profile.MaxReferenceImages)
	}
	if info != nil && info.RelayMode == constant.RelayModeImagesEdits && len(images) == 0 {
		return nil, errors.New("image is required")
	}
	if len(images) > 0 {
		if len(images) == 1 && !imageWasArray {
			body["image"] = images[0]
		} else {
			body["image"] = images
		}
	}

	// response_format validation.
	if rfVal, exists := body["response_format"]; exists {
		rf, ok := rfVal.(string)
		if !ok || (rf != "url" && rf != "b64_json") {
			return nil, errors.New("response_format must be url or b64_json")
		}
	}

	// seed / guidance_scale validation.
	if seedVal, exists := body["seed"]; exists {
		seedInt, ok := toStrictInt64(seedVal)
		if !ok {
			return nil, errors.New("seed must be an integer")
		}
		body["seed"] = seedInt
	}
	if gsVal, exists := body["guidance_scale"]; exists {
		gsFloat, ok := toFiniteFloat64(gsVal)
		if !ok {
			return nil, errors.New("guidance_scale must be a number")
		}
		body["guidance_scale"] = gsFloat
	}

	// output_format normalization (OpenAI-compatible jpg -> jpeg, webp -> png) & validation.
	outputFormat := ""
	if ofVal, exists := body["output_format"]; exists {
		ofStr, ok := ofVal.(string)
		if !ok {
			return nil, errors.New("output_format must be png or jpeg")
		}
		normalized := strings.ToLower(strings.TrimSpace(ofStr))
		switch normalized {
		case "jpg":
			normalized = "jpeg"
		case "webp":
			normalized = "png"
		}
		if normalized != "png" && normalized != "jpeg" {
			return nil, errors.New("output_format must be png or jpeg")
		}
		if !profile.OutputFormat {
			return nil, errors.New("output_format is not supported by this model")
		}
		outputFormat = normalized
		body["output_format"] = normalized
	}

	// background validation (including Seedream 5.5 native RGBA auto|transparent|opaque).
	if bgVal, exists := body["background"]; exists {
		if layered {
			return nil, errors.New("background is not supported with layer_decomposition")
		}
		bg, ok := bgVal.(string)
		if !ok || (bg != "opaque" && bg != "transparent" && !(profile.RGBA && bg == "auto")) {
			if profile.RGBA {
				return nil, errors.New("background must be auto, opaque or transparent")
			}
			return nil, errors.New("background must be opaque or transparent")
		}
		if profile.Background && !profile.RGBA && bg == "transparent" && len(images) != 1 {
			return nil, errors.New("background transparent requires exactly one input image")
		}
		if profile.Background && bg == "transparent" && outputFormat == "jpeg" {
			return nil, errors.New("background transparent cannot be combined with output_format jpeg")
		}
	}

	// safety_identifier validation (fall back to OpenAI `user` when supported).
	if _, hasSID := body["safety_identifier"]; !hasSID && profile.SafetyIdentifier {
		if userVal, hasUser := raw["user"]; hasUser {
			if userStr, ok := userVal.(string); ok {
				userStr = strings.TrimSpace(userStr)
				if userStr != "" && len(userStr) <= 64 {
					body["safety_identifier"] = userStr
				}
			}
		}
	}
	if sidVal, exists := body["safety_identifier"]; exists {
		sid, ok := sidVal.(string)
		if !ok || len(sid) > 64 {
			return nil, errors.New("safety_identifier must be a string of at most 64 characters")
		}
		if !profile.SafetyIdentifier {
			return nil, errors.New("safety_identifier is not supported by this model")
		}
	}

	// tools validation.
	if toolsVal, exists := body["tools"]; exists {
		toolsSlice, ok := toolsVal.([]any)
		if !ok {
			return nil, errors.New("tools must be an array of objects with a string type")
		}
		for _, item := range toolsSlice {
			toolObj, ok := item.(map[string]any)
			if !ok {
				return nil, errors.New("tools must be an array of objects with a string type")
			}
			toolType, ok := toolObj["type"].(string)
			if !ok || strings.TrimSpace(toolType) == "" {
				return nil, errors.New("tools must be an array of objects with a string type")
			}
		}
		if !profile.Tools {
			return nil, errors.New("tools are not supported by this model")
		}
	}

	// optimize_prompt_options validation (JSON null passes through to Ark as unset).
	if optVal, exists := body["optimize_prompt_options"]; exists && optVal != nil {
		optObj, ok := optVal.(map[string]any)
		if !ok {
			return nil, errors.New("optimize_prompt_options must be an object")
		}
		if modeVal, hasMode := optObj["mode"]; hasMode {
			mode, ok := modeVal.(string)
			if !ok || (mode != "standard" && mode != "fast") {
				return nil, errors.New("optimize_prompt_options.mode must be standard or fast")
			}
			if mode == "fast" && !profile.FastPromptMode {
				return nil, errors.New("optimize_prompt_options.mode fast is not supported by this model")
			}
		}
	}

	// sequential_image_generation & options validation.
	if seqVal, exists := body["sequential_image_generation"]; exists {
		seq, ok := seqVal.(string)
		if !ok || (seq != "auto" && seq != "disabled") {
			return nil, errors.New("sequential_image_generation must be auto or disabled")
		}
	}
	if seqOptVal, exists := body["sequential_image_generation_options"]; exists && seqOptVal != nil {
		seqOptObj, ok := seqOptVal.(map[string]any)
		if !ok {
			return nil, errors.New("sequential_image_generation_options must be an object")
		}
		if maxImgVal, hasMax := seqOptObj["max_images"]; hasMax {
			maxImg, ok := toStrictInt64(maxImgVal)
			if !ok || maxImg < 1 || maxImg > 15 {
				return nil, errors.New("max_images must be an integer between 1 and 15")
			}
			seqOptObj["max_images"] = maxImg
		}
	}

	// layer_decomposition_options (max_images + rich-text OCR text_recognition).
	if layerOptVal, exists := body["layer_decomposition_options"]; exists && layerOptVal != nil {
		layerOptObj, ok := layerOptVal.(map[string]any)
		if !ok {
			return nil, errors.New("layer_decomposition_options must be an object")
		}
		if !layered && len(layerOptObj) > 0 {
			return nil, errors.New("layer_decomposition_options requires layer_decomposition: true")
		}
		if maxImgVal, hasMax := layerOptObj["max_images"]; hasMax {
			if profile.LayerImages <= 0 {
				return nil, errors.New("layer_decomposition_options.max_images is not supported by this model")
			}
			maxImg, ok := toStrictInt64(maxImgVal)
			if !ok || maxImg < 2 || maxImg > int64(profile.LayerImages) {
				return nil, fmt.Errorf("layer_decomposition_options.max_images must be an integer between 2 and %d", profile.LayerImages)
			}
			layerOptObj["max_images"] = maxImg
		}
		if ocrVal, hasOCR := layerOptObj["text_recognition"]; hasOCR {
			ocrBool, ok := ocrVal.(bool)
			if !ok {
				return nil, errors.New("layer_decomposition_options.text_recognition must be a boolean")
			}
			if ocrBool && !profile.OCR {
				return nil, errors.New("layer_decomposition_options.text_recognition is not supported by this model")
			}
		}
	}

	// OpenAI-compatible aspect-ratio size + resolution mapping & final size validation.
	if err := resolveAndValidateSeedreamSize(body, raw, profile, layered); err != nil {
		return nil, err
	}

	return body, nil
}

func populateRawFromImageRequest(request dto.ImageRequest, raw map[string]any) error {
	for key, val := range request.Extra {
		if len(bytes.TrimSpace(val)) == 0 {
			continue
		}
		decoded, err := decodeJSONValue(val)
		if err != nil {
			return fmt.Errorf("invalid %s: %w", key, err)
		}
		if decoded == nil && key != "optimize_prompt_options" && key != "sequential_image_generation_options" && key != "layer_decomposition_options" {
			continue
		}
		raw[key] = decoded
	}

	if request.Prompt != "" {
		raw["prompt"] = request.Prompt
	}
	if strings.TrimSpace(request.Size) != "" {
		raw["size"] = request.Size
	}
	if strings.TrimSpace(request.ResponseFormat) != "" {
		raw["response_format"] = request.ResponseFormat
	}
	if request.Stream != nil {
		raw["stream"] = *request.Stream
	}
	if request.Watermark != nil {
		raw["watermark"] = *request.Watermark
	}

	rawJSONFields := []struct {
		key string
		val json.RawMessage
	}{
		{"background", request.Background},
		{"output_format", request.OutputFormat},
		{"image", request.Image},
		{"images", request.Images},
		{"mask", request.Mask},
		{"user", request.User},
	}
	for _, field := range rawJSONFields {
		if len(bytes.TrimSpace(field.val)) == 0 {
			continue
		}
		decoded, err := decodeJSONValue(field.val)
		if err != nil {
			return fmt.Errorf("invalid %s: %w", field.key, err)
		}
		if decoded != nil {
			raw[field.key] = decoded
		}
	}
	return nil
}

func populateRawFromMultipart(form *multipart.Form, raw map[string]any) error {
	if form == nil || form.Value == nil {
		return nil
	}

	jsonObjectOrArrayFields := map[string]struct{}{
		"optimize_prompt_options":             {},
		"sequential_image_generation_options": {},
		"layer_decomposition_options":         {},
		"tools":                               {},
	}
	boolFields := map[string]struct{}{
		"stream":              {},
		"watermark":           {},
		"optimize_prompt":     {},
		"layer_decomposition": {},
	}
	intFields := map[string]struct{}{
		"n":    {},
		"seed": {},
	}
	floatFields := map[string]struct{}{
		"guidance_scale": {},
	}
	imageTextFields := map[string]struct{}{
		"image":      {},
		"image[]":    {},
		"image_urls": {},
		"images":     {},
		"image_url":  {},
	}

	for name, values := range form.Value {
		if len(values) == 0 {
			continue
		}
		if _, isImg := imageTextFields[name]; isImg {
			key := name
			if key == "image[]" {
				key = "image"
			}
			parsedList, err := parseMultipartImageValues(values)
			if err != nil {
				return fmt.Errorf("invalid %s: %w", name, err)
			}
			if len(parsedList) == 0 {
				continue
			}
			if existing, ok := raw[key].([]any); ok {
				raw[key] = append(existing, parsedList...)
			} else if len(parsedList) == 1 && key == "image" && name == "image" && len(values) == 1 && !strings.HasPrefix(strings.TrimSpace(values[0]), "[") {
				raw[key] = parsedList[0]
			} else {
				raw[key] = parsedList
			}
			continue
		}

		if len(values) > 1 {
			return fmt.Errorf("%s must be provided once", name)
		}
		val := values[0]
		trimmedVal := strings.TrimSpace(val)

		if _, ok := boolFields[name]; ok {
			if trimmedVal == "" {
				continue
			}
			if trimmedVal != "true" && trimmedVal != "false" {
				return fmt.Errorf("%s must be true or false", name)
			}
			raw[name] = trimmedVal == "true"
			continue
		}
		if _, ok := intFields[name]; ok {
			if trimmedVal == "" {
				continue
			}
			parsed, err := strconv.ParseInt(trimmedVal, 10, 64)
			if err != nil {
				return fmt.Errorf("%s must be an integer", name)
			}
			raw[name] = parsed
			continue
		}
		if _, ok := floatFields[name]; ok {
			if trimmedVal == "" {
				continue
			}
			parsed, err := strconv.ParseFloat(trimmedVal, 64)
			if err != nil || math.IsNaN(parsed) || math.IsInf(parsed, 0) {
				return fmt.Errorf("%s must be a number", name)
			}
			raw[name] = parsed
			continue
		}
		if _, ok := jsonObjectOrArrayFields[name]; ok {
			if trimmedVal == "" {
				continue
			}
			decoded, err := decodeJSONValue([]byte(val))
			if err != nil {
				return fmt.Errorf("%s must be a JSON string", name)
			}
			raw[name] = decoded
			continue
		}

		if name == "prompt" {
			raw[name] = val
		} else if trimmedVal != "" {
			raw[name] = trimmedVal
		}
	}

	return nil
}

func parseMultipartImageValues(values []string) ([]any, error) {
	result := make([]any, 0, len(values))
	for _, v := range values {
		trimmed := strings.TrimSpace(v)
		if trimmed == "" {
			continue
		}
		if strings.HasPrefix(trimmed, "[") {
			var arr []any
			if err := common.Unmarshal([]byte(trimmed), &arr); err != nil {
				return nil, err
			}
			result = append(result, arr...)
			continue
		}
		result = append(result, trimmed)
	}
	return result, nil
}

func validateOpenAIImageN(requestN *uint, raw map[string]any) error {
	if rawN, exists := raw["n"]; exists && rawN != nil {
		nVal, ok := toStrictInt64(rawN)
		if !ok || nVal != 1 {
			return errors.New("n must be 1; use sequential_image_generation for multiple images")
		}
	}
	if requestN != nil && *requestN != 1 {
		return errors.New("n must be 1; use sequential_image_generation for multiple images")
	}
	return nil
}

func collectSeedreamReferenceImages(c *gin.Context, request dto.ImageRequest, raw map[string]any, isMultipart bool) ([]string, bool, error) {
	images := make([]string, 0)
	wasArray := false

	appendImages := func(val any, markArray bool) error {
		if val == nil {
			return nil
		}
		switch v := val.(type) {
		case string:
			images = append(images, strings.TrimSpace(v))
			if markArray {
				wasArray = true
			}
		case []any:
			wasArray = true
			for _, item := range v {
				str, ok := item.(string)
				if !ok {
					return errors.New("image must be an HTTP URL or a data:image/<format>;base64 URL with a lowercase format")
				}
				images = append(images, strings.TrimSpace(str))
			}
		case []string:
			wasArray = true
			for _, str := range v {
				images = append(images, strings.TrimSpace(str))
			}
		default:
			return errors.New("image must be an HTTP URL or a data:image/<format>;base64 URL with a lowercase format")
		}
		return nil
	}

	if imgVal, exists := raw["image"]; exists {
		if err := appendImages(imgVal, false); err != nil {
			return nil, false, err
		}
	}
	for _, alias := range []string{"image_urls", "images", "image_url"} {
		if aliasVal, exists := raw[alias]; exists && aliasVal != nil {
			if err := appendImages(aliasVal, true); err != nil {
				return nil, false, err
			}
		}
	}

	uploads, err := extractSeedreamUploadedImages(c, request.Files, isMultipart)
	if err != nil {
		return nil, false, err
	}
	if len(uploads) > 0 {
		wasArray = true
		images = append(images, uploads...)
	}

	return images, wasArray, nil
}

func extractSeedreamUploadedImages(c *gin.Context, files []*types.FileMeta, isMultipart bool) ([]string, error) {
	if len(files) > 0 {
		uploads := make([]string, 0, len(files))
		for _, file := range files {
			if file == nil || file.Source == nil {
				continue
			}
			rawData := strings.TrimSpace(file.Source.GetRawData())
			if rawData == "" {
				continue
			}
			if file.Source.IsURL() {
				uploads = append(uploads, rawData)
				continue
			}
			if decodedBytes := estimatedBase64DecodedBytes(rawData); decodedBytes > seedreamMaxInputImageBytes {
				return nil, fmt.Errorf("input image exceeds maximum size of %d bytes", seedreamMaxInputImageBytes)
			}
			mimeType := "image/png"
			if b64Source, ok := file.Source.(*types.Base64Source); ok {
				mimeType = normalizeSeedreamImageMIMEType(b64Source.MimeType, "")
			}
			uploads = append(uploads, "data:"+mimeType+";base64,"+rawData)
		}
		return uploads, nil
	}

	if !isMultipart || c == nil || c.Request == nil || c.Request.MultipartForm == nil || c.Request.MultipartForm.File == nil {
		return nil, nil
	}

	fileHeaders := make([]*multipart.FileHeader, 0)
	fileHeaders = append(fileHeaders, c.Request.MultipartForm.File["image"]...)
	fileHeaders = append(fileHeaders, c.Request.MultipartForm.File["image[]"]...)
	for fieldName, headers := range c.Request.MultipartForm.File {
		if fieldName == "image" || fieldName == "image[]" {
			continue
		}
		if seedreamMultipartImageField.MatchString(fieldName) {
			fileHeaders = append(fileHeaders, headers...)
		}
	}
	if len(fileHeaders) == 0 {
		return nil, nil
	}

	uploads := make([]string, 0, len(fileHeaders))
	for i, header := range fileHeaders {
		f, err := header.Open()
		if err != nil {
			return nil, fmt.Errorf("failed to open image file %d: %w", i, err)
		}
		limited := io.LimitReader(f, seedreamMaxInputImageBytes+1)
		data, readErr := io.ReadAll(limited)
		closeErr := f.Close()
		if readErr != nil {
			return nil, fmt.Errorf("failed to read image file %d: %w", i, readErr)
		}
		if closeErr != nil {
			return nil, fmt.Errorf("failed to close image file %d: %w", i, closeErr)
		}
		if len(data) == 0 {
			continue
		}
		if len(data) > seedreamMaxInputImageBytes {
			return nil, fmt.Errorf("input image exceeds maximum size of %d bytes", seedreamMaxInputImageBytes)
		}
		rawMIME := ""
		if ct := header.Header.Values("Content-Type"); len(ct) > 0 {
			rawMIME = ct[0]
		}
		mimeType := normalizeSeedreamImageMIMEType(rawMIME, header.Filename)
		uploads = append(uploads, "data:"+mimeType+";base64,"+base64.StdEncoding.EncodeToString(data))
	}
	return uploads, nil
}

func normalizeSeedreamImageMIMEType(rawMIME string, filename string) string {
	mimeType := strings.ToLower(strings.TrimSpace(rawMIME))
	if semi := strings.Index(mimeType, ";"); semi >= 0 {
		mimeType = strings.TrimSpace(mimeType[:semi])
	}
	if mimeType == "image/jpg" {
		mimeType = "image/jpeg"
	}
	if seedreamMIMETypeRegex.MatchString(mimeType) {
		return mimeType
	}
	if filename != "" {
		return detectImageMimeType(filename)
	}
	return "image/png"
}

func estimatedBase64DecodedBytes(b64 string) int {
	n := len(b64)
	if n == 0 {
		return 0
	}
	padding := 0
	if strings.HasSuffix(b64, "==") {
		padding = 2
	} else if strings.HasSuffix(b64, "=") {
		padding = 1
	}
	return (n/4)*3 - padding
}

func isValidSeedreamImageReference(value string) bool {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" {
		return false
	}
	lower := strings.ToLower(trimmed)
	if strings.HasPrefix(lower, "http://") || strings.HasPrefix(lower, "https://") {
		return true
	}
	return seedreamImageDataURIRegex.MatchString(trimmed)
}

func resolveAndValidateSeedreamSize(body map[string]any, raw map[string]any, profile seedreamImageProfile, layered bool) error {
	var rawRes string
	hasRes := false
	if resVal, exists := raw["resolution"]; exists && resVal != nil {
		resStr, ok := resVal.(string)
		if !ok {
			return errors.New("resolution must be one of 1K, 1.5K, 2K, 3K")
		}
		rawRes = strings.ToUpper(strings.TrimSpace(resStr))
		hasRes = rawRes != ""
	}

	if !layered {
		if sizeVal, hasSize := body["size"]; hasSize {
			if sizeStr, ok := sizeVal.(string); ok {
				trimmedSize := strings.TrimSpace(sizeStr)
				aspectKey := seedreamAspectSepRegex.ReplaceAllString(trimmedSize, ":")
				if tierMap, isAspect := seedreamOpenAIAspectSizes[aspectKey]; isAspect {
					tier := "2K"
					if hasRes {
						tier = rawRes
					}
					mapped, ok := tierMap[tier]
					if !ok {
						return errors.New("resolution must be one of 1K, 1.5K, 2K, 3K")
					}
					body["size"] = mapped
				} else if strings.ToUpper(trimmedSize) == "3K" && !slices.Contains(profile.Presets, "3K") && profile.HighResTier {
					body["size"] = seedreamOpenAIAspectSizes["1:1"]["3K"]
				}
			}
		} else if hasRes {
			if rawRes == "3K" && !slices.Contains(profile.Presets, "3K") && profile.HighResTier {
				body["size"] = seedreamOpenAIAspectSizes["1:1"]["3K"]
			} else if slices.Contains([]string{"1K", "1.5K", "2K", "3K"}, rawRes) {
				body["size"] = rawRes
			} else {
				return errors.New("resolution must be one of 1K, 1.5K, 2K, 3K")
			}
		}
	}

	sizeVal, hasSize := body["size"]
	if !hasSize {
		return nil
	}
	sizeStr, ok := sizeVal.(string)
	if !ok {
		return errors.New("size must be a string")
	}
	normalized, err := validateSeedreamSize(sizeStr, profile, layered)
	if err != nil {
		return err
	}
	body["size"] = normalized
	return nil
}

func validateSeedreamSize(size string, profile seedreamImageProfile, layered bool) (string, error) {
	trimmedSize := strings.TrimSpace(size)
	preset := strings.ToUpper(trimmedSize)
	if preset == "AUTO" {
		if !layered {
			return "", errors.New("size auto is only supported with layer decomposition")
		}
		return "auto", nil
	}
	if slices.Contains(seedreamImageResolutions, preset) {
		allowed := profile.Presets
		if layered {
			allowed = seedreamLayerSizePresets
		}
		if !slices.Contains(allowed, preset) {
			suffix := " or width x height pixels"
			if layered {
				suffix = ", auto"
			}
			return "", fmt.Errorf("size must be one of %s%s", strings.Join(allowed, ", "), suffix)
		}
		return preset, nil
	}
	if layered {
		return "", fmt.Errorf("layer decomposition sizes must be one of %s, auto", strings.Join(seedreamLayerSizePresets, ", "))
	}

	match := seedreamImageSizeRegex.FindStringSubmatch(trimmedSize)
	if len(match) != 3 {
		return "", errors.New("size must be a resolution preset or width x height pixels")
	}
	width, errW := strconv.ParseInt(match[1], 10, 64)
	height, errH := strconv.ParseInt(match[2], 10, 64)
	if errW != nil || errH != nil || width <= 0 || height <= 0 {
		return "", errors.New("size must be a resolution preset or width x height pixels")
	}
	// Guard against overflow before computing pixels.
	if width > math.MaxInt64/height {
		return "", errors.New("size is outside the model's pixel and aspect-ratio limits")
	}
	pixels := width * height
	ratio := float64(width) / float64(height)
	if pixels < profile.MinPixels || pixels > profile.MaxPixels || ratio < 1.0/16.0 || ratio > 16.0 {
		return "", errors.New("size is outside the model's pixel and aspect-ratio limits")
	}
	return fmt.Sprintf("%dx%d", width, height), nil
}

func decodeJSONValue(raw []byte) (any, error) {
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	var val any
	if err := dec.Decode(&val); err != nil {
		return nil, err
	}
	return val, nil
}

func toStrictInt64(val any) (int64, bool) {
	switch v := val.(type) {
	case int:
		return int64(v), true
	case int64:
		return v, true
	case uint:
		return int64(v), true
	case json.Number:
		if i, err := v.Int64(); err == nil {
			return i, true
		}
		f, err := v.Float64()
		if err != nil || math.IsNaN(f) || math.IsInf(f, 0) || math.Trunc(f) != f {
			return 0, false
		}
		return int64(f), true
	case float64:
		if math.IsNaN(v) || math.IsInf(v, 0) || math.Trunc(v) != v {
			return 0, false
		}
		return int64(v), true
	default:
		return 0, false
	}
}

func toFiniteFloat64(val any) (float64, bool) {
	switch v := val.(type) {
	case int:
		return float64(v), true
	case int64:
		return float64(v), true
	case json.Number:
		f, err := v.Float64()
		if err != nil || math.IsNaN(f) || math.IsInf(f, 0) {
			return 0, false
		}
		return f, true
	case float64:
		if math.IsNaN(v) || math.IsInf(v, 0) {
			return 0, false
		}
		return v, true
	default:
		return 0, false
	}
}

func detectImageMimeType(filename string) string {
	ext := strings.ToLower(filepath.Ext(filename))
	switch ext {
	case ".jpg", ".jpeg":
		return "image/jpeg"
	case ".png":
		return "image/png"
	case ".webp":
		return "image/webp"
	case ".gif":
		return "image/gif"
	default:
		if strings.HasPrefix(ext, ".jp") {
			return "image/jpeg"
		}
		return "image/png"
	}
}
