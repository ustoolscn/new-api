package controller

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
)

const (
	defaultOpenRouterCatalogURL = "https://openrouter.ai/api/v1/models?output_modalities=all"
	openRouterCatalogTTL        = 15 * time.Minute
)

// OpenRouterCatalogModel is a normalized metadata snapshot derived from
// OpenRouter's public catalog for auto-filling model metadata forms.
type OpenRouterCatalogModel struct {
	ID                   string   `json:"id"`
	Slug                 string   `json:"slug"`
	CanonicalSlug        string   `json:"canonical_slug,omitempty"`
	Name                 string   `json:"name"`
	Provider             string   `json:"provider"`
	Icon                 string   `json:"icon"`
	Description          string   `json:"description"`
	ContextLength        int      `json:"context_length"`
	MaxCompletionTokens  int      `json:"max_completion_tokens"`
	ModelType            string   `json:"model_type"`
	InputModalities      []string `json:"input_modalities"`
	OutputModalities     []string `json:"output_modalities"`
	SupportedParameters  []string `json:"supported_parameters,omitempty"`
	Tags                 []string `json:"tags"`
	Endpoints            string   `json:"endpoints"`
	PromptPerMillion     *float64 `json:"prompt_per_million"`
	CompletionPerMillion *float64 `json:"completion_per_million"`
	CacheReadPerMillion  *float64 `json:"cache_read_per_million"`
	CacheWritePerMillion *float64 `json:"cache_write_per_million"`
}

type openRouterRawResponse struct {
	Data []openRouterRawModel `json:"data"`
}

type openRouterRawModel struct {
	ID                  string   `json:"id"`
	CanonicalSlug       string   `json:"canonical_slug"`
	Name                string   `json:"name"`
	Description         string   `json:"description"`
	ContextLength       int      `json:"context_length"`
	SupportedParameters []string `json:"supported_parameters"`
	Architecture        struct {
		InputModalities  []string `json:"input_modalities"`
		OutputModalities []string `json:"output_modalities"`
	} `json:"architecture"`
	TopProvider struct {
		ContextLength       int `json:"context_length"`
		MaxCompletionTokens int `json:"max_completion_tokens"`
	} `json:"top_provider"`
	Pricing struct {
		Prompt          any `json:"prompt"`
		Completion      any `json:"completion"`
		InputCacheRead  any `json:"input_cache_read"`
		InputCacheWrite any `json:"input_cache_write"`
	} `json:"pricing"`
}

var (
	openRouterCatalogMu        sync.RWMutex
	openRouterCatalogFetchLock sync.Mutex
	openRouterCatalogCache     []OpenRouterCatalogModel
	openRouterCatalogFetchedAt int64
)

var openRouterProviderMap = map[string]struct {
	Name string
	Icon string
}{
	"openai":            {Name: "OpenAI", Icon: "OpenAI"},
	"anthropic":         {Name: "Anthropic", Icon: "Anthropic"},
	"google":            {Name: "Google", Icon: "Google"},
	"deepseek":          {Name: "DeepSeek", Icon: "DeepSeek"},
	"qwen":              {Name: "Qwen", Icon: "Qwen"},
	"alibaba":           {Name: "Qwen", Icon: "Qwen"},
	"z-ai":              {Name: "Zhipu", Icon: "Zhipu"},
	"zhipu":             {Name: "Zhipu", Icon: "Zhipu"},
	"moonshotai":        {Name: "Moonshot", Icon: "Moonshot"},
	"moonshot":          {Name: "Moonshot", Icon: "Moonshot"},
	"x-ai":              {Name: "xAI", Icon: "XAI"},
	"xai":               {Name: "xAI", Icon: "XAI"},
	"spacexai":          {Name: "xAI", Icon: "XAI"},
	"meta":              {Name: "Meta", Icon: "Meta"},
	"meta-llama":        {Name: "Meta", Icon: "Meta"},
	"mistralai":         {Name: "Mistral", Icon: "Mistral"},
	"mistral":           {Name: "Mistral", Icon: "Mistral"},
	"minimax":           {Name: "MiniMax", Icon: "Minimax"},
	"nvidia":            {Name: "NVIDIA", Icon: "Nvidia"},
	"cohere":            {Name: "Cohere", Icon: "Cohere"},
	"perplexity":        {Name: "Perplexity", Icon: "Perplexity"},
	"bytedance":         {Name: "ByteDance", Icon: "ByteDance"},
	"bytedance-seed":    {Name: "ByteDance", Icon: "ByteDance"},
	"stepfun":           {Name: "StepFun", Icon: "Stepfun"},
	"black-forest-labs": {Name: "Black Forest Labs", Icon: "Flux"},
	"tencent":           {Name: "Tencent", Icon: "Tencent"},
	"microsoft":         {Name: "Microsoft", Icon: "Microsoft"},
	"amazon":            {Name: "Amazon", Icon: "Aws"},
	"baidu":             {Name: "Baidu", Icon: "Baidu"},
	"xiaomi":            {Name: "Xiaomi", Icon: "Xiaomi"},
}

var openRouterKnownBrandPrefixes = map[string]struct{}{
	"openai": {}, "anthropic": {}, "google": {}, "deepseek": {},
	"qwen": {}, "alibaba": {}, "zai": {}, "zhipu": {},
	"moonshotai": {}, "moonshot": {}, "xai": {}, "spacexai": {}, "spacex": {},
	"meta": {}, "metallama": {}, "mistral": {}, "mistralai": {},
	"minimax": {}, "nvidia": {}, "cohere": {}, "bytedance": {}, "bytedanceseed": {},
	"blackforestlabs": {}, "bfl": {}, "recraft": {}, "sourceful": {},
	"microsoft": {}, "microsoftai": {}, "tencent": {}, "amazon": {},
	"perplexity": {}, "stepfun": {}, "upstage": {}, "elevenlabs": {},
	"together": {}, "fireworks": {}, "ibm": {}, "xiaomi": {},
	"openrouter": {}, "nous": {}, "liquidai": {}, "inception": {},
	"baidu": {}, "meituan": {}, "allenai": {}, "inflection": {},
}

func normalizeAlphaNum(s string) string {
	var b strings.Builder
	for _, r := range s {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			b.WriteRune(unicode.ToLower(r))
		}
	}
	return b.String()
}

// cleanOpenRouterModelName strips the leading vendor prefix (e.g. "Anthropic: Claude Sonnet 4.6")
// while preserving the model's own version and qualifiers.
func cleanOpenRouterModelName(rawName, id, provider string) string {
	trimmed := strings.TrimSpace(rawName)
	slug := id
	if idx := strings.LastIndex(id, "/"); idx >= 0 && idx+1 < len(id) {
		slug = id[idx+1:]
	}
	if trimmed == "" || trimmed == id {
		return slug
	}

	sepIdx := strings.IndexAny(trimmed, ":：")
	if sepIdx > 0 {
		prefix := strings.TrimSpace(trimmed[:sepIdx])
		rest := strings.TrimSpace(trimmed[sepIdx+1:])
		// Handle full-width colon UTF-8 byte length (3 bytes for '：')
		if strings.HasPrefix(trimmed[sepIdx:], "：") {
			rest = strings.TrimSpace(trimmed[sepIdx+len("："):])
		}
		if rest != "" {
			prefixKey := normalizeAlphaNum(prefix)
			author := ""
			if slash := strings.Index(id, "/"); slash > 0 {
				author = id[:slash]
			}
			_, knownBrand := openRouterKnownBrandPrefixes[prefixKey]
			if knownBrand ||
				(provider != "" && prefixKey == normalizeAlphaNum(provider)) ||
				(author != "" && prefixKey == normalizeAlphaNum(author)) {
				return rest
			}
		}
	}
	return trimmed
}

func resolveOpenRouterProvider(id string) (provider, icon string) {
	author := ""
	if idx := strings.Index(id, "/"); idx > 0 {
		author = strings.ToLower(strings.TrimSpace(id[:idx]))
	}
	if info, ok := openRouterProviderMap[author]; ok {
		return info.Name, info.Icon
	}
	if author == "" {
		return "", ""
	}
	title := strings.ToUpper(author[:1]) + author[1:]
	return title, title
}

func parsePerMillionUSD(v any) *float64 {
	var raw float64
	switch val := v.(type) {
	case string:
		s := strings.TrimSpace(val)
		if s == "" {
			return nil
		}
		f, err := strconv.ParseFloat(s, 64)
		if err != nil {
			return nil
		}
		raw = f
	case float64:
		raw = val
	case int:
		raw = float64(val)
	case json.Number:
		f, err := val.Float64()
		if err != nil {
			return nil
		}
		raw = f
	default:
		return nil
	}
	perMillion := raw * 1e6
	if math.IsNaN(perMillion) || math.IsInf(perMillion, 0) || perMillion < 0 || perMillion > 1e9 {
		return nil
	}
	rounded := math.Round(perMillion*10000) / 10000
	return &rounded
}

func formatContextTag(ctxLen int) string {
	if ctxLen <= 0 {
		return ""
	}
	if ctxLen >= 1_000_000 {
		m := float64(ctxLen) / 1_000_000.0
		if math.Abs(m-math.Round(m)) < 0.05 {
			return fmt.Sprintf("%dM", int(math.Round(m)))
		}
		return fmt.Sprintf("%.1fM", m)
	}
	if ctxLen >= 1000 {
		k := int(math.Round(float64(ctxLen) / 1000.0))
		return fmt.Sprintf("%dK", k)
	}
	return ""
}

func containsStringFold(list []string, target string) bool {
	for _, item := range list {
		if strings.EqualFold(strings.TrimSpace(item), target) {
			return true
		}
	}
	return false
}

var openRouterTagChineseMap = map[string]string{
	"vision":            "视觉",
	"audio":             "音频",
	"video":             "视频",
	"image":             "生图",
	"image generation":  "生图",
	"video generation":  "生视频",
	"reasoning":         "推理",
	"thinking":          "深度思考",
	"tools":             "工具调用",
	"tool use":          "工具调用",
	"function calling":  "函数调用",
	"coding":            "编程",
	"code":              "编程",
	"fast":              "高速",
	"multimodal":        "多模态",
	"embedding":         "向量嵌入",
	"embeddings":        "向量嵌入",
	"rerank":            "重排序",
	"web search":        "联网搜索",
	"search":            "联网搜索",
	"structured output": "结构化输出",
	"json":              "结构化输出",
	"long context":      "长上下文",
	"agent":             "智能体",
	"agents":            "智能体",
	"chat":              "对话",
	"text":              "文本",
	"speech":            "语音",
	"tts":               "语音合成",
	"stt":               "语音识别",
	"ocr":               "文字识别",
}

func translateTagToChinese(tag string) (string, bool) {
	trimmed := strings.TrimSpace(tag)
	if trimmed == "" {
		return "", true
	}
	if mapped, ok := openRouterTagChineseMap[strings.ToLower(trimmed)]; ok {
		return mapped, true
	}
	// Context size tags like "128K", "1M", "200K" or already-Chinese tags don't need translation.
	if isCompactSpecOrChineseTag(trimmed) {
		return trimmed, true
	}
	return trimmed, false
}

func isCompactSpecOrChineseTag(s string) bool {
	hasHan := false
	hasASCIIAlpha := false
	for _, r := range s {
		if unicode.Is(unicode.Han, r) {
			hasHan = true
		} else if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') {
			hasASCIIAlpha = true
		}
	}
	if hasHan {
		return true
	}
	if !hasASCIIAlpha {
		return true
	}
	// Match pure context sizes like 128K, 1M, 2.5M
	upper := strings.ToUpper(s)
	if strings.HasSuffix(upper, "K") || strings.HasSuffix(upper, "M") || strings.HasSuffix(upper, "B") {
		numPart := upper[:len(upper)-1]
		if _, err := strconv.ParseFloat(numPart, 64); err == nil {
			return true
		}
	}
	return false
}

func buildOpenRouterTags(m openRouterRawModel, ctxLen int) []string {
	tags := make([]string, 0, 6)
	seen := make(map[string]struct{})
	add := func(tag string) {
		tag = strings.TrimSpace(tag)
		if tag == "" {
			return
		}
		k := strings.ToLower(tag)
		if _, ok := seen[k]; ok {
			return
		}
		seen[k] = struct{}{}
		tags = append(tags, tag)
	}

	if ctxTag := formatContextTag(ctxLen); ctxTag != "" {
		add(ctxTag)
	}
	if containsStringFold(m.Architecture.InputModalities, "image") {
		add("视觉")
	}
	if containsStringFold(m.Architecture.InputModalities, "audio") ||
		containsStringFold(m.Architecture.OutputModalities, "audio") {
		add("音频")
	}
	if containsStringFold(m.Architecture.InputModalities, "video") ||
		containsStringFold(m.Architecture.OutputModalities, "video") {
		add("视频")
	}
	if containsStringFold(m.Architecture.OutputModalities, "image") {
		add("生图")
	}
	if containsStringFold(m.SupportedParameters, "reasoning") ||
		containsStringFold(m.SupportedParameters, "include_reasoning") {
		add("推理")
	}
	if containsStringFold(m.SupportedParameters, "tools") {
		add("工具调用")
	}
	return tags
}

func buildOpenRouterEndpoints(provider string, outModalities []string) string {
	ep := map[string]map[string]string{
		"openai": {"path": "/v1/chat/completions", "method": "POST"},
	}
	switch strings.ToLower(provider) {
	case "anthropic":
		ep["anthropic"] = map[string]string{"path": "/v1/messages", "method": "POST"}
	case "google":
		ep["gemini"] = map[string]string{"path": "/v1beta/models/{model}:generateContent", "method": "POST"}
	case "openai":
		ep["openai-response"] = map[string]string{"path": "/v1/responses", "method": "POST"}
	}
	if containsStringFold(outModalities, "image") {
		ep["image-generation"] = map[string]string{"path": "/v1/images/generations", "method": "POST"}
	}
	if containsStringFold(outModalities, "video") {
		ep["openai-video"] = map[string]string{"path": "/v1/video/generations", "method": "POST"}
	}
	raw, err := json.MarshalIndent(ep, "", "  ")
	if err != nil {
		return ""
	}
	return string(raw)
}

func parseOpenRouterCatalog(payload []byte) ([]OpenRouterCatalogModel, error) {
	var raw openRouterRawResponse
	if err := json.Unmarshal(payload, &raw); err != nil {
		return nil, fmt.Errorf("failed to decode OpenRouter catalog: %w", err)
	}
	if len(raw.Data) == 0 {
		return nil, errors.New("OpenRouter returned an empty model catalog")
	}

	items := make([]OpenRouterCatalogModel, 0, len(raw.Data))
	seen := make(map[string]struct{}, len(raw.Data))
	for _, m := range raw.Data {
		id := strings.TrimSpace(m.ID)
		if id == "" || len(id) > 200 {
			continue
		}
		if _, dup := seen[id]; dup {
			continue
		}
		seen[id] = struct{}{}

		slug := id
		if idx := strings.LastIndex(id, "/"); idx >= 0 && idx+1 < len(id) {
			slug = id[idx+1:]
		}
		provider, icon := resolveOpenRouterProvider(id)
		name := cleanOpenRouterModelName(m.Name, id, provider)
		ctxLen := m.ContextLength
		if ctxLen <= 0 {
			ctxLen = m.TopProvider.ContextLength
		}

		inModes := model.NormalizeModelModalitiesList(m.Architecture.InputModalities)
		if inModes == nil {
			inModes = []string{}
		}
		outModes := model.NormalizeModelModalitiesList(m.Architecture.OutputModalities)
		if outModes == nil {
			outModes = []string{}
		}
		modelType := model.InferModelType(slug, "", outModes, nil)

		prompt := parsePerMillionUSD(m.Pricing.Prompt)
		completion := parsePerMillionUSD(m.Pricing.Completion)
		cacheRead := parsePerMillionUSD(m.Pricing.InputCacheRead)
		cacheWrite := parsePerMillionUSD(m.Pricing.InputCacheWrite)

		desc := strings.TrimSpace(m.Description)
		if len(desc) > 2000 {
			desc = desc[:2000]
		}

		items = append(items, OpenRouterCatalogModel{
			ID:                   id,
			Slug:                 slug,
			CanonicalSlug:        strings.TrimSpace(m.CanonicalSlug),
			Name:                 name,
			Provider:             provider,
			Icon:                 icon,
			Description:          desc,
			ContextLength:        ctxLen,
			MaxCompletionTokens:  m.TopProvider.MaxCompletionTokens,
			ModelType:            modelType,
			InputModalities:      inModes,
			OutputModalities:     outModes,
			SupportedParameters:  m.SupportedParameters,
			Tags:                 buildOpenRouterTags(m, ctxLen),
			Endpoints:            buildOpenRouterEndpoints(provider, outModes),
			PromptPerMillion:     prompt,
			CompletionPerMillion: completion,
			CacheReadPerMillion:  cacheRead,
			CacheWritePerMillion: cacheWrite,
		})
	}

	if len(items) == 0 {
		return nil, errors.New("OpenRouter returned no valid models")
	}

	sort.Slice(items, func(i, j int) bool {
		return items[i].ID < items[j].ID
	})
	return items, nil
}

func fetchOpenRouterCatalog(ctx context.Context, force bool) ([]OpenRouterCatalogModel, int64, error) {
	if !force {
		openRouterCatalogMu.RLock()
		if len(openRouterCatalogCache) > 0 && time.Since(time.UnixMilli(openRouterCatalogFetchedAt)) < openRouterCatalogTTL {
			items := openRouterCatalogCache
			fetchedAt := openRouterCatalogFetchedAt
			openRouterCatalogMu.RUnlock()
			return items, fetchedAt, nil
		}
		openRouterCatalogMu.RUnlock()
	}

	openRouterCatalogFetchLock.Lock()
	defer openRouterCatalogFetchLock.Unlock()

	if !force {
		openRouterCatalogMu.RLock()
		if len(openRouterCatalogCache) > 0 && time.Since(time.UnixMilli(openRouterCatalogFetchedAt)) < openRouterCatalogTTL {
			items := openRouterCatalogCache
			fetchedAt := openRouterCatalogFetchedAt
			openRouterCatalogMu.RUnlock()
			return items, fetchedAt, nil
		}
		openRouterCatalogMu.RUnlock()
	}

	catalogURL := common.GetEnvOrDefaultString("OPENROUTER_CATALOG_URL", defaultOpenRouterCatalogURL)
	reqCtx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()

	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, catalogURL, nil)
	if err != nil {
		return nil, 0, err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "new-api-openrouter-catalog/1.0")

	client := &http.Client{
		Timeout: 20 * time.Second,
		Transport: &http.Transport{
			Proxy: http.ProxyFromEnvironment,
		},
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, 0, fmt.Errorf("OpenRouter catalog request failed: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, 0, fmt.Errorf("OpenRouter catalog request failed (%d)", resp.StatusCode)
	}

	body, err := io.ReadAll(io.LimitReader(resp.Body, 25*1024*1024))
	if err != nil {
		return nil, 0, fmt.Errorf("failed to read OpenRouter response: %w", err)
	}

	items, err := parseOpenRouterCatalog(body)
	if err != nil {
		return nil, 0, err
	}

	fetchedAt := time.Now().UnixMilli()
	openRouterCatalogMu.Lock()
	openRouterCatalogCache = items
	openRouterCatalogFetchedAt = fetchedAt
	openRouterCatalogMu.Unlock()

	return items, fetchedAt, nil
}

// GetOpenRouterModelsCatalog proxies and caches OpenRouter's public model catalog
// so administrators can auto-fill model metadata parameters before editing and saving.
func GetOpenRouterModelsCatalog(c *gin.Context) {
	force := c.Query("refresh") == "1" || strings.EqualFold(c.Query("refresh"), "true")
	items, fetchedAt, err := fetchOpenRouterCatalog(c.Request.Context(), force)
	if err != nil {
		common.ApiError(c, err)
		return
	}

	query := strings.ToLower(strings.TrimSpace(c.Query("q")))
	filtered := items
	if query != "" {
		filtered = make([]OpenRouterCatalogModel, 0, 32)
		for _, item := range items {
			haystack := strings.ToLower(item.ID + " " + item.Name + " " + item.Provider + " " + item.CanonicalSlug)
			if strings.Contains(haystack, query) {
				filtered = append(filtered, item)
			}
		}
	}

	common.ApiSuccess(c, gin.H{
		"items":      filtered,
		"total":      len(filtered),
		"fetched_at": fetchedAt,
		"ai_translate_available": service.HasAITranslationCredentials(),
	})
}

type translateModelMetadataRequest struct {
	Description string   `json:"description"`
	Tags        []string `json:"tags"`
}

// TranslateModelMetadataToChinese translates English model descriptions and tags
// (such as those imported from OpenRouter) into natural Simplified Chinese.
// Known capability tags are translated locally without requiring external AI calls;
// free-form descriptions and custom English tags use the configured AI translation model.
func TranslateModelMetadataToChinese(c *gin.Context) {
	var req translateModelMetadataRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorMsg(c, "请求参数无效")
		return
	}

	outTags := make([]string, 0, len(req.Tags))
	aiBatch := make([]string, 0, len(req.Tags)+1)
	tagBatchPos := make(map[int]int)
	for _, rawTag := range req.Tags {
		mapped, done := translateTagToChinese(rawTag)
		if mapped == "" {
			continue
		}
		idx := len(outTags)
		outTags = append(outTags, mapped)
		if !done {
			tagBatchPos[idx] = len(aiBatch)
			aiBatch = append(aiBatch, mapped)
		}
	}

	desc := strings.TrimSpace(req.Description)
	descBatchPos := -1
	if desc != "" && !isCompactSpecOrChineseTag(desc) {
		descBatchPos = len(aiBatch)
		aiBatch = append(aiBatch, desc)
	}

	translatedDesc := desc
	aiUsed := false
	hint := ""

	if len(aiBatch) > 0 {
		if !service.HasAITranslationCredentials() {
			hint = "未配置 AI 翻译模型，已完成常见标签中文化；如需自动翻译英文说明，请在「系统设置 → 站点与公告 → 顶部导航」中配置 AI 翻译 API Key 与模型。"
		} else {
			translated, err := service.TranslateTextsToChinese(c.Request.Context(), aiBatch)
			if err != nil {
				common.ApiError(c, err)
				return
			}
			aiUsed = true
			for tagIdx, batchPos := range tagBatchPos {
				if batchPos < len(translated) && strings.TrimSpace(translated[batchPos]) != "" {
					outTags[tagIdx] = strings.TrimSpace(translated[batchPos])
				}
			}
			if descBatchPos >= 0 && descBatchPos < len(translated) && strings.TrimSpace(translated[descBatchPos]) != "" {
				translatedDesc = strings.TrimSpace(translated[descBatchPos])
			}
		}
	}

	// Deduplicate translated tags while preserving order
	dedupTags := make([]string, 0, len(outTags))
	seen := make(map[string]struct{}, len(outTags))
	for _, t := range outTags {
		key := strings.ToLower(strings.TrimSpace(t))
		if key == "" {
			continue
		}
		if _, dup := seen[key]; dup {
			continue
		}
		seen[key] = struct{}{}
		dedupTags = append(dedupTags, strings.TrimSpace(t))
	}

	common.ApiSuccess(c, gin.H{
		"description":            translatedDesc,
		"tags":                   dedupTags,
		"ai_translated":          aiUsed,
		"ai_translate_available": service.HasAITranslationCredentials(),
		"hint":                   hint,
	})
}
