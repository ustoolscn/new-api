package model

import (
	"fmt"
	"sort"
	"strconv"
	"strings"

	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/setting/billing_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/QuantumNous/new-api/types"
)

type Pricing struct {
	ModelName              string                            `json:"model_name"`
	Description            string                            `json:"description,omitempty"`
	Icon                   string                            `json:"icon,omitempty"`
	Tags                   string                            `json:"tags,omitempty"`
	VendorID               int                               `json:"vendor_id,omitempty"`
	ModelType              string                            `json:"model_type,omitempty"`
	InputModalities        []string                          `json:"input_modalities,omitempty"`
	OutputModalities       []string                          `json:"output_modalities,omitempty"`
	ContextLength          int                               `json:"context_length,omitempty"`
	MaxOutputTokens        int                               `json:"max_output_tokens,omitempty"`
	QuotaType              int                               `json:"quota_type"`
	ModelRatio             float64                           `json:"model_ratio"`
	ModelPrice             float64                           `json:"model_price"`
	OwnerBy                string                            `json:"owner_by"`
	CompletionRatio        float64                           `json:"completion_ratio"`
	CacheRatio             *float64                          `json:"cache_ratio,omitempty"`
	CreateCacheRatio       *float64                          `json:"create_cache_ratio,omitempty"`
	ImageRatio             *float64                          `json:"image_ratio,omitempty"`
	AudioRatio             *float64                          `json:"audio_ratio,omitempty"`
	AudioCompletionRatio   *float64                          `json:"audio_completion_ratio,omitempty"`
	EnableGroup            []string                          `json:"enable_groups"`
	SupportedEndpointTypes []constant.EndpointType           `json:"supported_endpoint_types"`
	BillingMode            string                            `json:"billing_mode,omitempty"`
	BillingExpr            string                            `json:"billing_expr,omitempty"`
	VideoPrice             *billing_setting.VideoPriceConfig `json:"video_price,omitempty"`
	PricingVersion         string                            `json:"pricing_version,omitempty"`
}

type PricingVendor struct {
	ID          int    `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description,omitempty"`
	Icon        string `json:"icon,omitempty"`
}

var (
	pricingMap           []Pricing
	vendorsList          []PricingVendor
	supportedEndpointMap map[string]common.EndpointInfo
	lastGetPricingTime   time.Time
	updatePricingLock    sync.Mutex

	// 缓存映射：模型名 -> 启用分组 / 计费类型
	modelEnableGroups     = make(map[string][]string)
	modelQuotaTypeMap     = make(map[string]int)
	modelEnableGroupsLock = sync.RWMutex{}
)

type ModelCapabilitiesSnapshot struct {
	ModelType        string
	InputModalities  []string
	OutputModalities []string
	ContextLength    int
	MaxOutputTokens  int
}

var (
	modelSupportEndpointTypes = make(map[string][]constant.EndpointType)
	modelCapabilitiesMap      = make(map[string]ModelCapabilitiesSnapshot)
	modelSupportEndpointsLock = sync.RWMutex{}
)

func GetPricing() []Pricing {
	if time.Since(lastGetPricingTime) > time.Minute*1 || len(pricingMap) == 0 {
		updatePricingLock.Lock()
		defer updatePricingLock.Unlock()
		// Double check after acquiring the lock
		if time.Since(lastGetPricingTime) > time.Minute*1 || len(pricingMap) == 0 {
			modelSupportEndpointsLock.Lock()
			defer modelSupportEndpointsLock.Unlock()
			updatePricing()
		}
	}
	return pricingMap
}

func InvalidatePricingCache() {
	updatePricingLock.Lock()
	defer updatePricingLock.Unlock()

	pricingMap = nil
	vendorsList = nil
	lastGetPricingTime = time.Time{}
}

// GetVendors 返回当前定价接口使用到的供应商信息
func GetVendors() []PricingVendor {
	if time.Since(lastGetPricingTime) > time.Minute*1 || len(pricingMap) == 0 {
		// 保证先刷新一次
		GetPricing()
	}
	return vendorsList
}

func GetModelSupportEndpointTypes(model string) []constant.EndpointType {
	if model == "" {
		return make([]constant.EndpointType, 0)
	}
	modelSupportEndpointsLock.RLock()
	defer modelSupportEndpointsLock.RUnlock()
	if endpoints, ok := modelSupportEndpointTypes[model]; ok {
		return endpoints
	}
	return make([]constant.EndpointType, 0)
}

func GetModelCapabilities(modelName string) ModelCapabilitiesSnapshot {
	if modelName == "" {
		return ModelCapabilitiesSnapshot{}
	}
	modelSupportEndpointsLock.RLock()
	snap, ok := modelCapabilitiesMap[modelName]
	endpoints := modelSupportEndpointTypes[modelName]
	modelSupportEndpointsLock.RUnlock()
	if ok {
		if snap.ModelType == "" {
			snap.ModelType = InferModelType(modelName, "", snap.OutputModalities, endpoints)
		}
		return snap
	}
	return ModelCapabilitiesSnapshot{
		ModelType: InferModelType(modelName, "", nil, endpoints),
	}
}

func appendPricingEndpoint(endpoints []string, endpoint string) []string {
	if endpoint == "" || common.StringsContains(endpoints, endpoint) {
		return endpoints
	}
	return append(endpoints, endpoint)
}

func updatePricing() {
	//modelRatios := common.GetModelRatios()
	enableAbilities, err := GetAllEnableAbilityWithChannels()
	if err != nil {
		common.SysLog(fmt.Sprintf("GetAllEnableAbilityWithChannels error: %v", err))
		return
	}
	// 预加载模型元数据与供应商一次，避免循环查询
	var allMeta []Model
	_ = DB.Find(&allMeta).Error
	metaMap := make(map[string]*Model)
	prefixList := make([]*Model, 0)
	suffixList := make([]*Model, 0)
	containsList := make([]*Model, 0)
	for i := range allMeta {
		m := &allMeta[i]
		if m.NameRule == NameRuleExact {
			metaMap[m.ModelName] = m
		} else {
			switch m.NameRule {
			case NameRulePrefix:
				prefixList = append(prefixList, m)
			case NameRuleSuffix:
				suffixList = append(suffixList, m)
			case NameRuleContains:
				containsList = append(containsList, m)
			}
		}
	}

	// 将非精确规则模型匹配到 metaMap
	for _, m := range prefixList {
		for _, pricingModel := range enableAbilities {
			if strings.HasPrefix(pricingModel.Model, m.ModelName) {
				if _, exists := metaMap[pricingModel.Model]; !exists {
					metaMap[pricingModel.Model] = m
				}
			}
		}
	}
	for _, m := range suffixList {
		for _, pricingModel := range enableAbilities {
			if strings.HasSuffix(pricingModel.Model, m.ModelName) {
				if _, exists := metaMap[pricingModel.Model]; !exists {
					metaMap[pricingModel.Model] = m
				}
			}
		}
	}
	for _, m := range containsList {
		for _, pricingModel := range enableAbilities {
			if strings.Contains(pricingModel.Model, m.ModelName) {
				if _, exists := metaMap[pricingModel.Model]; !exists {
					metaMap[pricingModel.Model] = m
				}
			}
		}
	}

	// 预加载供应商
	var vendors []Vendor
	_ = DB.Find(&vendors).Error
	vendorMap := make(map[int]*Vendor)
	for i := range vendors {
		vendorMap[vendors[i].Id] = &vendors[i]
	}

	// 初始化默认供应商映射
	initDefaultVendorMapping(metaMap, vendorMap, enableAbilities)

	// 构建对前端友好的供应商列表
	vendorsList = make([]PricingVendor, 0, len(vendorMap))
	for _, v := range vendorMap {
		vendorsList = append(vendorsList, PricingVendor{
			ID:          v.Id,
			Name:        v.Name,
			Description: v.Description,
			Icon:        v.Icon,
		})
	}

	modelGroupsMap := make(map[string]*types.Set[string])

	for _, ability := range enableAbilities {
		groups, ok := modelGroupsMap[ability.Model]
		if !ok {
			groups = types.NewSet[string]()
			modelGroupsMap[ability.Model] = groups
		}
		groups.Add(ability.Group)
	}

	// 模型端点只来源于模型元信息中的显式配置；未配置时保持为空。
	modelSupportEndpointsStr := make(map[string][]string)
	for modelName := range modelGroupsMap {
		modelSupportEndpointsStr[modelName] = make([]string, 0)
	}

	for modelName, meta := range metaMap {
		if strings.TrimSpace(meta.Endpoints) == "" {
			continue
		}
		var raw map[string]interface{}
		if err := common.Unmarshal([]byte(meta.Endpoints), &raw); err == nil {
			endpoints := modelSupportEndpointsStr[modelName]
			for k, v := range raw {
				switch v.(type) {
				case string, map[string]interface{}:
					endpoints = appendPricingEndpoint(endpoints, k)
				}
			}
			if len(endpoints) > 0 {
				modelSupportEndpointsStr[modelName] = endpoints
			}
		}
	}

	modelSupportEndpointTypes = make(map[string][]constant.EndpointType)
	for model, endpoints := range modelSupportEndpointsStr {
		supportedEndpoints := make([]constant.EndpointType, 0)
		for _, endpointStr := range endpoints {
			endpointType := constant.EndpointType(endpointStr)
			supportedEndpoints = append(supportedEndpoints, endpointType)
		}
		modelSupportEndpointTypes[model] = supportedEndpoints
	}

	// 构建全局 supportedEndpointMap（默认 + 自定义覆盖）
	supportedEndpointMap = make(map[string]common.EndpointInfo)
	// 1. 默认端点
	for _, endpoints := range modelSupportEndpointTypes {
		for _, et := range endpoints {
			if info, ok := common.GetDefaultEndpointInfo(et); ok {
				if _, exists := supportedEndpointMap[string(et)]; !exists {
					supportedEndpointMap[string(et)] = info
				}
			}
		}
	}
	// 2. 自定义端点（models 表）覆盖默认
	for _, meta := range metaMap {
		if strings.TrimSpace(meta.Endpoints) == "" {
			continue
		}
		var raw map[string]interface{}
		if err := common.Unmarshal([]byte(meta.Endpoints), &raw); err == nil {
			for k, v := range raw {
				switch val := v.(type) {
				case string:
					supportedEndpointMap[k] = common.EndpointInfo{Path: val, Method: "POST"}
				case map[string]interface{}:
					ep := common.EndpointInfo{Method: "POST"}
					if p, ok := val["path"].(string); ok {
						ep.Path = p
					}
					if m, ok := val["method"].(string); ok {
						ep.Method = strings.ToUpper(m)
					}
					supportedEndpointMap[k] = ep
				default:
					// ignore unsupported types
				}
			}
		}
	}

	pricingMap = make([]Pricing, 0)
	nextCapabilities := make(map[string]ModelCapabilitiesSnapshot, len(modelGroupsMap))
	for model, groups := range modelGroupsMap {
		pricing := Pricing{
			ModelName:              model,
			EnableGroup:            groups.Items(),
			SupportedEndpointTypes: modelSupportEndpointTypes[model],
		}

		// 补充模型元数据（描述、标签、供应商、类型、输入输出模态、状态）
		var explicitType string
		if meta, ok := metaMap[model]; ok {
			// 若模型被禁用(status!=1)，则直接跳过，不返回给前端
			if meta.Status != 1 {
				continue
			}
			pricing.Description = meta.Description
			pricing.Icon = meta.Icon
			pricing.Tags = meta.Tags
			pricing.VendorID = meta.VendorID
			explicitType = meta.ModelType
			pricing.InputModalities = ParseModelModalities(meta.InputModalities)
			pricing.OutputModalities = ParseModelModalities(meta.OutputModalities)
			pricing.ContextLength = meta.ContextLength
			pricing.MaxOutputTokens = meta.MaxOutputTokens
		}
		pricing.ModelType = InferModelType(model, explicitType, pricing.OutputModalities, pricing.SupportedEndpointTypes)
		nextCapabilities[model] = ModelCapabilitiesSnapshot{
			ModelType:        pricing.ModelType,
			InputModalities:  pricing.InputModalities,
			OutputModalities: pricing.OutputModalities,
			ContextLength:    pricing.ContextLength,
			MaxOutputTokens:  pricing.MaxOutputTokens,
		}
		modelPrice, findPrice := ratio_setting.GetModelPrice(model, false)
		findRatio := false
		if findPrice {
			pricing.ModelPrice = modelPrice
			pricing.QuotaType = 1
		} else {
			modelRatio, ok, _ := ratio_setting.GetModelRatio(model)
			findRatio = ok
			pricing.ModelRatio = modelRatio
			pricing.CompletionRatio = ratio_setting.GetCompletionRatio(model)
			pricing.QuotaType = 0
		}
		if cacheRatio, ok := ratio_setting.GetCacheRatio(model); ok {
			pricing.CacheRatio = &cacheRatio
		}
		if createCacheRatio, ok := ratio_setting.GetCreateCacheRatio(model); ok {
			pricing.CreateCacheRatio = &createCacheRatio
		}
		if imageRatio, ok := ratio_setting.GetImageRatio(model); ok {
			pricing.ImageRatio = &imageRatio
		}
		if ratio_setting.ContainsAudioRatio(model) {
			audioRatio := ratio_setting.GetAudioRatio(model)
			pricing.AudioRatio = &audioRatio
		}
		if ratio_setting.ContainsAudioCompletionRatio(model) {
			audioCompletionRatio := ratio_setting.GetAudioCompletionRatio(model)
			pricing.AudioCompletionRatio = &audioCompletionRatio
		}
		if billingMode := billing_setting.GetBillingMode(model); billingMode == billing_setting.BillingModeTieredExpr {
			if expr, ok := billing_setting.GetBillingExpr(model); ok && strings.TrimSpace(expr) != "" {
				pricing.BillingMode = billingMode
				pricing.BillingExpr = expr
			}
		} else if billingMode == billing_setting.BillingModeVideoSeconds {
			if cfg, ok := billing_setting.GetVideoPriceConfig(model); ok && len(cfg.Prices) > 0 {
				pricing.BillingMode = billingMode
				pricing.VideoPrice = &cfg
				pricing.BillingExpr = SynthesizeUnifiedBillingExpr(pricing)
			}
		} else if (findPrice && pricing.ModelPrice > 0) || (findRatio && pricing.ModelRatio > 0) {
			pricing.BillingExpr = SynthesizeUnifiedBillingExpr(pricing)
		}
		pricingMap = append(pricingMap, pricing)
	}

	modelCapabilitiesMap = nextCapabilities
	// 防止大更新后数据不通用
	if len(pricingMap) > 0 {
		pricingMap[0].PricingVersion = "21a9a2318f5b3c2a1f861baf70e2e815194d33f54f9afb6edbef5d90b318c185"
	}

	// 刷新缓存映射，供高并发快速查询
	modelEnableGroupsLock.Lock()
	modelEnableGroups = make(map[string][]string)
	modelQuotaTypeMap = make(map[string]int)
	for _, p := range pricingMap {
		modelEnableGroups[p.ModelName] = p.EnableGroup
		modelQuotaTypeMap[p.ModelName] = p.QuotaType
	}
	modelEnableGroupsLock.Unlock()

	lastGetPricingTime = time.Now()
}

// GetSupportedEndpointMap 返回全局端点到路径的映射
func GetSupportedEndpointMap() map[string]common.EndpointInfo {
	return supportedEndpointMap
}

func formatFormulaFloat(v float64) string {
	s := strconv.FormatFloat(v, 'f', 6, 64)
	s = strings.TrimRight(s, "0")
	s = strings.TrimRight(s, ".")
	if s == "" || s == "-0" {
		return "0"
	}
	return s
}

// SynthesizeUnifiedBillingExpr converts any priced model (tiered_expr, video_seconds,
// per-call ModelPrice, or token-based ModelRatio/CompletionRatio/CacheRatio) into a
// canonical unified billing expression so /api/pricing always exposes billing_expr.
func SynthesizeUnifiedBillingExpr(p Pricing) string {
	if trimmed := strings.TrimSpace(p.BillingExpr); trimmed != "" {
		return trimmed
	}

	if p.BillingMode == billing_setting.BillingModeVideoSeconds && p.VideoPrice != nil && len(p.VideoPrice.Prices) > 0 {
		keys := make([]string, 0, len(p.VideoPrice.Prices))
		var defaultPrice float64
		hasDefault := false
		for k, v := range p.VideoPrice.Prices {
			if strings.EqualFold(k, "default") {
				defaultPrice = v
				hasDefault = true
				continue
			}
			keys = append(keys, k)
		}
		sort.Strings(keys)
		if !hasDefault && len(keys) > 0 {
			defaultPrice = p.VideoPrice.Prices[keys[0]]
		}
		if len(keys) == 0 {
			return fmt.Sprintf("usd(sec * %s)", formatFormulaFloat(defaultPrice))
		}
		if len(keys) == 1 && !hasDefault {
			k := keys[0]
			return fmt.Sprintf(`res == "%s" ? tier("%s", usd(sec * %s)) : tier("default", usd(sec * %s))`,
				k, k, formatFormulaFloat(p.VideoPrice.Prices[k]), formatFormulaFloat(defaultPrice))
		}
		parts := make([]string, 0, len(keys)+1)
		for _, k := range keys {
			parts = append(parts, fmt.Sprintf(`res == "%s" ? tier("%s", usd(sec * %s))`,
				k, k, formatFormulaFloat(p.VideoPrice.Prices[k])))
		}
		parts = append(parts, fmt.Sprintf(`tier("default", usd(sec * %s))`, formatFormulaFloat(defaultPrice)))
		return strings.Join(parts, " : ")
	}

	if p.QuotaType == 1 && p.ModelPrice > 0 {
		return fmt.Sprintf("flat(%s)", formatFormulaFloat(p.ModelPrice))
	}

	if p.ModelRatio > 0 {
		inputUSD := p.ModelRatio * 2.0
		completionRatio := p.CompletionRatio
		if completionRatio <= 0 {
			completionRatio = 1.0
		}
		outputUSD := inputUSD * completionRatio
		terms := []string{
			fmt.Sprintf("p * %s", formatFormulaFloat(inputUSD)),
			fmt.Sprintf("c * %s", formatFormulaFloat(outputUSD)),
		}
		if p.CacheRatio != nil && *p.CacheRatio > 0 {
			terms = append(terms, fmt.Sprintf("cr * %s", formatFormulaFloat(inputUSD*(*p.CacheRatio))))
		}
		if p.CreateCacheRatio != nil && *p.CreateCacheRatio > 0 {
			terms = append(terms, fmt.Sprintf("cc * %s", formatFormulaFloat(inputUSD*(*p.CreateCacheRatio))))
		}
		return strings.Join(terms, " + ")
	}

	return ""
}
