package model

import (
	"errors"
	"fmt"
	"math"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/pkg/cachex"
	"github.com/samber/hot"
	"github.com/shopspring/decimal"
	"gorm.io/gorm"
)

// Subscription duration units
const (
	SubscriptionDurationYear   = "year"
	SubscriptionDurationMonth  = "month"
	SubscriptionDurationDay    = "day"
	SubscriptionDurationHour   = "hour"
	SubscriptionDurationCustom = "custom"
)

// Subscription quota reset period
const (
	SubscriptionResetNever   = "never"
	SubscriptionResetDaily   = "daily"
	SubscriptionResetWeekly  = "weekly"
	SubscriptionResetMonthly = "monthly"
	SubscriptionResetCustom  = "custom"
)

var (
	ErrSubscriptionOrderNotFound      = errors.New("subscription order not found")
	ErrSubscriptionOrderStatusInvalid = errors.New("subscription order status invalid")
)

const (
	subscriptionPlanCacheNamespace     = "new-api:subscription_plan:v1"
	subscriptionPlanInfoCacheNamespace = "new-api:subscription_plan_info:v1"
)

var (
	subscriptionPlanCacheOnce     sync.Once
	subscriptionPlanInfoCacheOnce sync.Once

	subscriptionPlanCache     *cachex.HybridCache[SubscriptionPlan]
	subscriptionPlanInfoCache *cachex.HybridCache[SubscriptionPlanInfo]
)

func subscriptionPlanCacheTTL() time.Duration {
	ttlSeconds := common.GetEnvOrDefault("SUBSCRIPTION_PLAN_CACHE_TTL", 300)
	if ttlSeconds <= 0 {
		ttlSeconds = 300
	}
	return time.Duration(ttlSeconds) * time.Second
}

func subscriptionPlanInfoCacheTTL() time.Duration {
	ttlSeconds := common.GetEnvOrDefault("SUBSCRIPTION_PLAN_INFO_CACHE_TTL", 120)
	if ttlSeconds <= 0 {
		ttlSeconds = 120
	}
	return time.Duration(ttlSeconds) * time.Second
}

func subscriptionPlanCacheCapacity() int {
	capacity := common.GetEnvOrDefault("SUBSCRIPTION_PLAN_CACHE_CAP", 5000)
	if capacity <= 0 {
		capacity = 5000
	}
	return capacity
}

func subscriptionPlanInfoCacheCapacity() int {
	capacity := common.GetEnvOrDefault("SUBSCRIPTION_PLAN_INFO_CACHE_CAP", 10000)
	if capacity <= 0 {
		capacity = 10000
	}
	return capacity
}

func getSubscriptionPlanCache() *cachex.HybridCache[SubscriptionPlan] {
	subscriptionPlanCacheOnce.Do(func() {
		ttl := subscriptionPlanCacheTTL()
		subscriptionPlanCache = cachex.NewHybridCache[SubscriptionPlan](cachex.HybridCacheConfig[SubscriptionPlan]{
			Namespace: cachex.Namespace(subscriptionPlanCacheNamespace),
			Redis:     common.RDB,
			RedisEnabled: func() bool {
				return common.RedisEnabled && common.RDB != nil
			},
			RedisCodec: cachex.JSONCodec[SubscriptionPlan]{},
			Memory: func() *hot.HotCache[string, SubscriptionPlan] {
				return hot.NewHotCache[string, SubscriptionPlan](hot.LRU, subscriptionPlanCacheCapacity()).
					WithTTL(ttl).
					WithJanitor().
					Build()
			},
		})
	})
	return subscriptionPlanCache
}

func getSubscriptionPlanInfoCache() *cachex.HybridCache[SubscriptionPlanInfo] {
	subscriptionPlanInfoCacheOnce.Do(func() {
		ttl := subscriptionPlanInfoCacheTTL()
		subscriptionPlanInfoCache = cachex.NewHybridCache[SubscriptionPlanInfo](cachex.HybridCacheConfig[SubscriptionPlanInfo]{
			Namespace: cachex.Namespace(subscriptionPlanInfoCacheNamespace),
			Redis:     common.RDB,
			RedisEnabled: func() bool {
				return common.RedisEnabled && common.RDB != nil
			},
			RedisCodec: cachex.JSONCodec[SubscriptionPlanInfo]{},
			Memory: func() *hot.HotCache[string, SubscriptionPlanInfo] {
				return hot.NewHotCache[string, SubscriptionPlanInfo](hot.LRU, subscriptionPlanInfoCacheCapacity()).
					WithTTL(ttl).
					WithJanitor().
					Build()
			},
		})
	})
	return subscriptionPlanInfoCache
}

func subscriptionPlanCacheKey(id int) string {
	if id <= 0 {
		return ""
	}
	return strconv.Itoa(id)
}

func InvalidateSubscriptionPlanCache(planId int) {
	if planId <= 0 {
		return
	}
	cache := getSubscriptionPlanCache()
	_, _ = cache.DeleteMany([]string{subscriptionPlanCacheKey(planId)})
	infoCache := getSubscriptionPlanInfoCache()
	_ = infoCache.Purge()
	PurgeAllSubscriptionGroupCaches()
}

// Subscription plan
type SubscriptionPlan struct {
	Id int `json:"id"`

	Title    string `json:"title" gorm:"type:varchar(128);not null"`
	Subtitle string `json:"subtitle" gorm:"type:varchar(255);default:''"`

	// Display money amount (mirrors primary billing option for backwards compatibility)
	PriceAmount float64 `json:"price_amount" gorm:"type:decimal(10,6);not null;default:0"`
	Currency    string  `json:"currency" gorm:"type:varchar(8);not null;default:'USD'"`

	DurationUnit  string `json:"duration_unit" gorm:"type:varchar(16);not null;default:'month'"`
	DurationValue int    `json:"duration_value" gorm:"type:int;not null;default:1"`
	CustomSeconds int64  `json:"custom_seconds" gorm:"type:bigint;not null;default:0"`

	Enabled   bool `json:"enabled" gorm:"default:true"`
	SortOrder int  `json:"sort_order" gorm:"type:int;default:0"`

	AllowBalancePay *bool `json:"allow_balance_pay"`

	StripePriceId string `json:"stripe_price_id" gorm:"type:varchar(128);default:''"`

	// Max lifetime purchases per user (0 = unlimited)
	MaxPurchasePerUser int `json:"max_purchase_per_user" gorm:"type:int;default:0"`
	// Max active + scheduled subscriptions per user at the same time (0 = unlimited)
	MaxActivePerUser int `json:"max_active_per_user" gorm:"column:max_active_per_user;type:int;default:0"`
	// Repurchase behavior: "extend" (queue after current end_time) or "stack" (parallel)
	StackMode string `json:"stack_mode" gorm:"column:stack_mode;type:varchar(16);default:'extend'"`

	// Multi-duration purchasable SKUs (JSON-backed)
	BillingOptionsJSON string                      `json:"-" gorm:"column:billing_options;type:text"`
	BillingOptions     []SubscriptionBillingOption `json:"billing_options" gorm:"-"`

	// Multi-window quota limits (JSON-backed; all rules apply concurrently)
	BillingUnit      string                        `json:"billing_unit" gorm:"type:varchar(16);not null;default:'quota'"`
	QuotaWindowsJSON string                        `json:"-" gorm:"column:quota_windows;type:text"`
	QuotaWindows     []SubscriptionQuotaWindowRule `json:"quota_windows" gorm:"-"`

	// Scope: allowed routing groups (empty = unrestricted) and optional group access grant
	AllowedGroupsJSON string   `json:"-" gorm:"column:allowed_groups;type:text"`
	AllowedGroups     []string `json:"allowed_groups" gorm:"-"`
	GrantGroupAccess  *bool    `json:"grant_group_access" gorm:"column:grant_group_access"`

	// Scope: model restrictions (all / allowlist / denylist) + optional model type filter
	ModelScopeMode        string   `json:"model_scope_mode" gorm:"column:model_scope_mode;type:varchar(16);default:'all'"`
	ModelRulesJSON        string   `json:"-" gorm:"column:model_rules;type:text"`
	ModelRules            []string `json:"model_rules" gorm:"-"`
	AllowedModelTypesJSON string   `json:"-" gorm:"column:allowed_model_types;type:text"`
	AllowedModelTypes     []string `json:"allowed_model_types" gorm:"-"`

	// Optional anti-abuse limits within this plan (0 = unlimited)
	MaxConcurrency int `json:"max_concurrency" gorm:"column:max_concurrency;type:int;default:0"`
	RpmLimit       int `json:"rpm_limit" gorm:"column:rpm_limit;type:int;default:0"`

	// Legacy user-group mutation hooks (optional advanced compatibility)
	UpgradeGroup   string `json:"upgrade_group" gorm:"type:varchar(64);default:''"`
	DowngradeGroup string `json:"downgrade_group" gorm:"type:varchar(64);default:''"`

	// Legacy single-bucket mirror fields
	TotalAmount             int64  `json:"total_amount" gorm:"type:bigint;not null;default:0"`
	QuotaResetPeriod        string `json:"quota_reset_period" gorm:"type:varchar(16);default:'never'"`
	QuotaResetCustomSeconds int64  `json:"quota_reset_custom_seconds" gorm:"type:bigint;default:0"`

	CreatedAt int64 `json:"created_at" gorm:"bigint"`
	UpdatedAt int64 `json:"updated_at" gorm:"bigint"`
}

func (p *SubscriptionPlan) BeforeCreate(tx *gorm.DB) error {
	now := common.GetTimestamp()
	p.CreatedAt = now
	p.UpdatedAt = now
	return p.SyncJSONFields()
}

func (p *SubscriptionPlan) BeforeUpdate(tx *gorm.DB) error {
	p.UpdatedAt = common.GetTimestamp()
	return p.SyncJSONFields()
}

func (p *SubscriptionPlan) AfterFind(tx *gorm.DB) error {
	p.Hydrate()
	return nil
}

func (p *SubscriptionPlan) NormalizeDefaults() {
	if p.BillingUnit == "" {
		p.BillingUnit = SubscriptionUnitQuota
	}
	if p.AllowBalancePay == nil {
		p.AllowBalancePay = common.GetPointer(true)
	}
	if p.GrantGroupAccess == nil {
		p.GrantGroupAccess = common.GetPointer(true)
	}
	p.ModelScopeMode = NormalizeSubscriptionModelScopeMode(p.ModelScopeMode)
	p.StackMode = NormalizeSubscriptionStackMode(p.StackMode)
}

// Subscription order (payment -> webhook -> create UserSubscription)
type SubscriptionOrder struct {
	Id     int     `json:"id"`
	UserId int     `json:"user_id" gorm:"index"`
	PlanId int     `json:"plan_id" gorm:"index"`
	Money  float64 `json:"money"`

	BillingOptionKey   string `json:"billing_option_key" gorm:"type:varchar(64);default:''"`
	BillingOptionLabel string `json:"billing_option_label" gorm:"type:varchar(64);default:''"`
	DurationUnit       string `json:"duration_unit" gorm:"type:varchar(16);default:''"`
	DurationValue      int    `json:"duration_value" gorm:"type:int;default:0"`
	CustomSeconds      int64  `json:"custom_seconds" gorm:"type:bigint;default:0"`

	TradeNo         string `json:"trade_no" gorm:"unique;type:varchar(255);index"`
	PaymentMethod   string `json:"payment_method" gorm:"type:varchar(50)"`
	PaymentProvider string `json:"payment_provider" gorm:"type:varchar(50);default:''"`
	Status          string `json:"status"`
	CreateTime      int64  `json:"create_time"`
	CompleteTime    int64  `json:"complete_time"`

	ProviderPayload string `json:"provider_payload" gorm:"type:text"`
	ReviewReason    string `json:"-" gorm:"type:text"`
	// External payments can complete after the seller edits a pack's limits.
	MeterWindowsJSON string `json:"-" gorm:"type:text"`

	// Bind a payment to exactly one entitlement, even for repeat purchases.
	UserSubscriptionId int     `json:"user_subscription_id" gorm:"index;not null;default:0"`
	PaidQuota          int     `json:"-" gorm:"not null;default:0"`
	QuotaPerUnit       float64 `json:"-"`
	EpayUnitPrice      float64 `json:"-"`
	EpayMerchant       string  `json:"-" gorm:"type:varchar(64)"`
	// Keep the historical usage baseline and reviewer alongside the payment.
	ReviewedBy    int   `json:"-" gorm:"not null;default:0"`
	ReviewedAt    int64 `json:"-" gorm:"not null;default:0"`
	ReviewedUsage int64 `json:"-" gorm:"type:bigint;not null;default:0"`
	// Balance refunds are local and committed with the wallet update.
	BalanceRefundQuota int   `json:"-" gorm:"not null;default:0"`
	TransferredQuota   int   `json:"-" gorm:"not null;default:0"`
	RefundedAt         int64 `json:"-" gorm:"not null;default:0"`
	RefundedBy         int   `json:"-" gorm:"not null;default:0"`
}

func (o *SubscriptionOrder) Insert() error {
	if o.CreateTime == 0 {
		o.CreateTime = common.GetTimestamp()
	}
	return DB.Create(o).Error
}

func (o *SubscriptionOrder) Update() error {
	return DB.Save(o).Error
}

func GetSubscriptionOrderByTradeNo(tradeNo string) *SubscriptionOrder {
	if tradeNo == "" {
		return nil
	}
	var order SubscriptionOrder
	if err := DB.Where("trade_no = ?", tradeNo).First(&order).Error; err != nil {
		return nil
	}
	return &order
}

// User subscription instance
type UserSubscription struct {
	Id     int `json:"id"`
	UserId int `json:"user_id" gorm:"index;index:idx_user_sub_active,priority:1"`
	PlanId int `json:"plan_id" gorm:"index"`

	BillingOptionKey   string `json:"billing_option_key" gorm:"type:varchar(64);default:''"`
	BillingOptionLabel string `json:"billing_option_label" gorm:"type:varchar(64);default:''"`

	// Amounts, lifetime usage and window limits are in the unit sold at checkout.
	BillingUnit string `json:"billing_unit" gorm:"type:varchar(16);not null;default:'quota'"`
	// Fixed at issuance, unaffected by renewals, resets or later plan edits.
	PurchasedUnits int64 `json:"purchased_units,omitempty" gorm:"type:bigint;not null;default:0"`
	// Value only settled usage in referral consumption reports. This is
	// independent of the commission already earned at checkout.
	PaidQuota    int   `json:"-" gorm:"not null;default:0"`
	SettledUnits int64 `json:"-" gorm:"type:bigint;not null;default:0"`
	AmountTotal  int64 `json:"amount_total" gorm:"type:bigint;not null;default:0"`
	AmountUsed   int64 `json:"amount_used" gorm:"type:bigint;not null;default:0"`

	// Include closed cycles. Legacy rows without complete history remain
	// distinguishable from a new subscription with zero usage.
	LifetimeUsed int64 `json:"lifetime_used" gorm:"type:bigint;not null;default:0"`
	UsageTracked bool  `json:"usage_tracked" gorm:"not null;default:false"`
	UsageCycle   int64 `json:"-" gorm:"type:bigint;not null;default:0"`

	StartTime int64  `json:"start_time" gorm:"bigint;index"`
	EndTime   int64  `json:"end_time" gorm:"bigint;index;index:idx_user_sub_active,priority:3"`
	Status    string `json:"status" gorm:"type:varchar(32);index;index:idx_user_sub_active,priority:2"` // active/scheduled/expired/cancelled/refund_pending/refunded

	Source string `json:"source" gorm:"type:varchar(32);default:'order'"` // order/balance/admin

	LastResetTime int64 `json:"last_reset_time" gorm:"type:bigint;default:0"`
	NextResetTime int64 `json:"next_reset_time" gorm:"type:bigint;default:0;index"`

	// Snapshotted scope and limits copied from the plan at purchase time
	AllowedGroupsJSON     string   `json:"-" gorm:"column:allowed_groups;type:text"`
	AllowedGroups         []string `json:"allowed_groups,omitempty" gorm:"-"`
	GrantGroupAccess      bool     `json:"grant_group_access" gorm:"column:grant_group_access"`
	ModelScopeMode        string   `json:"model_scope_mode" gorm:"column:model_scope_mode;type:varchar(16);default:'all'"`
	ModelRulesJSON        string   `json:"-" gorm:"column:model_rules;type:text"`
	ModelRules            []string `json:"model_rules,omitempty" gorm:"-"`
	AllowedModelTypesJSON string   `json:"-" gorm:"column:allowed_model_types;type:text"`
	AllowedModelTypes     []string `json:"allowed_model_types,omitempty" gorm:"-"`
	MaxConcurrency        int      `json:"max_concurrency" gorm:"column:max_concurrency;type:int;default:0"`
	RpmLimit              int      `json:"rpm_limit" gorm:"column:rpm_limit;type:int;default:0"`

	UpgradeGroup  string `json:"upgrade_group" gorm:"type:varchar(64);default:''"`
	PrevUserGroup string `json:"prev_user_group" gorm:"type:varchar(64);default:''"`

	// Downgrade target group on expiry (snapshot from plan; empty = revert to PrevUserGroup)
	DowngradeGroup string `json:"downgrade_group" gorm:"type:varchar(64);default:''"`

	// Live multi-window state populated for API responses
	Windows []UserSubscriptionWindow `json:"windows,omitempty" gorm:"-"`

	CreatedAt int64 `json:"created_at" gorm:"bigint"`
	UpdatedAt int64 `json:"updated_at" gorm:"bigint"`
}

func (s *UserSubscription) BeforeCreate(tx *gorm.DB) error {
	now := common.GetTimestamp()
	s.CreatedAt = now
	s.UpdatedAt = now
	s.UsageTracked = true
	s.LifetimeUsed = max(s.LifetimeUsed, s.AmountUsed)
	s.SyncJSONFields()
	return nil
}

func (s *UserSubscription) BeforeUpdate(tx *gorm.DB) error {
	s.UpdatedAt = common.GetTimestamp()
	s.SyncJSONFields()
	return nil
}

func (s *UserSubscription) AfterFind(tx *gorm.DB) error {
	s.Hydrate()
	return nil
}

type SubscriptionSummary struct {
	Subscription *UserSubscription `json:"subscription"`
	PlanTitle    string            `json:"plan_title,omitempty"`
}

type SubscriptionResetResult struct {
	PlanId           int    `json:"plan_id"`
	MatchedCount     int    `json:"matched_count"`
	ResetCount       int    `json:"reset_count"`
	UserCount        int    `json:"user_count"`
	AdvanceResetTime bool   `json:"advance_reset_time"`
	PlanTitle        string `json:"-"`
	AffectedUserIds  []int  `json:"-"`
}

func calcPlanEndTime(start time.Time, plan *SubscriptionPlan) (int64, error) {
	if plan == nil {
		return 0, errors.New("plan is nil")
	}
	if plan.DurationValue <= 0 && plan.DurationUnit != SubscriptionDurationCustom {
		return 0, errors.New("duration_value must be > 0")
	}
	switch plan.DurationUnit {
	case SubscriptionDurationYear:
		return start.AddDate(plan.DurationValue, 0, 0).Unix(), nil
	case SubscriptionDurationMonth:
		return start.AddDate(0, plan.DurationValue, 0).Unix(), nil
	case SubscriptionDurationDay:
		return start.Add(time.Duration(plan.DurationValue) * 24 * time.Hour).Unix(), nil
	case SubscriptionDurationHour:
		return start.Add(time.Duration(plan.DurationValue) * time.Hour).Unix(), nil
	case SubscriptionDurationCustom:
		if plan.CustomSeconds <= 0 {
			return 0, errors.New("custom_seconds must be > 0")
		}
		return start.Add(time.Duration(plan.CustomSeconds) * time.Second).Unix(), nil
	default:
		return 0, fmt.Errorf("invalid duration_unit: %s", plan.DurationUnit)
	}
}

func NormalizeResetPeriod(period string) string {
	switch strings.TrimSpace(period) {
	case SubscriptionResetDaily, SubscriptionResetWeekly, SubscriptionResetMonthly, SubscriptionResetCustom:
		return strings.TrimSpace(period)
	default:
		return SubscriptionResetNever
	}
}

func calcNextResetTime(base time.Time, plan *SubscriptionPlan, endUnix int64) int64 {
	if plan == nil {
		return 0
	}
	period := NormalizeResetPeriod(plan.QuotaResetPeriod)
	if period == SubscriptionResetNever {
		return 0
	}
	var next time.Time
	switch period {
	case SubscriptionResetDaily:
		next = time.Date(base.Year(), base.Month(), base.Day(), 0, 0, 0, 0, base.Location()).
			AddDate(0, 0, 1)
	case SubscriptionResetWeekly:
		// Align to next Monday 00:00
		weekday := int(base.Weekday()) // Sunday=0
		// Convert to Monday=1..Sunday=7
		if weekday == 0 {
			weekday = 7
		}
		daysUntil := 8 - weekday
		next = time.Date(base.Year(), base.Month(), base.Day(), 0, 0, 0, 0, base.Location()).
			AddDate(0, 0, daysUntil)
	case SubscriptionResetMonthly:
		// Align to first day of next month 00:00
		next = time.Date(base.Year(), base.Month(), 1, 0, 0, 0, 0, base.Location()).
			AddDate(0, 1, 0)
	case SubscriptionResetCustom:
		if plan.QuotaResetCustomSeconds <= 0 {
			return 0
		}
		next = base.Add(time.Duration(plan.QuotaResetCustomSeconds) * time.Second)
	default:
		return 0
	}
	if endUnix > 0 && next.Unix() > endUnix {
		return 0
	}
	return next.Unix()
}

func GetSubscriptionPlanById(id int) (*SubscriptionPlan, error) {
	return getSubscriptionPlanByIdTx(nil, id)
}

func getSubscriptionPlanByIdTx(tx *gorm.DB, id int) (*SubscriptionPlan, error) {
	if id <= 0 {
		return nil, errors.New("invalid plan id")
	}
	key := subscriptionPlanCacheKey(id)
	if key != "" {
		if cached, found, err := getSubscriptionPlanCache().Get(key); err == nil && found {
			cached.NormalizeDefaults()
			return &cached, nil
		}
	}
	var plan SubscriptionPlan
	query := DB
	if tx != nil {
		query = tx
	}
	if err := query.Where("id = ?", id).First(&plan).Error; err != nil {
		return nil, err
	}
	plan.NormalizeDefaults()
	_ = getSubscriptionPlanCache().SetWithTTL(key, plan, subscriptionPlanCacheTTL())
	return &plan, nil
}

func CountUserSubscriptionsByPlan(userId int, planId int) (int64, error) {
	if userId <= 0 || planId <= 0 {
		return 0, errors.New("invalid userId or planId")
	}
	var count int64
	if err := DB.Model(&UserSubscription{}).
		Where("user_id = ? AND plan_id = ?", userId, planId).
		Count(&count).Error; err != nil {
		return 0, err
	}
	return count, nil
}

func getUserGroupByIdTx(tx *gorm.DB, userId int) (string, error) {
	if userId <= 0 {
		return "", errors.New("invalid userId")
	}
	if tx == nil {
		tx = DB
	}
	var group string
	if err := tx.Model(&User{}).Where("id = ?", userId).Select(commonGroupCol).Find(&group).Error; err != nil {
		return "", err
	}
	return group, nil
}

func downgradeUserGroupForSubscriptionTx(tx *gorm.DB, sub *UserSubscription, now int64) (string, error) {
	if tx == nil || sub == nil {
		return "", errors.New("invalid downgrade args")
	}
	if sub.Status == SubscriptionStatusScheduled {
		return "", nil
	}
	downgradeGroup := strings.TrimSpace(sub.DowngradeGroup)
	upgradeGroup := strings.TrimSpace(sub.UpgradeGroup)
	// Nothing to do if neither an explicit downgrade target nor an upgrade snapshot exists.
	if downgradeGroup == "" && upgradeGroup == "" {
		return "", nil
	}
	currentGroup, err := getUserGroupByIdTx(tx, sub.UserId)
	if err != nil {
		return "", err
	}
	// If another active upgraded subscription exists, keep the current group.
	var activeSub UserSubscription
	activeQuery := tx.Where("user_id = ? AND status = ? AND end_time > ? AND id <> ? AND upgrade_group <> ''",
		sub.UserId, "active", now, sub.Id).
		Order("end_time desc, id desc").
		Limit(1).
		Find(&activeSub)
	if activeQuery.Error != nil {
		return "", activeQuery.Error
	}
	if activeQuery.RowsAffected > 0 {
		return "", nil
	}
	// Determine the downgrade target: an explicit downgrade group takes precedence,
	// otherwise revert to the group held before purchase (legacy behavior).
	target := downgradeGroup
	if target == "" {
		// Legacy behavior: only revert when the subscription actually elevated the user.
		if currentGroup != upgradeGroup {
			return "", nil
		}
		target = strings.TrimSpace(sub.PrevUserGroup)
	}
	if target == "" || target == currentGroup {
		return "", nil
	}
	if err := tx.Model(&User{}).Where("id = ?", sub.UserId).
		Update("group", target).Error; err != nil {
		return "", err
	}
	return target, nil
}

func CountActiveUserSubscriptionsByPlan(userId int, planId int) (int64, error) {
	if userId <= 0 || planId <= 0 {
		return 0, errors.New("invalid userId or planId")
	}
	now := GetDBTimestamp()
	var count int64
	if err := DB.Model(&UserSubscription{}).
		Where("user_id = ? AND plan_id = ? AND status IN ? AND end_time > ?",
			userId, planId, []string{SubscriptionStatusActive, SubscriptionStatusScheduled}, now).
		Count(&count).Error; err != nil {
		return 0, err
	}
	return count, nil
}

func CheckUserPlanPurchaseLimitsTx(tx *gorm.DB, userId int, plan *SubscriptionPlan, now int64) error {
	return checkPurchaseLimitsTx(tx, userId, plan, now, false)
}

func checkPurchaseLimitsTx(tx *gorm.DB, userId int, plan *SubscriptionPlan, now int64, includePending bool) error {
	if tx == nil || plan == nil || userId <= 0 {
		return errors.New("invalid purchase limit check args")
	}
	var pending int64
	if includePending && (plan.MaxPurchasePerUser > 0 || plan.MaxActivePerUser > 0) {
		if err := tx.Model(&SubscriptionOrder{}).
			Where("user_id = ? AND plan_id = ? AND status = ? AND create_time > ?", userId, plan.Id, common.TopUpStatusPending, now-int64(subscriptionCheckoutHold/time.Second)).
			Count(&pending).Error; err != nil {
			return err
		}
	}
	// Use current locking reads even when the transaction has an older
	// repeatable-read snapshot from the order or plan lookup.
	if plan.MaxPurchasePerUser > 0 {
		var ids []int
		if err := lockForUpdate(tx).Model(&UserSubscription{}).
			Where("user_id = ? AND plan_id = ?", userId, plan.Id).
			Limit(plan.MaxPurchasePerUser).Pluck("id", &ids).Error; err != nil {
			return err
		}
		if int64(len(ids))+pending >= int64(plan.MaxPurchasePerUser) {
			return errPurchaseLimit
		}
	}
	if plan.MaxActivePerUser > 0 {
		var ids []int
		if err := lockForUpdate(tx).Model(&UserSubscription{}).
			Where("user_id = ? AND plan_id = ? AND status IN ? AND end_time > ?",
				userId, plan.Id, []string{SubscriptionStatusActive, SubscriptionStatusScheduled}, now).
			Limit(plan.MaxActivePerUser).Pluck("id", &ids).Error; err != nil {
			return err
		}
		if int64(len(ids))+pending >= int64(plan.MaxActivePerUser) {
			return errActiveLimit
		}
	}
	return nil
}

func CreateUserSubscriptionFromPlanTx(tx *gorm.DB, userId int, plan *SubscriptionPlan, source string) (*UserSubscription, error) {
	return CreateUserSubscriptionFromPlanWithOptionTx(tx, userId, plan, nil, source)
}

func CreateUserSubscriptionFromPlanWithOptionTx(tx *gorm.DB, userId int, plan *SubscriptionPlan, option *SubscriptionBillingOption, source string) (*UserSubscription, error) {
	if tx == nil {
		return nil, errors.New("tx is nil")
	}
	if plan == nil || plan.Id == 0 {
		return nil, errors.New("invalid plan")
	}
	if userId <= 0 {
		return nil, errors.New("invalid user id")
	}
	plan.NormalizeDefaults()
	if err := lockForUpdate(tx).Select("id").First(&User{}, userId).Error; err != nil {
		return nil, err
	}
	if err := plan.verifyPurchaseUnit(tx); err != nil {
		return nil, err
	}
	nowUnix := GetDBTimestampTx(tx)
	if err := checkPurchaseLimitsTx(tx, userId, plan, nowUnix, source != "order"); err != nil {
		return nil, err
	}

	// Determine duration from option or plan fallback
	durUnit := plan.DurationUnit
	durValue := plan.DurationValue
	customSeconds := plan.CustomSeconds
	optionKey := ""
	optionLabel := ""
	if option != nil {
		optionKey = strings.TrimSpace(option.Key)
		optionLabel = strings.TrimSpace(option.Label)
		if strings.TrimSpace(option.DurationUnit) != "" {
			durUnit = option.DurationUnit
			durValue = option.DurationValue
			customSeconds = option.CustomSeconds
		}
	}

	// Determine start time and status: "extend" queues after the latest active/scheduled end_time of the same plan.
	startUnix := nowUnix
	status := SubscriptionStatusActive
	upgradeGroup := strings.TrimSpace(plan.UpgradeGroup)
	prevGroup := ""
	if NormalizeSubscriptionStackMode(plan.StackMode) == SubscriptionStackModeExtend {
		var latest UserSubscription
		q := lockForUpdate(tx).
			Where("user_id = ? AND plan_id = ? AND status IN ? AND end_time > ?",
				userId, plan.Id, []string{SubscriptionStatusActive, SubscriptionStatusScheduled}, nowUnix).
			Order("end_time desc, id desc").
			Limit(1).
			Find(&latest)
		if q.Error != nil {
			return nil, q.Error
		}
		if q.RowsAffected > 0 && latest.EndTime > nowUnix {
			startUnix = latest.EndTime
			status = SubscriptionStatusScheduled
			// Retain the origin even if an entire queued term elapses offline.
			if upgradeGroup != "" && latest.UpgradeGroup == upgradeGroup {
				prevGroup = latest.PrevUserGroup
			}
		}
	}

	startTime := time.Unix(startUnix, 0)
	endUnix, err := CalcDurationEndTime(startTime, durUnit, durValue, customSeconds)
	if err != nil {
		return nil, err
	}
	nextReset := calcNextResetTime(startTime, plan, endUnix)
	lastReset := int64(0)
	if nextReset > 0 {
		lastReset = startUnix
	}
	// Only mutate legacy user.group immediately when the subscription activates immediately.
	if status == SubscriptionStatusActive && upgradeGroup != "" {
		currentGroup, err := getUserGroupByIdTx(tx, userId)
		if err != nil {
			return nil, err
		}
		if currentGroup != upgradeGroup {
			prevGroup = currentGroup
			if err := tx.Model(&User{}).Where("id = ?", userId).
				Update("group", upgradeGroup).Error; err != nil {
				return nil, err
			}
		}
	}
	grantGroupAccess := true
	if plan.GrantGroupAccess != nil {
		grantGroupAccess = *plan.GrantGroupAccess
	}
	sub := &UserSubscription{
		UserId:             userId,
		PlanId:             plan.Id,
		BillingOptionKey:   optionKey,
		BillingOptionLabel: optionLabel,
		BillingUnit:        plan.BillingUnit,
		AmountTotal:        plan.TotalAmount,
		AmountUsed:         0,
		StartTime:          startUnix,
		EndTime:            endUnix,
		Status:             status,
		Source:             source,
		LastResetTime:      lastReset,
		NextResetTime:      nextReset,
		AllowedGroups:      append([]string(nil), plan.AllowedGroups...),
		GrantGroupAccess:   grantGroupAccess,
		ModelScopeMode:     NormalizeSubscriptionModelScopeMode(plan.ModelScopeMode),
		ModelRules:         append([]string(nil), plan.ModelRules...),
		AllowedModelTypes:  append([]string(nil), plan.AllowedModelTypes...),
		MaxConcurrency:     plan.MaxConcurrency,
		RpmLimit:           plan.RpmLimit,
		UpgradeGroup:       upgradeGroup,
		PrevUserGroup:      prevGroup,
		DowngradeGroup:     strings.TrimSpace(plan.DowngradeGroup),
		CreatedAt:          common.GetTimestamp(),
		UpdatedAt:          common.GetTimestamp(),
	}
	// Amount plans may be unlimited. Preserve nominal usage for those plans.
	sub.PurchasedUnits, err = purchasedSubscriptionUnits(plan.EffectiveQuotaWindows(), startUnix, endUnix)
	if err != nil && plan.BillingUnit != SubscriptionUnitQuota {
		return nil, err
	}
	if err := tx.Create(sub).Error; err != nil {
		return nil, err
	}
	windows, err := InitSubscriptionWindowsTx(tx, sub, plan, startUnix)
	if err != nil {
		return nil, err
	}
	if len(windows) > 0 {
		SyncSubscriptionLegacyMirror(sub, windows)
		if err := tx.Save(sub).Error; err != nil {
			return nil, err
		}
		sub.Windows = windows
	}
	return sub, nil
}

// CompleteSubscriptionOrder is the legacy, trusted order path. Provider callbacks
// must use CompleteStripeSubscriptionOrder or CompleteEpaySubscriptionOrder.
// expectedPaymentProvider guards against cross-gateway callback attacks (empty skips the check).
// actualPaymentMethod updates the order's PaymentMethod to reflect the real payment type used (empty skips update).
func CompleteSubscriptionOrder(tradeNo string, providerPayload string, expectedPaymentProvider string, actualPaymentMethod string) error {
	return completeSubscriptionOrder(tradeNo, providerPayload, expectedPaymentProvider, actualPaymentMethod, nil)
}

func completeSubscriptionOrder(tradeNo, providerPayload, expectedPaymentProvider, actualPaymentMethod string, payment *subscriptionPayment) error {
	if tradeNo == "" {
		return errors.New("tradeNo is empty")
	}
	refCol := "`trade_no`"
	if common.UsingMainDatabase(common.DatabaseTypePostgreSQL) {
		refCol = `"trade_no"`
	}
	var logUserId int
	var logPlanTitle string
	var logMoney float64
	var logPaymentMethod string
	var upgradeGroup string
	var reviewReason error
	err := DB.Transaction(func(tx *gorm.DB) error {
		var order SubscriptionOrder
		if err := lockForUpdate(tx).Where(refCol+" = ?", tradeNo).First(&order).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrSubscriptionOrderNotFound
			}
			return err
		}
		if expectedPaymentProvider != "" && order.PaymentProvider != expectedPaymentProvider {
			return ErrPaymentMethodMismatch
		}
		if order.Status == common.TopUpStatusSuccess {
			return nil
		}
		if order.Status == SubscriptionOrderPaymentReview {
			return ErrSubscriptionPaymentReview
		}
		if order.Status != common.TopUpStatusPending && !(order.Status == common.TopUpStatusExpired && payment != nil) {
			return ErrSubscriptionOrderStatusInvalid
		}
		if payment != nil && order.PaymentProvider == PaymentProviderStripe {
			if err := order.CheckStripeAmount(payment.money, payment.currency); err != nil {
				reviewReason = err
				return order.flagPaymentReview(tx, providerPayload, err)
			}
		} else if payment != nil {
			if err := payment.verify(&order); err != nil {
				return err
			}
		} else if order.EpayMerchant != "" {
			return errors.New("缺少已验证的易支付回调")
		} else if order.PaymentProvider == PaymentProviderStripe && order.BillingOptionKey != "" {
			return errors.New("缺少已验证的 Stripe 回调")
		}
		if order.Status == common.TopUpStatusExpired {
			reviewReason = errors.New("已过期订单收到付款")
			return order.flagPaymentReview(tx, providerPayload, reviewReason)
		}
		plan, err := getSubscriptionPlanByIdTx(tx, order.PlanId)
		if errors.Is(err, gorm.ErrRecordNotFound) {
			reviewReason = errors.New("已付款订单对应的套餐不存在")
			return order.flagPaymentReview(tx, providerPayload, reviewReason)
		}
		if err != nil {
			return err
		}
		if order.MeterWindowsJSON != "" {
			plan.QuotaWindows = unmarshalJSONString[SubscriptionQuotaWindowRule](order.MeterWindowsJSON)
			if plan.BillingUnit == SubscriptionUnitQuota || len(plan.QuotaWindows) == 0 {
				reviewReason = errors.New("订单原始套餐用量无法核对")
				return order.flagPaymentReview(tx, providerPayload, reviewReason)
			}
		}
		upgradeGroup = strings.TrimSpace(plan.UpgradeGroup)
		var orderOption *SubscriptionBillingOption
		if order.DurationUnit != "" {
			orderOption = &SubscriptionBillingOption{
				Key:           order.BillingOptionKey,
				Label:         order.BillingOptionLabel,
				DurationUnit:  order.DurationUnit,
				DurationValue: order.DurationValue,
				CustomSeconds: order.CustomSeconds,
			}
		} else if order.BillingOptionKey != "" {
			orderOption, err = plan.ResolveBillingOption(order.BillingOptionKey)
			if err != nil {
				reviewReason = err
				return order.flagPaymentReview(tx, providerPayload, err)
			}
		}
		sub, err := CreateUserSubscriptionFromPlanWithOptionTx(tx, order.UserId, plan, orderOption, "order")
		if errors.Is(err, errPurchaseLimit) || errors.Is(err, errActiveLimit) {
			reviewReason = err
			return order.flagPaymentReview(tx, providerPayload, err)
		}
		if err != nil {
			return err
		}
		if sub.Status != SubscriptionStatusActive {
			upgradeGroup = ""
		}
		order.UserSubscriptionId = sub.Id
		// A pre-upgrade checkout can still receive its callback after rollout.
		// It lacks the checkout price snapshot, so it needs the same review.
		if order.PaymentProvider == PaymentProviderEpay && order.EpayMerchant == "" {
			if err := tx.Model(sub).Update("usage_tracked", false).Error; err != nil {
				return err
			}
		}
		if actualPaymentMethod != "" && order.PaymentMethod != actualPaymentMethod {
			order.PaymentMethod = actualPaymentMethod
		}
		topUp, err := upsertSubscriptionTopUpTx(tx, &order)
		if err != nil {
			return err
		}
		if payment != nil && order.PaymentProvider == PaymentProviderEpay && order.EpayMerchant != "" {
			if err := payment.snapshot(tx, &order, topUp); err != nil {
				return err
			}
		}
		if payment != nil && order.PaymentProvider == PaymentProviderStripe && positiveFinite(order.QuotaPerUnit) {
			// CheckStripeAmount already verified this exact USD payment.
			order.PaidQuota, err = subscriptionPaidQuota(decimal.NewFromFloat(order.Money), 1, order.QuotaPerUnit)
			if err != nil {
				return err
			}
			topUp.CreditedQuota = order.PaidQuota
			if err := tx.Save(topUp).Error; err != nil {
				return err
			}
		}
		order.Status = common.TopUpStatusSuccess
		order.CompleteTime = common.GetTimestamp()
		if providerPayload != "" {
			order.ProviderPayload = providerPayload
		}
		if err := tx.Save(&order).Error; err != nil {
			return err
		}
		// External subscription payments participate in referral commission based on USD value.
		// Epay order.Money is CNY (plan USD * Price); overseas gateways store USD.
		// Balance-paid subscriptions use a separate path and must never commission here.
		if topUp != nil &&
			order.PaymentMethod != PaymentMethodBalance &&
			order.PaymentProvider != PaymentProviderBalance &&
			order.Money > 0 {
			rechargeQuota := order.PaidQuota
			if rechargeQuota == 0 {
				usd, usdErr := referralSubscriptionMoneyUSD(order.Money, order.PaymentProvider, order.PaymentMethod)
				if usdErr != nil {
					return usdErr
				}
				var quotaErr error
				rechargeQuota, quotaErr = topUpQuotaFromDecimal(usd.Mul(decimal.NewFromFloat(common.QuotaPerUnit)))
				if quotaErr != nil {
					return quotaErr
				}
			}
			if err := createReferralCommissionTx(tx, topUp, rechargeQuota); err != nil {
				return err
			}
		}
		if order.PaidQuota > 0 {
			if err := tx.Model(sub).UpdateColumn("paid_quota", order.PaidQuota).Error; err != nil {
				return err
			}
		}
		logUserId = order.UserId
		logPlanTitle = plan.Title
		logMoney = order.Money
		logPaymentMethod = order.PaymentMethod
		return nil
	})
	if err != nil {
		return err
	}
	if reviewReason != nil {
		common.SysError(fmt.Sprintf("订阅付款待核对 trade_no=%s reason=%s", tradeNo, reviewReason))
		return fmt.Errorf("%w: %s (%s)", ErrSubscriptionPaymentReview, tradeNo, reviewReason)
	}
	if upgradeGroup != "" && logUserId > 0 {
		_ = UpdateUserGroupCache(logUserId, upgradeGroup)
	}
	if logUserId > 0 {
		InvalidateUserSubscriptionGroupCache(logUserId)
		msg := fmt.Sprintf("订阅购买成功，套餐: %s，支付金额: %.2f，支付方式: %s", logPlanTitle, logMoney, logPaymentMethod)
		RecordLog(logUserId, LogTypeTopup, msg)
	}
	return nil
}

func upsertSubscriptionTopUpTx(tx *gorm.DB, order *SubscriptionOrder) (*TopUp, error) {
	if tx == nil || order == nil {
		return nil, errors.New("invalid subscription order")
	}
	now := common.GetTimestamp()
	var topup TopUp
	if err := tx.Where("trade_no = ?", order.TradeNo).First(&topup).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			topup = TopUp{
				UserId:          order.UserId,
				Amount:          0,
				Money:           order.Money,
				TradeNo:         order.TradeNo,
				PaymentMethod:   order.PaymentMethod,
				PaymentProvider: order.PaymentProvider,
				CreateTime:      order.CreateTime,
				CompleteTime:    now,
				Status:          common.TopUpStatusSuccess,
			}
			if err := tx.Create(&topup).Error; err != nil {
				return nil, err
			}
			return &topup, nil
		}
		return nil, err
	}
	if topup.UserId != order.UserId || topup.Amount != 0 || refundBlocksInvoice(topup.RefundStatus) {
		return nil, ErrPaymentMethodMismatch
	}
	topup.Money = order.Money
	if topup.PaymentMethod == "" {
		topup.PaymentMethod = order.PaymentMethod
	} else if topup.PaymentMethod != order.PaymentMethod {
		return nil, ErrPaymentMethodMismatch
	}
	if topup.PaymentProvider == "" {
		topup.PaymentProvider = order.PaymentProvider
	} else if order.PaymentProvider != "" && topup.PaymentProvider != order.PaymentProvider {
		return nil, ErrPaymentMethodMismatch
	}
	if topup.CreateTime == 0 {
		topup.CreateTime = order.CreateTime
	}
	topup.CompleteTime = now
	topup.Status = common.TopUpStatusSuccess
	if err := tx.Save(&topup).Error; err != nil {
		return nil, err
	}
	return &topup, nil
}

func ExpireSubscriptionOrder(tradeNo string, expectedPaymentProvider string) error {
	if tradeNo == "" {
		return errors.New("tradeNo is empty")
	}
	refCol := "`trade_no`"
	if common.UsingMainDatabase(common.DatabaseTypePostgreSQL) {
		refCol = `"trade_no"`
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		var order SubscriptionOrder
		if err := lockForUpdate(tx).Where(refCol+" = ?", tradeNo).First(&order).Error; err != nil {
			return ErrSubscriptionOrderNotFound
		}
		if expectedPaymentProvider != "" && order.PaymentProvider != expectedPaymentProvider {
			return ErrPaymentMethodMismatch
		}
		if order.Status != common.TopUpStatusPending {
			return nil
		}
		order.Status = common.TopUpStatusExpired
		order.CompleteTime = common.GetTimestamp()
		return tx.Save(&order).Error
	})
}

// Admin bind (no payment). Creates a UserSubscription from a plan.
func AdminBindSubscription(userId int, planId int, sourceNote string) (string, error) {
	return AdminBindSubscriptionWithOption(userId, planId, "", sourceNote)
}

func AdminBindSubscriptionWithOption(userId int, planId int, optionKey string, sourceNote string) (string, error) {
	if userId <= 0 || planId <= 0 {
		return "", errors.New("invalid userId or planId")
	}
	plan, err := GetSubscriptionPlanById(planId)
	if err != nil {
		return "", err
	}
	option, err := plan.ResolveBillingOption(optionKey)
	if err != nil {
		return "", err
	}
	var createdStatus string
	err = DB.Transaction(func(tx *gorm.DB) error {
		sub, err := CreateUserSubscriptionFromPlanWithOptionTx(tx, userId, plan, option, "admin")
		if err != nil {
			return err
		}
		createdStatus = sub.Status
		return nil
	})
	if err != nil {
		return "", err
	}
	InvalidateUserSubscriptionGroupCache(userId)
	if createdStatus == SubscriptionStatusScheduled {
		return "已添加至排队队列，将在当前套餐到期后自动生效", nil
	}
	if strings.TrimSpace(plan.UpgradeGroup) != "" {
		_ = UpdateUserGroupCache(userId, plan.UpgradeGroup)
		return fmt.Sprintf("用户分组将升级到 %s", plan.UpgradeGroup), nil
	}
	return "", nil
}

func positiveFinite(value float64) bool { return value > 0 && !math.IsInf(value, 0) }

func calcSubscriptionBalanceQuota(priceAmount float64) (int, error) {
	if priceAmount == 0 {
		return 0, nil
	}
	if !positiveFinite(priceAmount) || !positiveFinite(common.QuotaPerUnit) {
		return 0, errors.New("额度单位配置错误")
	}
	return topUpQuotaFromDecimal(decimal.NewFromFloat(priceAmount).
		Mul(decimal.NewFromFloat(common.QuotaPerUnit)).Ceil())
}

// PurchaseSubscriptionWithBalance creates a subscription by deducting the user's wallet quota.
func PurchaseSubscriptionWithBalance(userId int, planId int) error {
	return PurchaseSubscriptionWithBalanceWithOption(userId, planId, "")
}

func PurchaseSubscriptionWithBalanceWithOption(userId int, planId int, optionKey string) error {
	if userId <= 0 || planId <= 0 {
		return errors.New("invalid userId or planId")
	}

	var logPlanTitle string
	var logMoney float64
	var chargedQuota int
	var upgradeGroup string
	err := DB.Transaction(func(tx *gorm.DB) error {
		var user User
		if err := lockForUpdate(tx).Where("id = ?", userId).First(&user).Error; err != nil {
			return err
		}
		plan, err := getSubscriptionPlanByIdTx(tx, planId)
		if err != nil {
			return err
		}
		if !plan.Enabled {
			return errors.New("套餐未启用")
		}
		if plan.AllowBalancePay != nil && !*plan.AllowBalancePay {
			return errors.New("该套餐不允许使用余额兑换")
		}
		option, err := plan.ResolveBillingOption(optionKey)
		if err != nil {
			return err
		}
		if option.PriceAmount < 0 {
			return errors.New("套餐价格不能为负数")
		}

		requiredQuota, err := calcSubscriptionBalanceQuota(option.PriceAmount)
		if err != nil {
			return err
		}

		if requiredQuota > 0 && user.Quota < requiredQuota {
			return errors.New("余额不足")
		}
		if requiredQuota > 0 {
			if err := tx.Model(&User{}).Where("id = ?", userId).
				Update("quota", gorm.Expr("quota - ?", requiredQuota)).Error; err != nil {
				return err
			}
		}

		sub, err := CreateUserSubscriptionFromPlanWithOptionTx(tx, userId, plan, option, PaymentMethodBalance)
		if err != nil {
			return err
		}

		if err := tx.Model(sub).UpdateColumn("paid_quota", requiredQuota).Error; err != nil {
			return err
		}
		now := common.GetTimestamp()
		tradeNo := fmt.Sprintf("SUBBALUSR%dNO%s%d", userId, common.GetRandomString(6), time.Now().UnixNano())
		order := &SubscriptionOrder{
			UserId:             userId,
			PlanId:             plan.Id,
			Money:              option.PriceAmount,
			BillingOptionKey:   option.Key,
			BillingOptionLabel: option.Label,
			DurationUnit:       option.DurationUnit,
			DurationValue:      option.DurationValue,
			CustomSeconds:      option.CustomSeconds,
			TradeNo:            tradeNo,
			PaymentMethod:      PaymentMethodBalance,
			PaymentProvider:    PaymentProviderBalance,
			Status:             common.TopUpStatusSuccess,
			CreateTime:         now,
			CompleteTime:       now,
			ProviderPayload:    fmt.Sprintf("charged_quota=%d", requiredQuota),
			UserSubscriptionId: sub.Id, PaidQuota: requiredQuota, QuotaPerUnit: common.QuotaPerUnit,
		}
		if err := tx.Create(order).Error; err != nil {
			return err
		}

		logPlanTitle = plan.Title
		logMoney = option.PriceAmount
		chargedQuota = requiredQuota
		if sub.Status == SubscriptionStatusActive {
			upgradeGroup = strings.TrimSpace(plan.UpgradeGroup)
		}
		return nil
	})
	if err != nil {
		return err
	}

	if chargedQuota > 0 {
		if err := cacheDecrUserQuota(userId, int64(chargedQuota)); err != nil {
			common.SysLog("failed to decrease user quota cache after subscription balance purchase: " + err.Error())
		}
	}
	InvalidateUserSubscriptionGroupCache(userId)
	if upgradeGroup != "" {
		_ = UpdateUserGroupCache(userId, upgradeGroup)
	}
	msg := fmt.Sprintf("使用余额购买订阅成功，套餐: %s，支付金额: %.2f，扣除额度: %d", logPlanTitle, logMoney, chargedQuota)
	RecordLog(userId, LogTypeTopup, msg)
	return nil
}

// GetAllActiveUserSubscriptions returns all active subscriptions for a user.
func GetAllActiveUserSubscriptions(userId int) ([]SubscriptionSummary, error) {
	if userId <= 0 {
		return nil, errors.New("invalid userId")
	}
	now := GetDBTimestamp()
	var subs []UserSubscription
	err := DB.Where("user_id = ? AND status IN ? AND start_time <= ? AND end_time > ?",
		userId, []string{SubscriptionStatusActive, SubscriptionStatusScheduled}, now, now).
		Order("end_time desc, id desc").
		Find(&subs).Error
	if err != nil {
		return nil, err
	}
	return buildSubscriptionSummaries(subs), nil
}

// HasActiveUserSubscription returns whether the user has any active (or due scheduled) subscription.
func HasActiveUserSubscription(userId int) (bool, error) {
	if userId <= 0 {
		return false, errors.New("invalid userId")
	}
	now := GetDBTimestamp()
	var count int64
	if err := DB.Model(&UserSubscription{}).
		Where("user_id = ? AND status IN ? AND start_time <= ? AND end_time > ?",
			userId, []string{SubscriptionStatusActive, SubscriptionStatusScheduled}, now, now).
		Count(&count).Error; err != nil {
		return false, err
	}
	return count > 0, nil
}

// GetAllUserSubscriptions returns all subscriptions (active, scheduled, expired) for a user.
func GetAllUserSubscriptions(userId int) ([]SubscriptionSummary, error) {
	if userId <= 0 {
		return nil, errors.New("invalid userId")
	}
	var subs []UserSubscription
	err := DB.Where("user_id = ?", userId).
		Order("end_time desc, id desc").
		Find(&subs).Error
	if err != nil {
		return nil, err
	}
	return buildSubscriptionSummaries(subs), nil
}

func buildSubscriptionSummaries(subs []UserSubscription) []SubscriptionSummary {
	if len(subs) == 0 {
		return []SubscriptionSummary{}
	}
	now := GetDBTimestamp()
	windowsMap, _ := LoadSubscriptionWindowsMap(subs, now)
	planTitleCache := make(map[int]string)
	result := make([]SubscriptionSummary, 0, len(subs))
	for _, sub := range subs {
		subCopy := sub
		if ws, ok := windowsMap[subCopy.Id]; ok && len(ws) > 0 {
			subCopy.Windows = ws
			SyncSubscriptionLegacyMirror(&subCopy, ws)
		}
		title, seen := planTitleCache[subCopy.PlanId]
		if !seen {
			if p, err := getSubscriptionPlanByIdTx(nil, subCopy.PlanId); err == nil && p != nil {
				title = p.Title
			}
			planTitleCache[subCopy.PlanId] = title
		}
		result = append(result, SubscriptionSummary{
			Subscription: &subCopy,
			PlanTitle:    title,
		})
	}
	return result
}

// AdminInvalidateUserSubscription marks a user subscription as cancelled and ends it immediately.
func AdminInvalidateUserSubscription(userSubscriptionId int) (string, error) {
	if userSubscriptionId <= 0 {
		return "", errors.New("invalid userSubscriptionId")
	}
	now := common.GetTimestamp()
	cacheGroup := ""
	downgradeGroup := ""
	var userId int
	err := DB.Transaction(func(tx *gorm.DB) error {
		var sub UserSubscription
		if err := lockForUpdate(tx).
			Where("id = ?", userSubscriptionId).First(&sub).Error; err != nil {
			return err
		}
		if sub.refundLocked() {
			return errors.New("订阅正在退款或已退款")
		}
		userId = sub.UserId
		wasScheduled := sub.Status == SubscriptionStatusScheduled
		if err := tx.Model(&sub).Updates(map[string]interface{}{
			"status":     "cancelled",
			"end_time":   now,
			"updated_at": now,
		}).Error; err != nil {
			return err
		}
		if wasScheduled {
			return nil
		}
		target, err := downgradeUserGroupForSubscriptionTx(tx, &sub, now)
		if err != nil {
			return err
		}
		if target != "" {
			cacheGroup = target
			downgradeGroup = target
		}
		return nil
	})
	if err != nil {
		return "", err
	}
	if userId > 0 {
		InvalidateUserSubscriptionGroupCache(userId)
	}
	if cacheGroup != "" && userId > 0 {
		_ = UpdateUserGroupCache(userId, cacheGroup)
	}
	if downgradeGroup != "" {
		return fmt.Sprintf("用户分组将回退到 %s", downgradeGroup), nil
	}
	return "", nil
}

// AdminDeleteUserSubscription hard-deletes a user subscription.
func AdminDeleteUserSubscription(userSubscriptionId int) (string, error) {
	if userSubscriptionId <= 0 {
		return "", errors.New("invalid userSubscriptionId")
	}
	now := common.GetTimestamp()
	cacheGroup := ""
	downgradeGroup := ""
	var userId int
	err := DB.Transaction(func(tx *gorm.DB) error {
		var sub UserSubscription
		if err := lockForUpdate(tx).
			Where("id = ?", userSubscriptionId).First(&sub).Error; err != nil {
			return err
		}
		if sub.refundLocked() {
			return errors.New("订阅正在退款或已退款")
		}
		userId = sub.UserId
		target, err := downgradeUserGroupForSubscriptionTx(tx, &sub, now)
		if err != nil {
			return err
		}
		if target != "" {
			cacheGroup = target
			downgradeGroup = target
		}
		if err := tx.Where("user_subscription_id = ?", userSubscriptionId).Delete(&UserSubscriptionWindow{}).Error; err != nil {
			return err
		}
		if err := tx.Where("id = ?", userSubscriptionId).Delete(&UserSubscription{}).Error; err != nil {
			return err
		}
		return nil
	})
	if err != nil {
		return "", err
	}
	if userId > 0 {
		InvalidateUserSubscriptionGroupCache(userId)
	}
	if cacheGroup != "" && userId > 0 {
		_ = UpdateUserGroupCache(userId, cacheGroup)
	}
	if downgradeGroup != "" {
		return fmt.Sprintf("用户分组将回退到 %s", downgradeGroup), nil
	}
	return "", nil
}

func resetUserSubscriptionTx(tx *gorm.DB, sub *UserSubscription, plan *SubscriptionPlan, now int64, advanceResetTime bool) error {
	if tx == nil || sub == nil || plan == nil {
		return errors.New("invalid reset args")
	}
	sub.startNewUsageCycle()
	if advanceResetTime {
		nextReset := calcNextResetTime(time.Unix(now, 0), plan, sub.EndTime)
		sub.NextResetTime = nextReset
		if nextReset > 0 {
			sub.LastResetTime = now
		} else {
			sub.LastResetTime = 0
		}
	}
	if err := ResetSubscriptionWindowsTx(tx, sub, plan, now, advanceResetTime); err != nil {
		return err
	}
	return tx.Save(sub).Error
}

func buildSubscriptionResetResult(plan *SubscriptionPlan, subs []UserSubscription, advanceResetTime bool) *SubscriptionResetResult {
	userIds := make([]int, 0, len(subs))
	seenUsers := make(map[int]struct{}, len(subs))
	for _, sub := range subs {
		if _, ok := seenUsers[sub.UserId]; ok {
			continue
		}
		seenUsers[sub.UserId] = struct{}{}
		userIds = append(userIds, sub.UserId)
	}
	return &SubscriptionResetResult{
		PlanId:           plan.Id,
		MatchedCount:     len(subs),
		ResetCount:       len(subs),
		UserCount:        len(userIds),
		AdvanceResetTime: advanceResetTime,
		PlanTitle:        plan.Title,
		AffectedUserIds:  userIds,
	}
}

func adminResetUserSubscriptionsByPlanTx(tx *gorm.DB, userId int, plan *SubscriptionPlan, now int64, advanceResetTime bool) (*SubscriptionResetResult, error) {
	if tx == nil || plan == nil {
		return nil, errors.New("invalid reset args")
	}
	var subs []UserSubscription
	if err := lockForUpdate(tx).
		Where("user_id = ? AND plan_id = ? AND status = ? AND end_time > ?", userId, plan.Id, "active", now).
		Order("end_time asc, id asc").
		Find(&subs).Error; err != nil {
		return nil, err
	}
	if len(subs) == 0 {
		return nil, errors.New("该用户没有有效的此套餐订阅")
	}
	for i := range subs {
		if err := resetUserSubscriptionTx(tx, &subs[i], plan, now, advanceResetTime); err != nil {
			return nil, err
		}
	}
	return buildSubscriptionResetResult(plan, subs, advanceResetTime), nil
}

func adminResetPlanSubscriptionsTx(tx *gorm.DB, plan *SubscriptionPlan, now int64, advanceResetTime bool) (*SubscriptionResetResult, error) {
	if tx == nil || plan == nil {
		return nil, errors.New("invalid reset args")
	}
	var subs []UserSubscription
	if err := lockForUpdate(tx).
		Where("plan_id = ? AND status = ? AND end_time > ?", plan.Id, "active", now).
		Order("user_id asc, end_time asc, id asc").
		Find(&subs).Error; err != nil {
		return nil, err
	}
	for i := range subs {
		if err := resetUserSubscriptionTx(tx, &subs[i], plan, now, advanceResetTime); err != nil {
			return nil, err
		}
	}
	return buildSubscriptionResetResult(plan, subs, advanceResetTime), nil
}

func AdminResetUserSubscriptionsByPlan(userId int, planId int, advanceResetTime bool) (*SubscriptionResetResult, error) {
	if userId <= 0 || planId <= 0 {
		return nil, errors.New("invalid userId or planId")
	}
	var result *SubscriptionResetResult
	now := GetDBTimestamp()
	err := DB.Transaction(func(tx *gorm.DB) error {
		plan, err := getSubscriptionPlanByIdTx(tx, planId)
		if err != nil {
			return err
		}
		result, err = adminResetUserSubscriptionsByPlanTx(tx, userId, plan, now, advanceResetTime)
		return err
	})
	if err != nil {
		return nil, err
	}
	return result, nil
}

func AdminResetPlanSubscriptions(planId int, advanceResetTime bool) (*SubscriptionResetResult, error) {
	if planId <= 0 {
		return nil, errors.New("invalid planId")
	}
	var result *SubscriptionResetResult
	now := GetDBTimestamp()
	err := DB.Transaction(func(tx *gorm.DB) error {
		plan, err := getSubscriptionPlanByIdTx(tx, planId)
		if err != nil {
			return err
		}
		result, err = adminResetPlanSubscriptionsTx(tx, plan, now, advanceResetTime)
		return err
	})
	if err != nil {
		return nil, err
	}
	return result, nil
}

type SubscriptionPreConsumeResult struct {
	UsageCycle         int64
	UserSubscriptionId int
	PreConsumed        int64
	AmountTotal        int64
	AmountUsedBefore   int64
	AmountUsedAfter    int64
}

// ExpireDueSubscriptions marks expired subscriptions and handles group downgrade.
func ExpireDueSubscriptions(limit int) (int, error) {
	if limit <= 0 {
		limit = 200
	}
	now := GetDBTimestamp()
	var subs []UserSubscription
	if err := DB.Where("status = ? AND end_time > 0 AND end_time <= ?", "active", now).
		Order("end_time asc, id asc").
		Limit(limit).
		Find(&subs).Error; err != nil {
		return 0, err
	}
	if len(subs) == 0 {
		return 0, nil
	}
	expiredCount := 0
	userIds := make(map[int]struct{}, len(subs))
	for _, sub := range subs {
		if sub.UserId > 0 {
			userIds[sub.UserId] = struct{}{}
		}
	}
	for userId := range userIds {
		cacheGroup := ""
		err := DB.Transaction(func(tx *gorm.DB) error {
			res := tx.Model(&UserSubscription{}).
				Where("user_id = ? AND status = ? AND end_time > 0 AND end_time <= ?", userId, "active", now).
				Updates(map[string]interface{}{
					"status":     "expired",
					"updated_at": common.GetTimestamp(),
				})
			if res.Error != nil {
				return res.Error
			}
			expiredCount += int(res.RowsAffected)

			// If there's an active upgraded subscription, keep current group.
			var activeSub UserSubscription
			activeQuery := tx.Where("user_id = ? AND status = ? AND end_time > ? AND upgrade_group <> ''",
				userId, "active", now).
				Order("end_time desc, id desc").
				Limit(1).
				Find(&activeSub)
			if activeQuery.Error == nil && activeQuery.RowsAffected > 0 {
				return nil
			}

			// Find the most recently expired subscription that defines a group transition
			// (an explicit downgrade target or an upgrade snapshot to revert).
			var lastExpired UserSubscription
			expiredQuery := tx.Where("user_id = ? AND status = ? AND (downgrade_group <> '' OR upgrade_group <> '')",
				userId, "expired").
				Order("end_time desc, id desc").
				Limit(1).
				Find(&lastExpired)
			if expiredQuery.Error != nil || expiredQuery.RowsAffected == 0 {
				return nil
			}
			currentGroup, err := getUserGroupByIdTx(tx, userId)
			if err != nil {
				return err
			}
			// An explicit downgrade group takes precedence; otherwise revert to the
			// group held before purchase (legacy behavior, only when the subscription
			// actually elevated the user).
			target := strings.TrimSpace(lastExpired.DowngradeGroup)
			if target == "" {
				upgradeGroup := strings.TrimSpace(lastExpired.UpgradeGroup)
				prevGroup := strings.TrimSpace(lastExpired.PrevUserGroup)
				if upgradeGroup == "" || prevGroup == "" {
					return nil
				}
				if currentGroup != upgradeGroup {
					return nil
				}
				target = prevGroup
			}
			if target == "" || target == currentGroup {
				return nil
			}
			if err := tx.Model(&User{}).Where("id = ?", userId).
				Update("group", target).Error; err != nil {
				return err
			}
			cacheGroup = target
			return nil
		})
		if err != nil {
			return expiredCount, err
		}
		InvalidateUserSubscriptionGroupCache(userId)
		if cacheGroup != "" {
			_ = UpdateUserGroupCache(userId, cacheGroup)
		}
	}
	return expiredCount, nil
}

// SubscriptionPreConsumeRecord stores idempotent pre-consume operations per request.
type SubscriptionPreConsumeRecord struct {
	Id                 int    `json:"id"`
	RequestId          string `json:"request_id" gorm:"type:varchar(64);uniqueIndex"`
	GroupRequestId     string `json:"group_request_id" gorm:"type:varchar(64);index;default:''"`
	Seq                int    `json:"seq" gorm:"type:int;not null;default:0"`
	UserId             int    `json:"user_id" gorm:"index"`
	UserSubscriptionId int    `json:"user_subscription_id" gorm:"index;index:idx_subscription_reservation,priority:1"`
	PreConsumed        int64  `json:"pre_consumed" gorm:"type:bigint;not null;default:0"`
	Status             string `json:"status" gorm:"type:varchar(32);index;index:idx_subscription_reservation,priority:2"` // reserved/settled/refunded, legacy consumed
	UsageCycle         int64  `json:"-" gorm:"type:bigint;not null;default:0"`
	WindowCyclesJSON   string `json:"-" gorm:"column:window_cycles;type:text"`
	CreatedAt          int64  `json:"created_at" gorm:"bigint"`
	UpdatedAt          int64  `json:"updated_at" gorm:"bigint;index"`
}

func (r *SubscriptionPreConsumeRecord) BeforeCreate(tx *gorm.DB) error {
	now := common.GetTimestamp()
	r.CreatedAt = now
	r.UpdatedAt = now
	return nil
}

func (r *SubscriptionPreConsumeRecord) BeforeUpdate(tx *gorm.DB) error {
	r.UpdatedAt = common.GetTimestamp()
	return nil
}

func maybeResetUserSubscriptionWithPlanTx(tx *gorm.DB, sub *UserSubscription, plan *SubscriptionPlan, now int64) error {
	if tx == nil || sub == nil || plan == nil {
		return errors.New("invalid reset args")
	}
	if sub.NextResetTime > 0 && sub.NextResetTime > now {
		return nil
	}
	if NormalizeResetPeriod(plan.QuotaResetPeriod) == SubscriptionResetNever {
		if sub.NextResetTime > 0 {
			sub.NextResetTime = 0
			return tx.Save(sub).Error
		}
		return nil
	}
	baseUnix := sub.LastResetTime
	if baseUnix <= 0 {
		baseUnix = sub.StartTime
	}
	base := time.Unix(baseUnix, 0)
	next := calcNextResetTime(base, plan, sub.EndTime)
	advanced := false
	for next > 0 && next <= now {
		advanced = true
		base = time.Unix(next, 0)
		next = calcNextResetTime(base, plan, sub.EndTime)
	}
	if !advanced {
		if sub.NextResetTime != next {
			sub.NextResetTime = next
			sub.LastResetTime = base.Unix()
			return tx.Save(sub).Error
		}
		return nil
	}
	sub.startNewUsageCycle()
	sub.LastResetTime = base.Unix()
	sub.NextResetTime = next
	return tx.Save(sub).Error
}

// PreConsumeUserSubscription pre-consumes from any active subscription total quota.
func PreConsumeUserSubscription(requestId string, userId int, modelName string, quotaType int, amount int64) (*SubscriptionPreConsumeResult, error) {
	if userId <= 0 {
		return nil, errors.New("invalid userId")
	}
	if strings.TrimSpace(requestId) == "" {
		return nil, errors.New("requestId is empty")
	}
	if amount <= 0 {
		return nil, errors.New("amount must be > 0")
	}
	now := GetDBTimestamp()

	returnValue := &SubscriptionPreConsumeResult{}

	err := DB.Transaction(func(tx *gorm.DB) error {
		var existing SubscriptionPreConsumeRecord
		query := tx.Where("request_id = ?", requestId).Limit(1).Find(&existing)
		if query.Error != nil {
			return query.Error
		}
		if query.RowsAffected > 0 {
			if existing.UserId != userId || existing.Status != "reserved" {
				return errors.New("subscription pre-consume unavailable")
			}
			var sub UserSubscription
			if err := tx.Where("id = ?", existing.UserSubscriptionId).First(&sub).Error; err != nil {
				return err
			}
			returnValue.UserSubscriptionId = sub.Id
			returnValue.PreConsumed = existing.PreConsumed
			returnValue.UsageCycle = existing.UsageCycle
			returnValue.AmountTotal = sub.AmountTotal
			returnValue.AmountUsedBefore = sub.AmountUsed
			returnValue.AmountUsedAfter = sub.AmountUsed
			return nil
		}

		var subs []UserSubscription
		if err := lockForUpdate(tx).
			Where("user_id = ? AND status = ? AND end_time > ?", userId, "active", now).
			Order("end_time asc, id asc").
			Find(&subs).Error; err != nil {
			return errors.New("no active subscription")
		}
		if len(subs) == 0 {
			return errors.New("no active subscription")
		}
		for _, candidate := range subs {
			sub := candidate
			if sub.BillingUnit != SubscriptionUnitQuota {
				continue
			}
			plan, err := getSubscriptionPlanByIdTx(tx, sub.PlanId)
			if err != nil {
				return err
			}
			if err := maybeResetUserSubscriptionWithPlanTx(tx, &sub, plan, now); err != nil {
				return err
			}
			usedBefore := sub.AmountUsed
			if sub.AmountTotal > 0 {
				remain := sub.AmountTotal - usedBefore
				if remain < amount {
					continue
				}
			}
			record := &SubscriptionPreConsumeRecord{
				RequestId:          requestId,
				UserId:             userId,
				UserSubscriptionId: sub.Id,
				PreConsumed:        amount,
				Status:             "reserved",
				UsageCycle:         sub.UsageCycle,
			}
			if err := tx.Create(record).Error; err != nil {
				var dup SubscriptionPreConsumeRecord
				if err2 := tx.Where("request_id = ?", requestId).First(&dup).Error; err2 == nil {
					if dup.UserId != userId || dup.Status != "reserved" || dup.UserSubscriptionId != sub.Id {
						return errors.New("subscription pre-consume unavailable")
					}
					returnValue.UserSubscriptionId = sub.Id
					returnValue.PreConsumed = dup.PreConsumed
					returnValue.UsageCycle = dup.UsageCycle
					returnValue.AmountTotal = sub.AmountTotal
					returnValue.AmountUsedBefore = sub.AmountUsed
					returnValue.AmountUsedAfter = sub.AmountUsed
					return nil
				}
				return err
			}
			if err := sub.adjustUsage(amount, sub.UsageCycle); err != nil {
				return err
			}
			if err := tx.Save(&sub).Error; err != nil {
				return err
			}
			returnValue.UserSubscriptionId = sub.Id
			returnValue.PreConsumed = amount
			returnValue.UsageCycle = sub.UsageCycle
			returnValue.AmountTotal = sub.AmountTotal
			returnValue.AmountUsedBefore = usedBefore
			returnValue.AmountUsedAfter = sub.AmountUsed
			return nil
		}
		return fmt.Errorf("subscription quota insufficient, need=%d", amount)
	})
	if err != nil {
		return nil, err
	}
	return returnValue, nil
}

// ResetDueSubscriptions resets subscriptions whose next_reset_time has passed.
func ResetDueSubscriptions(limit int) (int, error) {
	if limit <= 0 {
		limit = 200
	}
	now := GetDBTimestamp()
	var subs []UserSubscription
	// Window-backed subscriptions have their own reset job. next_reset_time
	// is a display mirror for those rows, not a second reset schedule.
	windows := DB.Model(&UserSubscriptionWindow{}).Select("1").Where("user_subscription_id = user_subscriptions.id")
	if err := DB.Where("next_reset_time > 0 AND next_reset_time <= ? AND status = ? AND end_time > ?", now, SubscriptionStatusActive, now).
		Where("NOT EXISTS (?)", windows).
		Order("next_reset_time asc").
		Limit(limit).
		Find(&subs).Error; err != nil {
		return 0, err
	}
	if len(subs) == 0 {
		return 0, nil
	}
	resetCount := 0
	for _, sub := range subs {
		subCopy := sub
		plan, err := getSubscriptionPlanByIdTx(nil, sub.PlanId)
		if err != nil || plan == nil {
			continue
		}
		err = DB.Transaction(func(tx *gorm.DB) error {
			var locked UserSubscription
			if err := lockForUpdate(tx).
				Where("id = ? AND status = ? AND next_reset_time > 0 AND next_reset_time <= ?", subCopy.Id, SubscriptionStatusActive, now).
				Where("NOT EXISTS (?)", windows).
				First(&locked).Error; err != nil {
				if errors.Is(err, gorm.ErrRecordNotFound) {
					return nil
				}
				return err
			}
			if err := maybeResetUserSubscriptionWithPlanTx(tx, &locked, plan, now); err != nil {
				return err
			}
			resetCount++
			return nil
		})
		if err != nil {
			return resetCount, err
		}
	}
	return resetCount, nil
}

// CleanupSubscriptionPreConsumeRecords removes old idempotency records to keep table small.
func CleanupSubscriptionPreConsumeRecords(olderThanSeconds int64) (int64, error) {
	if olderThanSeconds <= 0 {
		olderThanSeconds = 7 * 24 * 3600
	}
	cutoff := GetDBTimestamp() - olderThanSeconds
	res := DB.Where("updated_at < ? AND status <> ?", cutoff, "reserved").Delete(&SubscriptionPreConsumeRecord{})
	return res.RowsAffected, res.Error
}

type SubscriptionPlanInfo struct {
	PlanId    int
	PlanTitle string
}

func GetSubscriptionPlanInfoByUserSubscriptionId(userSubscriptionId int) (*SubscriptionPlanInfo, error) {
	if userSubscriptionId <= 0 {
		return nil, errors.New("invalid userSubscriptionId")
	}
	cacheKey := fmt.Sprintf("sub:%d", userSubscriptionId)
	if cached, found, err := getSubscriptionPlanInfoCache().Get(cacheKey); err == nil && found {
		return &cached, nil
	}
	var sub UserSubscription
	if err := DB.Where("id = ?", userSubscriptionId).First(&sub).Error; err != nil {
		return nil, err
	}
	plan, err := getSubscriptionPlanByIdTx(nil, sub.PlanId)
	if err != nil {
		return nil, err
	}
	info := &SubscriptionPlanInfo{
		PlanId:    sub.PlanId,
		PlanTitle: plan.Title,
	}
	_ = getSubscriptionPlanInfoCache().SetWithTTL(cacheKey, *info, subscriptionPlanInfoCacheTTL())
	return info, nil
}

// Update subscription used amount by delta (positive consume more, negative refund).
func PostConsumeUserSubscriptionDelta(userSubscriptionId int, delta int64) error {
	return postSubscriptionDelta(userSubscriptionId, delta, nil)
}

// Tasks may finish in a later period than the original reservation.
func PostSubscriptionTaskDelta(userSubscriptionId int, delta, cycle int64) error {
	return postSubscriptionDelta(userSubscriptionId, delta, &cycle)
}

func postSubscriptionDelta(userSubscriptionId int, delta int64, originalCycle *int64) error {
	if userSubscriptionId <= 0 {
		return errors.New("invalid userSubscriptionId")
	}
	if delta == 0 {
		return nil
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		var sub UserSubscription
		if err := lockForUpdate(tx).
			Where("id = ?", userSubscriptionId).
			First(&sub).Error; err != nil {
			return err
		}
		cycle := sub.UsageCycle
		if originalCycle != nil {
			cycle = *originalCycle
		}
		if err := sub.adjustUsage(delta, cycle); err != nil {
			return err
		}
		// Keep current-cycle windows in sync when legacy postSubscriptionDelta adjusts the active cycle.
		if cycle == sub.UsageCycle {
			var windows []UserSubscriptionWindow
			if err := lockForUpdate(tx).Where("user_subscription_id = ?", sub.Id).Order("sort_order asc, id asc").Find(&windows).Error; err != nil {
				return err
			}
			for i := range windows {
				if windows[i].UsageCycle == cycle {
					if err := AdjustWindowUsage(&windows[i], delta, 0, cycle); err != nil {
						return err
					}
					if err := tx.Save(&windows[i]).Error; err != nil {
						return err
					}
				}
			}
		}
		return tx.Save(&sub).Error
	})
}
