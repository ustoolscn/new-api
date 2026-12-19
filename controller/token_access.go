package controller

import (
	"math"
	"net/http"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/console_setting"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/system_setting"
	"github.com/gin-gonic/gin"
)

type UserApiEndpointItem struct {
	Id              int     `json:"id"`
	Route           string  `json:"route"`
	Description     string  `json:"description"`
	Color           string  `json:"color"`
	Url             string  `json:"url"`
	UnlockType      string  `json:"unlock_type"`
	UnlockThreshold float64 `json:"unlock_threshold"`
	CurrentValue    float64 `json:"current_value"`
	Unlocked        bool    `json:"unlocked"`
	IsDefault       bool    `json:"is_default,omitempty"`
}

type UserEffectiveLimits struct {
	Group                       string `json:"group"`
	RateLimitEnabled            bool   `json:"rate_limit_enabled"`
	RateLimitDurationMinutes    int    `json:"rate_limit_duration_minutes"`
	RateLimitCount              int    `json:"rate_limit_count"`
	RateLimitSuccessCount       int    `json:"rate_limit_success_count"`
	ConcurrencyLimitEnabled     bool   `json:"concurrency_limit_enabled"`
	ConcurrencyLimitCount       int    `json:"concurrency_limit_count"`
	CurrentConcurrency          int    `json:"current_concurrency"`
	CurrentRPM                  int    `json:"current_rpm"`
	MaxUserTokens               int    `json:"max_user_tokens"`
}

type TokenAccessOverviewResponse struct {
	Endpoints        []UserApiEndpointItem `json:"endpoints"`
	Limits           UserEffectiveLimits   `json:"limits"`
	TotalRechargeUSD float64               `json:"total_recharge_usd"`
	TotalConsumeUSD  float64               `json:"total_consume_usd"`
}

func roundCurrency2(v float64) float64 {
	if math.IsNaN(v) || math.IsInf(v, 0) || v < 0 {
		return 0
	}
	return math.Round(v*100) / 100
}

func evaluateUserEndpoints(
	rawItems []map[string]interface{},
	apiInfoEnabled bool,
	defaultServerAddress string,
	totalRechargeUSD float64,
	totalConsumeUSD float64,
) []UserApiEndpointItem {
	endpoints := make([]UserApiEndpointItem, 0, len(rawItems))

	if apiInfoEnabled {
		for idx, item := range rawItems {
			id := idx + 1
			if rawId, ok := item["id"].(float64); ok && rawId > 0 {
				id = int(rawId)
			}
			route, _ := item["route"].(string)
			description, _ := item["description"].(string)
			color, _ := item["color"].(string)
			if color == "" {
				color = "blue"
			}
			rawUrl, _ := item["url"].(string)
			unlockType, _ := item["unlock_type"].(string)
			if unlockType == "" {
				unlockType = "none"
			}
			threshold, _ := item["unlock_threshold"].(float64)
			if threshold < 0 || math.IsNaN(threshold) || math.IsInf(threshold, 0) {
				threshold = 0
			}

			unlocked := true
			currentVal := 0.0
			switch unlockType {
			case "recharge":
				currentVal = roundCurrency2(totalRechargeUSD)
				if threshold > 0 {
					unlocked = totalRechargeUSD >= threshold
				}
			case "consume":
				currentVal = roundCurrency2(totalConsumeUSD)
				if threshold > 0 {
					unlocked = totalConsumeUSD >= threshold
				}
			default:
				unlockType = "none"
				threshold = 0
			}

			visibleUrl := ""
			if unlocked {
				visibleUrl = rawUrl
			}

			endpoints = append(endpoints, UserApiEndpointItem{
				Id:              id,
				Route:           route,
				Description:     description,
				Color:           color,
				Url:             visibleUrl,
				UnlockType:      unlockType,
				UnlockThreshold: roundCurrency2(threshold),
				CurrentValue:    currentVal,
				Unlocked:        unlocked,
			})
		}
	}

	if len(endpoints) == 0 {
		addr := strings.TrimRight(strings.TrimSpace(defaultServerAddress), "/")
		if addr != "" {
			endpoints = append(endpoints, UserApiEndpointItem{
				Id:          1,
				Route:       "Default",
				Description: "",
				Color:       "blue",
				Url:         addr,
				UnlockType:  "none",
				Unlocked:    true,
				IsDefault:   true,
			})
		}
	}

	return endpoints
}

func resolveUserEffectiveLimits(group string) UserEffectiveLimits {
	rateCount := setting.ModelRequestRateLimitCount
	rateSuccessCount := setting.ModelRequestRateLimitSuccessCount
	if group != "" {
		if totalCount, successCount, ok := setting.GetGroupRateLimit(group); ok {
			rateCount = totalCount
			rateSuccessCount = successCount
		}
	}

	concurrencyCount := setting.ModelRequestConcurrencyLimitCount
	if group != "" {
		if groupConcurrency, ok := setting.GetGroupConcurrencyLimit(group); ok {
			concurrencyCount = groupConcurrency
		}
	}

	return UserEffectiveLimits{
		Group:                    group,
		RateLimitEnabled:         setting.ModelRequestRateLimitEnabled,
		RateLimitDurationMinutes: setting.ModelRequestRateLimitDurationMinutes,
		RateLimitCount:           rateCount,
		RateLimitSuccessCount:    rateSuccessCount,
		ConcurrencyLimitEnabled:  setting.ModelRequestConcurrencyLimitEnabled,
		ConcurrencyLimitCount:    concurrencyCount,
		MaxUserTokens:            operation_setting.GetMaxUserTokens(),
	}
}

// GetTokenAccessOverview returns the logged-in user's tiered API endpoints
// (masking URLs for locked endpoints) alongside effective rate/concurrency limits.
func GetTokenAccessOverview(c *gin.Context) {
	userId := c.GetInt("id")
	user, err := model.GetUserById(userId, false)
	if err != nil || user == nil {
		common.ApiErrorMsg(c, "无法获取用户信息")
		return
	}

	totalRechargeUSD, err := model.GetUserTotalTopUpUSD(userId)
	if err != nil {
		totalRechargeUSD = 0
	}

	quotaPerUnit := common.QuotaPerUnit
	if quotaPerUnit <= 0 {
		quotaPerUnit = 500000
	}
	totalConsumeUSD := float64(user.UsedQuota) / quotaPerUnit

	cs := console_setting.GetConsoleSetting()
	endpoints := evaluateUserEndpoints(
		console_setting.GetApiInfo(),
		cs.ApiInfoEnabled,
		system_setting.ServerAddress,
		totalRechargeUSD,
		totalConsumeUSD,
	)

	limits := resolveUserEffectiveLimits(user.Group)
	limits.CurrentConcurrency = middleware.GetUserCurrentConcurrency(c.Request.Context(), userId)
	limits.CurrentRPM = model.GetUserRecentRPM(userId)

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": TokenAccessOverviewResponse{
			Endpoints:        endpoints,
			Limits:           limits,
			TotalRechargeUSD: roundCurrency2(totalRechargeUSD),
			TotalConsumeUSD:  roundCurrency2(totalConsumeUSD),
		},
	})
}
