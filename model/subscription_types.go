package model

import (
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
)

// BillingUnit applies to all windows on a plan. PriceAmount remains the SKU price.
const (
	SubscriptionUnitQuota    = "quota"
	SubscriptionUnitTokens   = "tokens"
	SubscriptionUnitRequests = "requests"
)

// Subscription window modes
const (
	SubscriptionWindowModeRollingOnUse  = "rolling_on_use"
	SubscriptionWindowModeFixedInterval = "fixed_interval"
	SubscriptionWindowModeCalendar      = "calendar"
	SubscriptionWindowModeLifetime      = "lifetime"
)

// Subscription window periods
const (
	SubscriptionWindowPeriodHour     = "hour"
	SubscriptionWindowPeriodDay      = "day"
	SubscriptionWindowPeriodWeek     = "week"
	SubscriptionWindowPeriodMonth    = "month"
	SubscriptionWindowPeriodCustom   = "custom"
	SubscriptionWindowPeriodLifetime = "lifetime"
)

// Subscription model scope modes
const (
	SubscriptionModelScopeAll       = "all"
	SubscriptionModelScopeAllowlist = "allowlist"
	SubscriptionModelScopeDenylist  = "denylist"
)

// Subscription repurchase stack modes
const (
	SubscriptionStackModeExtend = "extend"
	SubscriptionStackModeStack  = "stack"
)

// Subscription lifecycle statuses
const (
	SubscriptionStatusActive        = "active"
	SubscriptionStatusScheduled     = "scheduled"
	SubscriptionStatusExpired       = "expired"
	SubscriptionStatusCancelled     = "cancelled"
	SubscriptionStatusRefundPending = "refund_pending"
	SubscriptionStatusRefunded      = "refunded"
)

// SubscriptionBillingOption represents one purchasable duration/price SKU under a plan.
type SubscriptionBillingOption struct {
	Key           string  `json:"key"`
	Label         string  `json:"label"`
	PriceAmount   float64 `json:"price_amount"`
	DurationUnit  string  `json:"duration_unit"`
	DurationValue int     `json:"duration_value"`
	CustomSeconds int64   `json:"custom_seconds"`
	StripePriceId string  `json:"stripe_price_id,omitempty"`
	DiscountBadge string  `json:"discount_badge,omitempty"`
	Enabled       bool    `json:"enabled"`
	SortOrder     int     `json:"sort_order"`
}

// SubscriptionQuotaWindowRule defines one quota/request limit window within a plan.
// All windows on a plan apply concurrently (intersection / strictest wins).
type SubscriptionQuotaWindowRule struct {
	Key             string `json:"key"`
	Label           string `json:"label,omitempty"`
	Mode            string `json:"mode"`
	Period          string `json:"period"`
	PeriodValue     int    `json:"period_value"`
	DurationSeconds int64  `json:"duration_seconds"`
	QuotaLimit      int64  `json:"quota_limit"`
	RequestLimit    int64  `json:"request_limit"`
}

// SubscriptionPlanStats holds operational metrics for an admin plan overview.
type SubscriptionPlanStats struct {
	PlanId             int     `json:"plan_id"`
	ActiveCount        int64   `json:"active_count"`
	ScheduledCount     int64   `json:"scheduled_count"`
	TotalOrders        int64   `json:"total_orders"`
	TotalRevenueUSD    float64 `json:"total_revenue_usd"`
	TotalConsumedQuota int64   `json:"total_consumed_quota"`
}

// UserSubscriptionWindow tracks live consumption and bounds for one window on a UserSubscription.
type UserSubscriptionWindow struct {
	Id                 int    `json:"id" gorm:"primaryKey"`
	UserSubscriptionId int    `json:"user_subscription_id" gorm:"index;uniqueIndex:idx_sub_window_key,priority:1"`
	WindowKey          string `json:"window_key" gorm:"type:varchar(64);not null;uniqueIndex:idx_sub_window_key,priority:2"`
	Label              string `json:"label" gorm:"type:varchar(64);default:''"`
	Mode               string `json:"mode" gorm:"type:varchar(24);not null;default:'lifetime'"`
	Period             string `json:"period" gorm:"type:varchar(16);not null;default:'lifetime'"`
	PeriodValue        int    `json:"period_value" gorm:"not null;default:1"`
	DurationSeconds    int64  `json:"duration_seconds" gorm:"type:bigint;not null;default:0"`
	QuotaLimit         int64  `json:"quota_limit" gorm:"type:bigint;not null;default:0"`
	QuotaUsed          int64  `json:"quota_used" gorm:"type:bigint;not null;default:0"`
	RequestLimit       int64  `json:"request_limit" gorm:"type:bigint;not null;default:0"`
	RequestUsed        int64  `json:"request_used" gorm:"type:bigint;not null;default:0"`
	WindowStart        int64  `json:"window_start" gorm:"type:bigint;not null;default:0"`
	WindowEnd          int64  `json:"window_end" gorm:"type:bigint;not null;default:0;index"`
	UsageCycle         int64  `json:"usage_cycle" gorm:"type:bigint;not null;default:0"`
	SortOrder          int    `json:"sort_order" gorm:"not null;default:0"`
	CreatedAt          int64  `json:"created_at" gorm:"bigint"`
	UpdatedAt          int64  `json:"updated_at" gorm:"bigint"`
}

func (UserSubscriptionWindow) TableName() string {
	return "user_subscription_windows"
}

// SubscriptionWindowCycleRef captures a window's usage cycle at reservation time so
// late settlements or refunds never mutate a subsequent reset cycle.
type SubscriptionWindowCycleRef struct {
	WindowKey  string `json:"window_key"`
	UsageCycle int64  `json:"usage_cycle"`
}

// TaskSubscriptionSplit stores one subscription's share of a task payment for reversal/recalculation.
type TaskSubscriptionSplit struct {
	BillingUnit        string                       `json:"billing_unit,omitempty"`
	UserSubscriptionId int                          `json:"user_subscription_id"`
	UsageCycle         int64                        `json:"usage_cycle"`
	PaidQuota          int64                        `json:"paid_quota"`
	WindowCycles       []SubscriptionWindowCycleRef `json:"window_cycles,omitempty"`
}

func NormalizeStringList(items []string) []string {
	if len(items) == 0 {
		return nil
	}
	seen := make(map[string]struct{}, len(items))
	out := make([]string, 0, len(items))
	for _, raw := range items {
		v := strings.TrimSpace(raw)
		if v == "" {
			continue
		}
		if _, ok := seen[v]; ok {
			continue
		}
		seen[v] = struct{}{}
		out = append(out, v)
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

func NormalizeSubscriptionModelScopeMode(mode string) string {
	switch strings.ToLower(strings.TrimSpace(mode)) {
	case SubscriptionModelScopeAllowlist:
		return SubscriptionModelScopeAllowlist
	case SubscriptionModelScopeDenylist:
		return SubscriptionModelScopeDenylist
	default:
		return SubscriptionModelScopeAll
	}
}

func NormalizeSubscriptionStackMode(mode string) string {
	switch strings.ToLower(strings.TrimSpace(mode)) {
	case SubscriptionStackModeStack:
		return SubscriptionStackModeStack
	default:
		return SubscriptionStackModeExtend
	}
}

func NormalizeSubscriptionWindowMode(mode string) string {
	switch strings.ToLower(strings.TrimSpace(mode)) {
	case SubscriptionWindowModeRollingOnUse:
		return SubscriptionWindowModeRollingOnUse
	case SubscriptionWindowModeFixedInterval:
		return SubscriptionWindowModeFixedInterval
	case SubscriptionWindowModeCalendar:
		return SubscriptionWindowModeCalendar
	default:
		return SubscriptionWindowModeLifetime
	}
}

func NormalizeSubscriptionWindowPeriod(period string) string {
	switch strings.ToLower(strings.TrimSpace(period)) {
	case SubscriptionWindowPeriodHour:
		return SubscriptionWindowPeriodHour
	case SubscriptionWindowPeriodDay:
		return SubscriptionWindowPeriodDay
	case SubscriptionWindowPeriodWeek:
		return SubscriptionWindowPeriodWeek
	case SubscriptionWindowPeriodMonth:
		return SubscriptionWindowPeriodMonth
	case SubscriptionWindowPeriodCustom:
		return SubscriptionWindowPeriodCustom
	default:
		return SubscriptionWindowPeriodLifetime
	}
}

func marshalJSONString(v any) string {
	if v == nil {
		return ""
	}
	b, err := common.Marshal(v)
	if err != nil || string(b) == "null" || string(b) == "[]" {
		return ""
	}
	return string(b)
}

func unmarshalJSONString[T any](raw string) []T {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil
	}
	var out []T
	if err := common.UnmarshalJsonStr(raw, &out); err != nil {
		return nil
	}
	return out
}

// CalcWindowDurationSeconds computes the window length in seconds for fixed/rolling windows.
func CalcWindowDurationSeconds(period string, periodValue int, customSeconds int64) int64 {
	p := NormalizeSubscriptionWindowPeriod(period)
	if p == SubscriptionWindowPeriodLifetime {
		return 0
	}
	if p == SubscriptionWindowPeriodCustom {
		if customSeconds > 0 {
			return customSeconds
		}
		return 0
	}
	val := periodValue
	if val <= 0 {
		val = 1
	}
	switch p {
	case SubscriptionWindowPeriodHour:
		return int64(val) * 3600
	case SubscriptionWindowPeriodDay:
		return int64(val) * 86400
	case SubscriptionWindowPeriodWeek:
		return int64(val) * 7 * 86400
	case SubscriptionWindowPeriodMonth:
		return int64(val) * 30 * 86400
	default:
		return 0
	}
}

// CalcDurationEndTime computes the end Unix timestamp for a given duration specification.
func CalcDurationEndTime(start time.Time, unit string, value int, customSeconds int64) (int64, error) {
	u := strings.ToLower(strings.TrimSpace(unit))
	if u == "" {
		u = SubscriptionDurationMonth
	}
	if value <= 0 && u != SubscriptionDurationCustom {
		return 0, errors.New("duration_value must be > 0")
	}
	switch u {
	case SubscriptionDurationYear:
		return start.AddDate(value, 0, 0).Unix(), nil
	case SubscriptionDurationMonth:
		return start.AddDate(0, value, 0).Unix(), nil
	case SubscriptionDurationDay:
		return start.Add(time.Duration(value) * 24 * time.Hour).Unix(), nil
	case SubscriptionDurationHour:
		return start.Add(time.Duration(value) * time.Hour).Unix(), nil
	case SubscriptionDurationCustom:
		if customSeconds <= 0 {
			return 0, errors.New("custom_seconds must be > 0")
		}
		return start.Add(time.Duration(customSeconds) * time.Second).Unix(), nil
	default:
		return 0, fmt.Errorf("invalid duration_unit: %s", unit)
	}
}

// SubscriptionMatchesGroup checks whether a request's usingGroup is covered by allowedGroups.
// An empty allowedGroups list means unrestricted (matches any group).
func SubscriptionMatchesGroup(allowedGroups []string, usingGroup string) bool {
	if len(allowedGroups) == 0 {
		return true
	}
	target := strings.TrimSpace(usingGroup)
	if target == "" {
		return false
	}
	for _, g := range allowedGroups {
		if strings.TrimSpace(g) == target {
			return true
		}
	}
	return false
}

// matchWildcardPattern matches model names against patterns supporting '*' wildcards (case-insensitive).
func matchWildcardPattern(pattern, value string) bool {
	p := strings.ToLower(strings.TrimSpace(pattern))
	v := strings.ToLower(strings.TrimSpace(value))
	if p == "" {
		return false
	}
	if p == "*" {
		return true
	}
	if !strings.Contains(p, "*") {
		return p == v
	}
	parts := strings.Split(p, "*")
	if !strings.HasPrefix(v, parts[0]) {
		return false
	}
	rest := v[len(parts[0]):]
	for i := 1; i < len(parts)-1; i++ {
		seg := parts[i]
		if seg == "" {
			continue
		}
		idx := strings.Index(rest, seg)
		if idx < 0 {
			return false
		}
		rest = rest[idx+len(seg):]
	}
	last := parts[len(parts)-1]
	return strings.HasSuffix(rest, last)
}

// SubscriptionMatchesModel checks model type and allowlist/denylist pattern rules.
func SubscriptionMatchesModel(scopeMode string, rules []string, allowedModelTypes []string, modelName string, modelType string) bool {
	if len(allowedModelTypes) > 0 {
		mt := strings.ToLower(strings.TrimSpace(modelType))
		if mt == "" && strings.TrimSpace(modelName) != "" {
			mt = strings.ToLower(strings.TrimSpace(GetModelCapabilities(modelName).ModelType))
		}
		matchedType := false
		for _, allowed := range allowedModelTypes {
			if strings.ToLower(strings.TrimSpace(allowed)) == mt {
				matchedType = true
				break
			}
		}
		if !matchedType {
			return false
		}
	}
	mode := NormalizeSubscriptionModelScopeMode(scopeMode)
	if mode == SubscriptionModelScopeAll || len(rules) == 0 {
		return true
	}
	name := strings.TrimSpace(modelName)
	if name == "" {
		return mode == SubscriptionModelScopeDenylist
	}
	matched := false
	for _, rule := range rules {
		if matchWildcardPattern(rule, name) {
			matched = true
			break
		}
	}
	if mode == SubscriptionModelScopeAllowlist {
		return matched
	}
	return !matched
}

// SubscriptionScopeSpecificity ranks more specific scopes above general plans.
// 3: both group & model restricted; 2: group restricted; 1: model/type restricted; 0: unrestricted.
func SubscriptionScopeSpecificity(allowedGroups []string, scopeMode string, rules []string, allowedModelTypes []string) int {
	hasGroup := len(allowedGroups) > 0
	hasModel := (NormalizeSubscriptionModelScopeMode(scopeMode) != SubscriptionModelScopeAll && len(rules) > 0) || len(allowedModelTypes) > 0
	switch {
	case hasGroup && hasModel:
		return 3
	case hasGroup:
		return 2
	case hasModel:
		return 1
	default:
		return 0
	}
}

// NormalizeBillingOptions validates and normalizes billing options for a plan.
func NormalizeBillingOptions(options []SubscriptionBillingOption) ([]SubscriptionBillingOption, error) {
	if len(options) == 0 {
		return nil, nil
	}
	seen := make(map[string]struct{}, len(options))
	out := make([]SubscriptionBillingOption, 0, len(options))
	for i, opt := range options {
		key := strings.TrimSpace(opt.Key)
		if key == "" {
			key = fmt.Sprintf("opt_%d", i+1)
		}
		if _, dup := seen[key]; dup {
			return nil, fmt.Errorf("计费周期标识重复: %s", key)
		}
		seen[key] = struct{}{}
		if opt.PriceAmount < 0 {
			return nil, errors.New("计费周期价格不能为负数")
		}
		if opt.PriceAmount > 99999 {
			return nil, errors.New("计费周期价格不能超过99999")
		}
		unit := strings.ToLower(strings.TrimSpace(opt.DurationUnit))
		if unit == "" {
			unit = SubscriptionDurationMonth
		}
		val := opt.DurationValue
		if unit != SubscriptionDurationCustom && val <= 0 {
			val = 1
		}
		if unit == SubscriptionDurationCustom && opt.CustomSeconds <= 0 {
			return nil, errors.New("自定义周期时长需大于0秒")
		}
		if _, err := CalcDurationEndTime(time.Unix(0, 0), unit, val, opt.CustomSeconds); err != nil {
			return nil, err
		}
		opt.Key = key
		opt.Label = strings.TrimSpace(opt.Label)
		opt.DurationUnit = unit
		opt.DurationValue = val
		opt.StripePriceId = strings.TrimSpace(opt.StripePriceId)
		opt.DiscountBadge = strings.TrimSpace(opt.DiscountBadge)
		out = append(out, opt)
	}
	return out, nil
}

// NormalizeQuotaWindowRules validates and normalizes multi-window quota rules for a plan.
func NormalizeQuotaWindowRules(rules []SubscriptionQuotaWindowRule) ([]SubscriptionQuotaWindowRule, error) {
	if len(rules) == 0 {
		return nil, nil
	}
	seen := make(map[string]struct{}, len(rules))
	out := make([]SubscriptionQuotaWindowRule, 0, len(rules))
	for i, rule := range rules {
		key := strings.TrimSpace(rule.Key)
		if key == "" {
			key = fmt.Sprintf("win_%d", i+1)
		}
		if _, dup := seen[key]; dup {
			return nil, fmt.Errorf("额度窗口标识重复: %s", key)
		}
		seen[key] = struct{}{}
		mode := NormalizeSubscriptionWindowMode(rule.Mode)
		period := NormalizeSubscriptionWindowPeriod(rule.Period)
		if mode == SubscriptionWindowModeLifetime {
			period = SubscriptionWindowPeriodLifetime
		}
		if period == SubscriptionWindowPeriodLifetime {
			mode = SubscriptionWindowModeLifetime
		}
		val := rule.PeriodValue
		if period != SubscriptionWindowPeriodLifetime && period != SubscriptionWindowPeriodCustom && val <= 0 {
			val = 1
		}
		var dur int64
		if mode == SubscriptionWindowModeRollingOnUse || mode == SubscriptionWindowModeFixedInterval {
			dur = CalcWindowDurationSeconds(period, val, rule.DurationSeconds)
			if dur <= 0 {
				return nil, fmt.Errorf("额度窗口 %s 时长需大于0秒", key)
			}
		} else if mode == SubscriptionWindowModeCalendar {
			if period != SubscriptionWindowPeriodDay && period != SubscriptionWindowPeriodWeek && period != SubscriptionWindowPeriodMonth {
				return nil, fmt.Errorf("自然周期窗口 %s 仅支持按日/周/月", key)
			}
			val = 1
			dur = 0
		} else {
			val = 0
			dur = 0
		}
		if rule.QuotaLimit < 0 || rule.RequestLimit < 0 {
			return nil, errors.New("额度窗口上限不能为负数")
		}
		if rule.QuotaLimit == 0 && rule.RequestLimit == 0 {
			return nil, fmt.Errorf("额度窗口 %s 需至少设置额度上限或次数上限", key)
		}
		rule.Key = key
		rule.Label = strings.TrimSpace(rule.Label)
		rule.Mode = mode
		rule.Period = period
		rule.PeriodValue = val
		rule.DurationSeconds = dur
		out = append(out, rule)
	}
	return out, nil
}

// EffectiveBillingOptions returns the plan's billing options, synthesizing a default SKU
// from legacy top-level price/duration fields when none are explicitly stored.
func (p *SubscriptionPlan) EffectiveBillingOptions() []SubscriptionBillingOption {
	if p == nil {
		return nil
	}
	if len(p.BillingOptions) > 0 {
		out := make([]SubscriptionBillingOption, len(p.BillingOptions))
		copy(out, p.BillingOptions)
		return out
	}
	unit := p.DurationUnit
	if unit == "" {
		unit = SubscriptionDurationMonth
	}
	val := p.DurationValue
	if unit != SubscriptionDurationCustom && val <= 0 {
		val = 1
	}
	return []SubscriptionBillingOption{
		{
			Key:           "default",
			Label:         "",
			PriceAmount:   p.PriceAmount,
			DurationUnit:  unit,
			DurationValue: val,
			CustomSeconds: p.CustomSeconds,
			StripePriceId: p.StripePriceId,
			Enabled:       true,
			SortOrder:     0,
		},
	}
}

// ResolveBillingOption finds a purchasable billing option by key (or the first enabled option when key is empty).
func (p *SubscriptionPlan) ResolveBillingOption(optionKey string) (*SubscriptionBillingOption, error) {
	if p == nil {
		return nil, errors.New("plan is nil")
	}
	options := p.EffectiveBillingOptions()
	key := strings.TrimSpace(optionKey)
	if key == "" {
		for i := range options {
			if options[i].Enabled {
				opt := options[i]
				return &opt, nil
			}
		}
		return nil, errors.New("套餐未配置可用的计费周期")
	}
	for i := range options {
		if options[i].Key == key {
			if !options[i].Enabled {
				return nil, errors.New("所选计费周期未启用")
			}
			opt := options[i]
			return &opt, nil
		}
	}
	return nil, errors.New("所选计费周期不存在")
}

// EffectiveQuotaWindows returns the plan's quota window rules, synthesizing one from legacy
// TotalAmount/QuotaResetPeriod fields when no explicit multi-window rules are configured.
func (p *SubscriptionPlan) EffectiveQuotaWindows() []SubscriptionQuotaWindowRule {
	if p == nil {
		return nil
	}
	if len(p.QuotaWindows) > 0 {
		out := make([]SubscriptionQuotaWindowRule, len(p.QuotaWindows))
		copy(out, p.QuotaWindows)
		return out
	}
	if p.TotalAmount <= 0 {
		return nil
	}
	period := NormalizeResetPeriod(p.QuotaResetPeriod)
	switch period {
	case SubscriptionResetDaily:
		return []SubscriptionQuotaWindowRule{{
			Key:        "daily",
			Mode:       SubscriptionWindowModeCalendar,
			Period:     SubscriptionWindowPeriodDay,
			QuotaLimit: p.TotalAmount,
		}}
	case SubscriptionResetWeekly:
		return []SubscriptionQuotaWindowRule{{
			Key:        "weekly",
			Mode:       SubscriptionWindowModeCalendar,
			Period:     SubscriptionWindowPeriodWeek,
			QuotaLimit: p.TotalAmount,
		}}
	case SubscriptionResetMonthly:
		return []SubscriptionQuotaWindowRule{{
			Key:        "monthly",
			Mode:       SubscriptionWindowModeCalendar,
			Period:     SubscriptionWindowPeriodMonth,
			QuotaLimit: p.TotalAmount,
		}}
	case SubscriptionResetCustom:
		if p.QuotaResetCustomSeconds > 0 {
			return []SubscriptionQuotaWindowRule{{
				Key:             "custom",
				Mode:            SubscriptionWindowModeFixedInterval,
				Period:          SubscriptionWindowPeriodCustom,
				DurationSeconds: p.QuotaResetCustomSeconds,
				QuotaLimit:      p.TotalAmount,
			}}
		}
	}
	return []SubscriptionQuotaWindowRule{{
		Key:        "total",
		Mode:       SubscriptionWindowModeLifetime,
		Period:     SubscriptionWindowPeriodLifetime,
		QuotaLimit: p.TotalAmount,
	}}
}

// Hydrate populates structured JSON-backed fields on SubscriptionPlan after DB read.
func (p *SubscriptionPlan) Hydrate() {
	if p == nil {
		return
	}
	p.BillingOptions = unmarshalJSONString[SubscriptionBillingOption](p.BillingOptionsJSON)
	p.QuotaWindows = unmarshalJSONString[SubscriptionQuotaWindowRule](p.QuotaWindowsJSON)
	p.AllowedGroups = NormalizeStringList(unmarshalJSONString[string](p.AllowedGroupsJSON))
	p.ModelScopeMode = NormalizeSubscriptionModelScopeMode(p.ModelScopeMode)
	p.ModelRules = NormalizeStringList(unmarshalJSONString[string](p.ModelRulesJSON))
	p.AllowedModelTypes = NormalizeStringList(unmarshalJSONString[string](p.AllowedModelTypesJSON))
	p.StackMode = NormalizeSubscriptionStackMode(p.StackMode)
	p.NormalizeDefaults()
}

// SyncJSONFields normalizes structured fields, serializes JSON columns, and keeps legacy mirror fields coherent.
func (p *SubscriptionPlan) SyncJSONFields() error {
	if p == nil {
		return nil
	}
	p.NormalizeDefaults()
	switch p.BillingUnit {
	case SubscriptionUnitQuota, SubscriptionUnitTokens, SubscriptionUnitRequests:
	default:
		return errors.New("无效的套餐计费方式")
	}
	opts, err := NormalizeBillingOptions(p.BillingOptions)
	if err != nil {
		return err
	}
	p.BillingOptions = opts
	p.BillingOptionsJSON = marshalJSONString(opts)
	// Keep legacy single-SKU mirror fields synced to the first enabled option for backwards compatibility.
	if len(opts) > 0 {
		primary := opts[0]
		for _, o := range opts {
			if o.Enabled {
				primary = o
				break
			}
		}
		p.PriceAmount = primary.PriceAmount
		p.DurationUnit = primary.DurationUnit
		p.DurationValue = primary.DurationValue
		p.CustomSeconds = primary.CustomSeconds
		p.StripePriceId = primary.StripePriceId
	}

	windows, err := NormalizeQuotaWindowRules(p.QuotaWindows)
	if err != nil {
		return err
	}
	if p.BillingUnit != SubscriptionUnitQuota {
		// Integer limits must round-trip exactly through the browser.
		const maxSafeInteger = 1<<53 - 1
		if len(windows) == 0 && (p.TotalAmount <= 0 || p.TotalAmount > maxSafeInteger) {
			return errors.New("按量套餐需要设置有效的用量上限")
		}
		for _, w := range windows {
			if w.QuotaLimit <= 0 || w.QuotaLimit > maxSafeInteger || w.RequestLimit > maxSafeInteger {
				return errors.New("按量套餐的窗口用量上限必须是有效的正整数")
			}
			if p.BillingUnit == SubscriptionUnitRequests && w.RequestLimit != 0 {
				return errors.New("按次套餐只需设置次数上限")
			}
		}
	}
	p.QuotaWindows = windows
	p.QuotaWindowsJSON = marshalJSONString(windows)
	if len(windows) > 0 {
		// Mirror the largest quota limit into TotalAmount for legacy display consumers.
		var maxQuota int64
		for _, w := range windows {
			if w.QuotaLimit > maxQuota {
				maxQuota = w.QuotaLimit
			}
		}
		p.TotalAmount = maxQuota
		if len(windows) == 1 {
			w := windows[0]
			switch {
			case w.Mode == SubscriptionWindowModeCalendar && w.Period == SubscriptionWindowPeriodDay:
				p.QuotaResetPeriod = SubscriptionResetDaily
				p.QuotaResetCustomSeconds = 0
			case w.Mode == SubscriptionWindowModeCalendar && w.Period == SubscriptionWindowPeriodWeek:
				p.QuotaResetPeriod = SubscriptionResetWeekly
				p.QuotaResetCustomSeconds = 0
			case w.Mode == SubscriptionWindowModeCalendar && w.Period == SubscriptionWindowPeriodMonth:
				p.QuotaResetPeriod = SubscriptionResetMonthly
				p.QuotaResetCustomSeconds = 0
			case w.DurationSeconds > 0:
				p.QuotaResetPeriod = SubscriptionResetCustom
				p.QuotaResetCustomSeconds = w.DurationSeconds
			default:
				p.QuotaResetPeriod = SubscriptionResetNever
				p.QuotaResetCustomSeconds = 0
			}
		} else {
			p.QuotaResetPeriod = SubscriptionResetNever
			p.QuotaResetCustomSeconds = 0
		}
	}

	p.AllowedGroups = NormalizeStringList(p.AllowedGroups)
	p.AllowedGroupsJSON = marshalJSONString(p.AllowedGroups)
	p.ModelScopeMode = NormalizeSubscriptionModelScopeMode(p.ModelScopeMode)
	p.ModelRules = NormalizeStringList(p.ModelRules)
	p.ModelRulesJSON = marshalJSONString(p.ModelRules)
	p.AllowedModelTypes = NormalizeStringList(p.AllowedModelTypes)
	p.AllowedModelTypesJSON = marshalJSONString(p.AllowedModelTypes)
	p.StackMode = NormalizeSubscriptionStackMode(p.StackMode)
	if p.MaxConcurrency < 0 {
		p.MaxConcurrency = 0
	}
	if p.RpmLimit < 0 {
		p.RpmLimit = 0
	}
	if p.MaxActivePerUser < 0 {
		p.MaxActivePerUser = 0
	}
	return nil
}

// Hydrate populates JSON-backed slices on UserSubscription after DB read.
func (s *UserSubscription) Hydrate() {
	if s == nil {
		return
	}
	s.AllowedGroups = NormalizeStringList(unmarshalJSONString[string](s.AllowedGroupsJSON))
	s.ModelScopeMode = NormalizeSubscriptionModelScopeMode(s.ModelScopeMode)
	s.ModelRules = NormalizeStringList(unmarshalJSONString[string](s.ModelRulesJSON))
	s.AllowedModelTypes = NormalizeStringList(unmarshalJSONString[string](s.AllowedModelTypesJSON))
}

// SyncJSONFields serializes scope slices to JSON columns before DB write.
func (s *UserSubscription) SyncJSONFields() {
	if s == nil {
		return
	}
	s.AllowedGroups = NormalizeStringList(s.AllowedGroups)
	s.AllowedGroupsJSON = marshalJSONString(s.AllowedGroups)
	s.ModelScopeMode = NormalizeSubscriptionModelScopeMode(s.ModelScopeMode)
	s.ModelRules = NormalizeStringList(s.ModelRules)
	s.ModelRulesJSON = marshalJSONString(s.ModelRules)
	s.AllowedModelTypes = NormalizeStringList(s.AllowedModelTypes)
	s.AllowedModelTypesJSON = marshalJSONString(s.AllowedModelTypes)
}

func (s *UserSubscription) MatchesScope(usingGroup, modelName, modelType string) bool {
	if s == nil {
		return false
	}
	if !SubscriptionMatchesGroup(s.AllowedGroups, usingGroup) {
		return false
	}
	return SubscriptionMatchesModel(s.ModelScopeMode, s.ModelRules, s.AllowedModelTypes, modelName, modelType)
}

func (s *UserSubscription) ScopeSpecificity() int {
	if s == nil {
		return 0
	}
	return SubscriptionScopeSpecificity(s.AllowedGroups, s.ModelScopeMode, s.ModelRules, s.AllowedModelTypes)
}

func ParseWindowCycleRefs(raw string) []SubscriptionWindowCycleRef {
	return unmarshalJSONString[SubscriptionWindowCycleRef](raw)
}

func MarshalWindowCycleRefs(refs []SubscriptionWindowCycleRef) string {
	return marshalJSONString(refs)
}
