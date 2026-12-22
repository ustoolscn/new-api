package controller

import (
	"fmt"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

// ---- Shared types ----

type SubscriptionPlanDTO struct {
	Plan  model.SubscriptionPlan       `json:"plan"`
	Stats *model.SubscriptionPlanStats `json:"stats,omitempty"`
}

type SubscriptionBalancePayRequest struct {
	PlanId           int    `json:"plan_id"`
	BillingOptionKey string `json:"billing_option_key"`
}

// ---- User APIs ----

func GetSubscriptionPlans(c *gin.Context) {
	resp, err := buildSubscriptionPlansResponse()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(200, service.TranslateAPIResponse(c, "subscription_plans", resp, subscriptionPlansTranslationPaths))
}

func buildSubscriptionPlansResponse() (gin.H, error) {
	var plans []model.SubscriptionPlan
	if err := model.DB.Where("enabled = ?", true).Order("sort_order desc, id desc").Find(&plans).Error; err != nil {
		return nil, err
	}
	result := make([]SubscriptionPlanDTO, 0, len(plans))
	for _, p := range plans {
		if _, err := p.ResolveBillingOption(""); err != nil {
			continue
		}
		p.BillingOptions = p.EffectiveBillingOptions()
		p.QuotaWindows = p.EffectiveQuotaWindows()
		result = append(result, SubscriptionPlanDTO{
			Plan: p,
		})
	}
	return gin.H{"success": true, "message": "", "data": result}, nil
}

func GetSubscriptionSelf(c *gin.Context) {
	userId := c.GetInt("id")

	// Get all subscriptions (including active, scheduled, expired)
	allSubscriptions, err := model.GetAllUserSubscriptions(userId)
	if err != nil {
		allSubscriptions = []model.SubscriptionSummary{}
	}

	// Get active subscriptions
	activeSubscriptions, err := model.GetAllActiveUserSubscriptions(userId)
	if err != nil {
		activeSubscriptions = []model.SubscriptionSummary{}
	}

	common.ApiSuccess(c, gin.H{
		"subscriptions":     activeSubscriptions, // all active subscriptions
		"all_subscriptions": allSubscriptions,    // all subscriptions including scheduled & expired
	})
}

func SubscriptionRequestBalancePay(c *gin.Context) {
	userId := c.GetInt("id")
	var req SubscriptionBalancePayRequest
	if err := c.ShouldBindJSON(&req); err != nil || req.PlanId <= 0 {
		common.ApiErrorMsg(c, "参数错误")
		return
	}

	if err := model.PurchaseSubscriptionWithBalanceWithOption(userId, req.PlanId, req.BillingOptionKey); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, nil)
}

// ---- Admin APIs ----

func AdminListSubscriptionPlans(c *gin.Context) {
	var plans []model.SubscriptionPlan
	if err := model.DB.Order("sort_order desc, id desc").Find(&plans).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	statsMap, _ := model.GetSubscriptionPlanStatsMap()
	result := make([]SubscriptionPlanDTO, 0, len(plans))
	for _, p := range plans {
		p.Hydrate()
		p.BillingOptions = p.EffectiveBillingOptions()
		p.QuotaWindows = p.EffectiveQuotaWindows()
		var statsPtr *model.SubscriptionPlanStats
		if s, ok := statsMap[p.Id]; ok {
			sCopy := s
			statsPtr = &sCopy
		} else {
			statsPtr = &model.SubscriptionPlanStats{PlanId: p.Id}
		}
		result = append(result, SubscriptionPlanDTO{
			Plan:  p,
			Stats: statsPtr,
		})
	}
	common.ApiSuccess(c, result)
}

type AdminUpsertSubscriptionPlanRequest struct {
	Plan model.SubscriptionPlan `json:"plan"`
}

func validateAndNormalizePlanInput(plan *model.SubscriptionPlan) error {
	if strings.TrimSpace(plan.Title) == "" {
		return fmt.Errorf("套餐标题不能为空")
	}
	plan.Title = strings.TrimSpace(plan.Title)
	plan.Subtitle = strings.TrimSpace(plan.Subtitle)
	if plan.PriceAmount < 0 {
		return fmt.Errorf("价格不能为负数")
	}
	if plan.PriceAmount > 99999 {
		return fmt.Errorf("价格不能超过99999")
	}
	plan.Currency = "USD"
	if plan.AllowBalancePay == nil {
		plan.AllowBalancePay = common.GetPointer(true)
	}
	if plan.GrantGroupAccess == nil {
		plan.GrantGroupAccess = common.GetPointer(true)
	}
	if plan.DurationUnit == "" {
		plan.DurationUnit = model.SubscriptionDurationMonth
	}
	if plan.DurationValue <= 0 && plan.DurationUnit != model.SubscriptionDurationCustom {
		plan.DurationValue = 1
	}
	if plan.MaxPurchasePerUser < 0 {
		return fmt.Errorf("历史购买上限不能为负数")
	}
	if plan.MaxActivePerUser < 0 {
		return fmt.Errorf("同时生效上限不能为负数")
	}
	if plan.MaxConcurrency < 0 {
		return fmt.Errorf("最大并发数不能为负数")
	}
	if plan.RpmLimit < 0 {
		return fmt.Errorf("每分钟请求上限不能为负数")
	}
	if plan.TotalAmount < 0 {
		return fmt.Errorf("总额度不能为负数")
	}

	groupRatios := ratio_setting.GetGroupRatioCopy()
	plan.AllowedGroups = model.NormalizeStringList(plan.AllowedGroups)
	for _, g := range plan.AllowedGroups {
		if _, ok := groupRatios[g]; !ok {
			return fmt.Errorf("适用分组不存在: %s", g)
		}
	}
	plan.UpgradeGroup = strings.TrimSpace(plan.UpgradeGroup)
	if plan.UpgradeGroup != "" {
		if _, ok := groupRatios[plan.UpgradeGroup]; !ok {
			return fmt.Errorf("升级分组不存在")
		}
	}
	plan.DowngradeGroup = strings.TrimSpace(plan.DowngradeGroup)
	if plan.DowngradeGroup != "" {
		if _, ok := groupRatios[plan.DowngradeGroup]; !ok {
			return fmt.Errorf("降级分组不存在")
		}
	}

	validModelTypes := map[string]struct{}{
		"llm": {}, "image": {}, "video": {}, "audio": {}, "embedding": {}, "rerank": {},
	}
	plan.AllowedModelTypes = model.NormalizeStringList(plan.AllowedModelTypes)
	for _, mt := range plan.AllowedModelTypes {
		if _, ok := validModelTypes[strings.ToLower(mt)]; !ok {
			return fmt.Errorf("无效的模型类型: %s", mt)
		}
	}

	plan.QuotaResetPeriod = model.NormalizeResetPeriod(plan.QuotaResetPeriod)
	if len(plan.QuotaWindows) == 0 && plan.QuotaResetPeriod == model.SubscriptionResetCustom && plan.QuotaResetCustomSeconds <= 0 {
		return fmt.Errorf("自定义重置周期需大于0秒")
	}
	if err := plan.SyncJSONFields(); err != nil {
		return err
	}
	return nil
}

func AdminCreateSubscriptionPlan(c *gin.Context) {
	var req AdminUpsertSubscriptionPlanRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorMsg(c, "参数错误")
		return
	}
	req.Plan.Id = 0
	if err := validateAndNormalizePlanInput(&req.Plan); err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	err := model.DB.Create(&req.Plan).Error
	if err != nil {
		common.ApiError(c, err)
		return
	}
	model.InvalidateSubscriptionPlanCache(req.Plan.Id)
	req.Plan.BillingOptions = req.Plan.EffectiveBillingOptions()
	req.Plan.QuotaWindows = req.Plan.EffectiveQuotaWindows()
	common.ApiSuccess(c, req.Plan)
}

func AdminUpdateSubscriptionPlan(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	if id <= 0 {
		common.ApiErrorMsg(c, "无效的ID")
		return
	}
	var req AdminUpsertSubscriptionPlanRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorMsg(c, "参数错误")
		return
	}
	req.Plan.Id = id
	if err := validateAndNormalizePlanInput(&req.Plan); err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}

	err := model.DB.Transaction(func(tx *gorm.DB) error {
		if err := model.CheckSubscriptionUnitChange(tx, id, req.Plan.BillingUnit); err != nil {
			return err
		}
		updateMap := map[string]interface{}{
			"billing_unit":               req.Plan.BillingUnit,
			"title":                      req.Plan.Title,
			"subtitle":                   req.Plan.Subtitle,
			"price_amount":               req.Plan.PriceAmount,
			"currency":                   req.Plan.Currency,
			"duration_unit":              req.Plan.DurationUnit,
			"duration_value":             req.Plan.DurationValue,
			"custom_seconds":             req.Plan.CustomSeconds,
			"enabled":                    req.Plan.Enabled,
			"sort_order":                 req.Plan.SortOrder,
			"stripe_price_id":            req.Plan.StripePriceId,
			"max_purchase_per_user":      req.Plan.MaxPurchasePerUser,
			"max_active_per_user":        req.Plan.MaxActivePerUser,
			"stack_mode":                 req.Plan.StackMode,
			"billing_options":            req.Plan.BillingOptionsJSON,
			"quota_windows":              req.Plan.QuotaWindowsJSON,
			"allowed_groups":             req.Plan.AllowedGroupsJSON,
			"grant_group_access":         *req.Plan.GrantGroupAccess,
			"model_scope_mode":           req.Plan.ModelScopeMode,
			"model_rules":                req.Plan.ModelRulesJSON,
			"allowed_model_types":        req.Plan.AllowedModelTypesJSON,
			"max_concurrency":            req.Plan.MaxConcurrency,
			"rpm_limit":                  req.Plan.RpmLimit,
			"total_amount":               req.Plan.TotalAmount,
			"upgrade_group":              req.Plan.UpgradeGroup,
			"downgrade_group":            req.Plan.DowngradeGroup,
			"quota_reset_period":         req.Plan.QuotaResetPeriod,
			"quota_reset_custom_seconds": req.Plan.QuotaResetCustomSeconds,
			"updated_at":                 common.GetTimestamp(),
		}
		if req.Plan.AllowBalancePay != nil {
			updateMap["allow_balance_pay"] = *req.Plan.AllowBalancePay
		}
		if err := tx.Model(&model.SubscriptionPlan{}).Where("id = ?", id).Updates(updateMap).Error; err != nil {
			return err
		}
		return nil
	})
	if err != nil {
		common.ApiError(c, err)
		return
	}
	model.InvalidateSubscriptionPlanCache(id)
	common.ApiSuccess(c, nil)
}

type AdminUpdateSubscriptionPlanStatusRequest struct {
	Enabled *bool `json:"enabled"`
}

func AdminUpdateSubscriptionPlanStatus(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	if id <= 0 {
		common.ApiErrorMsg(c, "无效的ID")
		return
	}
	var req AdminUpdateSubscriptionPlanStatusRequest
	if err := c.ShouldBindJSON(&req); err != nil || req.Enabled == nil {
		common.ApiErrorMsg(c, "参数错误")
		return
	}
	if err := model.DB.Model(&model.SubscriptionPlan{}).Where("id = ?", id).Update("enabled", *req.Enabled).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	model.InvalidateSubscriptionPlanCache(id)
	common.ApiSuccess(c, nil)
}

type AdminBindSubscriptionRequest struct {
	UserId           int    `json:"user_id"`
	PlanId           int    `json:"plan_id"`
	BillingOptionKey string `json:"billing_option_key"`
}

func AdminBindSubscription(c *gin.Context) {
	var req AdminBindSubscriptionRequest
	if err := c.ShouldBindJSON(&req); err != nil || req.UserId <= 0 || req.PlanId <= 0 {
		common.ApiErrorMsg(c, "参数错误")
		return
	}
	msg, err := model.AdminBindSubscriptionWithOption(req.UserId, req.PlanId, req.BillingOptionKey, "")
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if msg != "" {
		common.ApiSuccess(c, gin.H{"message": msg})
		return
	}
	common.ApiSuccess(c, nil)
}

// ---- Admin: user subscription management ----

func AdminListUserSubscriptions(c *gin.Context) {
	userId, _ := strconv.Atoi(c.Param("id"))
	if userId <= 0 {
		common.ApiErrorMsg(c, "无效的用户ID")
		return
	}
	subs, err := model.GetAllUserSubscriptions(userId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, subs)
}

type AdminCreateUserSubscriptionRequest struct {
	PlanId           int    `json:"plan_id"`
	BillingOptionKey string `json:"billing_option_key"`
}

type AdminResetSubscriptionRequest struct {
	PlanId           int   `json:"plan_id"`
	AdvanceResetTime *bool `json:"advance_reset_time"`
}

func resolveAdvanceResetTime(value *bool) bool {
	if value == nil {
		return true
	}
	return *value
}

func recordSubscriptionResetUserLogs(result *model.SubscriptionResetResult, adminInfo map[string]interface{}) {
	if result == nil || result.ResetCount == 0 {
		return
	}
	content := fmt.Sprintf("管理员重置订阅套餐 %s（ID: %d）额度", result.PlanTitle, result.PlanId)
	for _, userId := range result.AffectedUserIds {
		model.RecordLogWithAdminInfo(userId, model.LogTypeManage, content, adminInfo)
	}
}

// AdminCreateUserSubscription creates a new user subscription from a plan (no payment).
func AdminCreateUserSubscription(c *gin.Context) {
	userId, _ := strconv.Atoi(c.Param("id"))
	if userId <= 0 {
		common.ApiErrorMsg(c, "无效的用户ID")
		return
	}
	var req AdminCreateUserSubscriptionRequest
	if err := c.ShouldBindJSON(&req); err != nil || req.PlanId <= 0 {
		common.ApiErrorMsg(c, "参数错误")
		return
	}
	msg, err := model.AdminBindSubscriptionWithOption(userId, req.PlanId, req.BillingOptionKey, "")
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if msg != "" {
		common.ApiSuccess(c, gin.H{"message": msg})
		return
	}
	common.ApiSuccess(c, nil)
}

func AdminResetUserSubscriptionsByPlan(c *gin.Context) {
	userId, _ := strconv.Atoi(c.Param("id"))
	if userId <= 0 {
		common.ApiErrorMsg(c, "无效的用户ID")
		return
	}
	var req AdminResetSubscriptionRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorMsg(c, "参数错误")
		return
	}
	if req.PlanId <= 0 {
		common.ApiErrorMsg(c, "参数错误")
		return
	}
	advanceResetTime := resolveAdvanceResetTime(req.AdvanceResetTime)
	result, err := model.AdminResetUserSubscriptionsByPlan(userId, req.PlanId, advanceResetTime)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	recordSubscriptionResetUserLogs(result, auditOperatorInfo(c))
	recordManageAuditFor(c, userId, "subscription.user_plan_reset", map[string]interface{}{
		"target_user_id":     userId,
		"plan_id":            result.PlanId,
		"plan_title":         result.PlanTitle,
		"reset_count":        result.ResetCount,
		"user_count":         result.UserCount,
		"advance_reset_time": result.AdvanceResetTime,
	})
	common.ApiSuccess(c, result)
}

func AdminResetPlanSubscriptions(c *gin.Context) {
	planId, _ := strconv.Atoi(c.Param("id"))
	if planId <= 0 {
		common.ApiErrorMsg(c, "无效的ID")
		return
	}
	var req AdminResetSubscriptionRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorMsg(c, "参数错误")
		return
	}
	advanceResetTime := resolveAdvanceResetTime(req.AdvanceResetTime)
	result, err := model.AdminResetPlanSubscriptions(planId, advanceResetTime)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	recordSubscriptionResetUserLogs(result, auditOperatorInfo(c))
	common.SysLog(fmt.Sprintf("admin reset subscription plan %d quota: reset_count=%d user_count=%d advance_reset_time=%t",
		result.PlanId, result.ResetCount, result.UserCount, result.AdvanceResetTime))
	recordManageAudit(c, "subscription.plan_reset", map[string]interface{}{
		"plan_id":            result.PlanId,
		"plan_title":         result.PlanTitle,
		"reset_count":        result.ResetCount,
		"user_count":         result.UserCount,
		"advance_reset_time": result.AdvanceResetTime,
	})
	common.ApiSuccess(c, result)
}

// AdminInvalidateUserSubscription cancels a user subscription immediately.
func AdminInvalidateUserSubscription(c *gin.Context) {
	subId, _ := strconv.Atoi(c.Param("id"))
	if subId <= 0 {
		common.ApiErrorMsg(c, "无效的订阅ID")
		return
	}
	msg, err := model.AdminInvalidateUserSubscription(subId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if msg != "" {
		common.ApiSuccess(c, gin.H{"message": msg})
		return
	}
	common.ApiSuccess(c, nil)
}

// AdminDeleteUserSubscription hard-deletes a user subscription.
func AdminDeleteUserSubscription(c *gin.Context) {
	subId, _ := strconv.Atoi(c.Param("id"))
	if subId <= 0 {
		common.ApiErrorMsg(c, "无效的订阅ID")
		return
	}
	msg, err := model.AdminDeleteUserSubscription(subId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if msg != "" {
		common.ApiSuccess(c, gin.H{"message": msg})
		return
	}
	common.ApiSuccess(c, nil)
}
