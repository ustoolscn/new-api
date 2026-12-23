package service

import (
	"errors"
	"fmt"
	"math"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/billingexpr"
	perfmetrics "github.com/QuantumNous/new-api/pkg/perf_metrics"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/QuantumNous/new-api/types"

	"github.com/bytedance/gopkg/util/gopool"

	"github.com/gin-gonic/gin"
	"github.com/shopspring/decimal"
)

type TokenDetails struct {
	TextTokens  int
	AudioTokens int
}

type QuotaInfo struct {
	InputDetails  TokenDetails
	OutputDetails TokenDetails
	ModelName     string
	UsePrice      bool
	ModelPrice    float64
	ModelRatio    float64
	GroupRatio    float64
}

func hasCustomModelRatio(modelName string, currentRatio float64) bool {
	defaultRatio, exists := ratio_setting.GetDefaultModelRatioMap()[modelName]
	if !exists {
		return true
	}
	return currentRatio != defaultRatio
}

func calculateAudioQuota(info QuotaInfo) (int, *common.QuotaClamp) {
	if info.UsePrice {
		modelPrice := decimal.NewFromFloat(info.ModelPrice)
		quotaPerUnit := decimal.NewFromFloat(common.QuotaPerUnit)
		groupRatio := decimal.NewFromFloat(info.GroupRatio)

		quota := modelPrice.Mul(quotaPerUnit).Mul(groupRatio)
		return common.QuotaFromDecimalChecked(quota)
	}

	completionRatio := decimal.NewFromFloat(ratio_setting.GetCompletionRatio(info.ModelName))
	audioRatio := decimal.NewFromFloat(ratio_setting.GetAudioRatio(info.ModelName))
	audioCompletionRatio := decimal.NewFromFloat(ratio_setting.GetAudioCompletionRatio(info.ModelName))

	groupRatio := decimal.NewFromFloat(info.GroupRatio)
	modelRatio := decimal.NewFromFloat(info.ModelRatio)
	ratio := groupRatio.Mul(modelRatio)

	inputTextTokens := decimal.NewFromInt(int64(info.InputDetails.TextTokens))
	outputTextTokens := decimal.NewFromInt(int64(info.OutputDetails.TextTokens))
	inputAudioTokens := decimal.NewFromInt(int64(info.InputDetails.AudioTokens))
	outputAudioTokens := decimal.NewFromInt(int64(info.OutputDetails.AudioTokens))

	quota := decimal.Zero
	quota = quota.Add(inputTextTokens)
	quota = quota.Add(outputTextTokens.Mul(completionRatio))
	quota = quota.Add(inputAudioTokens.Mul(audioRatio))
	quota = quota.Add(outputAudioTokens.Mul(audioRatio).Mul(audioCompletionRatio))

	quota = quota.Mul(ratio)

	// If ratio is not zero and quota is less than or equal to zero, set quota to 1
	if !ratio.IsZero() && quota.LessThanOrEqual(decimal.Zero) {
		quota = decimal.NewFromInt(1)
	}

	return common.QuotaFromDecimalChecked(quota)
}

func PreWssConsumeQuota(ctx *gin.Context, relayInfo *relaycommon.RelayInfo, usage, total *dto.RealtimeUsage) error {
	// For metered sessions raise one reservation to the cumulative usage.
	// Charging each frame separately would spend a request more than once.
	metered := len(relayInfo.SubscriptionAllocations) > 0 && relayInfo.SubscriptionAllocations[0].BillingUnit != model.SubscriptionUnitQuota
	if metered {
		usage = total
	} else if relayInfo.UsePrice {
		return nil
	}
	modelName := relayInfo.OriginModelName
	textInputTokens := usage.InputTokenDetails.TextTokens
	textOutTokens := usage.OutputTokenDetails.TextTokens
	audioInputTokens := usage.InputTokenDetails.AudioTokens
	audioOutTokens := usage.OutputTokenDetails.AudioTokens
	groupRatio := ratio_setting.GetGroupRatio(relayInfo.UsingGroup)
	modelRatio, _, _ := ratio_setting.GetModelRatio(modelName)

	autoGroup, exists := common.GetContextKey(ctx, constant.ContextKeyAutoGroup)
	if exists {
		groupRatio = ratio_setting.GetGroupRatio(autoGroup.(string))
		logger.LogDebug(ctx, "final group ratio: %f", groupRatio)
		relayInfo.UsingGroup = autoGroup.(string)
	}

	actualGroupRatio := groupRatio
	userGroupRatio, ok := ratio_setting.GetGroupGroupRatio(relayInfo.UserGroup, relayInfo.UsingGroup)
	if ok {
		actualGroupRatio = userGroupRatio
	}

	quotaInfo := QuotaInfo{
		InputDetails: TokenDetails{
			TextTokens:  textInputTokens,
			AudioTokens: audioInputTokens,
		},
		OutputDetails: TokenDetails{
			TextTokens:  textOutTokens,
			AudioTokens: audioOutTokens,
		},
		ModelName:  modelName,
		UsePrice:   relayInfo.UsePrice,
		ModelRatio: modelRatio,
		GroupRatio: actualGroupRatio,
	}

	if metered {
		quotaInfo.UsePrice = relayInfo.PriceData.UsePrice
		quotaInfo.ModelPrice = relayInfo.PriceData.ModelPrice
		quotaInfo.ModelRatio = relayInfo.PriceData.ModelRatio
		quotaInfo.GroupRatio = relayInfo.PriceData.GroupRatioInfo.GroupRatio
	}
	quota, clamp := calculateAudioQuota(quotaInfo)
	noteQuotaClamp(relayInfo, clamp)
	if metered {
		session, ok := relayInfo.Billing.(*BillingSession)
		if !ok {
			return errors.New("missing realtime billing session")
		}
		setSubscriptionTokens(relayInfo, usage.InputTokens, usage.OutputTokens)
		return session.reserve(quota, relayInfo.SubscriptionActualTokens)
	}
	userQuota, err := model.GetUserQuota(relayInfo.UserId, false)
	if err != nil {
		return err
	}

	token, err := model.GetTokenByKey(strings.TrimPrefix(relayInfo.TokenKey, "sk-"), false)
	if err != nil {
		return err
	}

	if userQuota < quota {
		return fmt.Errorf("user quota is not enough, user quota: %s, need quota: %s", logger.FormatQuota(userQuota), logger.FormatQuota(quota))
	}

	if !token.UnlimitedQuota && token.RemainQuota < quota {
		return fmt.Errorf("token quota is not enough, token remain quota: %s, need quota: %s", logger.FormatQuota(token.RemainQuota), logger.FormatQuota(quota))
	}

	err = PostConsumeQuota(relayInfo, quota, 0, false)
	if err != nil {
		return err
	}
	logger.LogInfo(ctx, "realtime streaming consume quota success, quota: "+fmt.Sprintf("%d", quota))
	return nil
}

func PostWssConsumeQuota(ctx *gin.Context, relayInfo *relaycommon.RelayInfo, modelName string,
	usage *dto.RealtimeUsage, extraContent string) {

	var tieredResult *billingexpr.TieredResult
	tieredOk, tieredQuota, tieredRes := TryTieredSettle(relayInfo, billingexpr.TokenParams{
		P:   float64(usage.InputTokens),
		C:   float64(usage.OutputTokens),
		Len: float64(usage.InputTokens),
	})
	if tieredOk {
		tieredResult = tieredRes
	}

	relayInfo.ResponseEndTime = time.Now()
	useTimeSeconds := relayInfo.ResponseEndTime.Sub(relayInfo.StartTime) / time.Second
	textInputTokens := usage.InputTokenDetails.TextTokens
	textOutTokens := usage.OutputTokenDetails.TextTokens

	audioInputTokens := usage.InputTokenDetails.AudioTokens
	audioOutTokens := usage.OutputTokenDetails.AudioTokens

	tokenName := ctx.GetString("token_name")
	completionRatio := decimal.NewFromFloat(ratio_setting.GetCompletionRatio(modelName))
	audioRatio := decimal.NewFromFloat(ratio_setting.GetAudioRatio(relayInfo.OriginModelName))
	audioCompletionRatio := decimal.NewFromFloat(ratio_setting.GetAudioCompletionRatio(modelName))

	modelRatio := relayInfo.PriceData.ModelRatio
	groupRatio := relayInfo.PriceData.GroupRatioInfo.GroupRatio
	modelPrice := relayInfo.PriceData.ModelPrice
	usePrice := relayInfo.PriceData.UsePrice

	quotaInfo := QuotaInfo{
		InputDetails: TokenDetails{
			TextTokens:  textInputTokens,
			AudioTokens: audioInputTokens,
		},
		OutputDetails: TokenDetails{
			TextTokens:  textOutTokens,
			AudioTokens: audioOutTokens,
		},
		ModelName:  modelName,
		UsePrice:   usePrice,
		ModelRatio: modelRatio,
		GroupRatio: groupRatio,
	}

	quota, clamp := calculateAudioQuota(quotaInfo)
	noteQuotaClamp(relayInfo, clamp)
	if tieredOk {
		quota = tieredQuota
	}

	totalTokens := usage.TotalTokens
	var logContent string
	if !usePrice {
		logContent = fmt.Sprintf("模型倍率 %.2f，补全倍率 %.2f，音频倍率 %.2f，音频补全倍率 %.2f，分组倍率 %.2f",
			modelRatio, completionRatio.InexactFloat64(), audioRatio.InexactFloat64(), audioCompletionRatio.InexactFloat64(), groupRatio)
	} else {
		logContent = fmt.Sprintf("模型价格 %.2f，分组倍率 %.2f", modelPrice, groupRatio)
	}

	// record all the consume log even if quota is 0
	if totalTokens == 0 {
		// in this case, must be some error happened
		// we cannot just return, because we may have to return the pre-consumed quota
		quota = 0
		logContent += "（可能是上游超时）"
		logger.LogError(ctx, fmt.Sprintf("total tokens is 0, cannot consume quota, userId %d, channelId %d, "+
			"tokenId %d, model %s， pre-consumed quota %d", relayInfo.UserId, relayInfo.ChannelId, relayInfo.TokenId, modelName, relayInfo.FinalPreConsumedQuota))
	} else {
		model.UpdateUserUsedQuotaAndRequestCount(relayInfo.UserId, quota)
		model.UpdateChannelUsedQuota(relayInfo.ChannelId, quota)
	}

	setSubscriptionTokens(relayInfo, usage.InputTokens, usage.OutputTokens)
	if err := SettleBilling(ctx, relayInfo, quota); err != nil {
		logger.LogError(ctx, "error settling billing: "+err.Error())
	}

	logModel := modelName
	if extraContent != "" {
		logContent += ", " + extraContent
	}
	other := GenerateWssOtherInfo(ctx, relayInfo, usage, modelRatio, groupRatio,
		completionRatio.InexactFloat64(), audioRatio.InexactFloat64(), audioCompletionRatio.InexactFloat64(), modelPrice, relayInfo.PriceData.GroupRatioInfo.GroupSpecialRatio)
	if tieredResult != nil {
		InjectTieredBillingInfo(other, relayInfo, tieredResult)
	}
	attachQuotaSaturation(ctx, relayInfo, other)
	model.RecordConsumeLog(ctx, relayInfo.UserId, model.RecordConsumeLogParams{
		ReferralAdjustment: relayInfo.ReferralAdjustment,
		ChannelId:          relayInfo.ChannelId,
		PromptTokens:       usage.InputTokens,
		CompletionTokens:   usage.OutputTokens,
		ModelName:          logModel,
		TokenName:          tokenName,
		Quota:              quota,
		Content:            logContent,
		TokenId:            relayInfo.TokenId,
		UseTimeSeconds:     int(useTimeSeconds),
		IsStream:           relayInfo.IsStream,
		Group:              relayInfo.UsingGroup,
		Other:              other,
	})
}

func CalcOpenRouterCacheCreateTokens(usage dto.Usage, priceData types.PriceData) int {
	if priceData.CacheCreationRatio == 1 {
		return 0
	}
	quotaPrice := priceData.ModelRatio / common.QuotaPerUnit
	promptCacheCreatePrice := quotaPrice * priceData.CacheCreationRatio
	promptCacheReadPrice := quotaPrice * priceData.CacheRatio
	completionPrice := quotaPrice * priceData.CompletionRatio

	cost, _ := usage.Cost.(float64)
	totalPromptTokens := float64(usage.PromptTokens)
	completionTokens := float64(usage.CompletionTokens)
	promptCacheReadTokens := float64(usage.PromptTokensDetails.CachedTokens)

	return int(math.Round((cost -
		totalPromptTokens*quotaPrice +
		promptCacheReadTokens*(quotaPrice-promptCacheReadPrice) -
		completionTokens*completionPrice) /
		(promptCacheCreatePrice - quotaPrice)))
}

func PostAudioConsumeQuota(ctx *gin.Context, relayInfo *relaycommon.RelayInfo, usage *dto.Usage, extraContent string) {

	var tieredUsedVars map[string]bool
	if snap := relayInfo.TieredBillingSnapshot; snap != nil {
		tieredUsedVars = billingexpr.UsedVars(snap.ExprString)
	}
	var tieredResult *billingexpr.TieredResult
	tieredOk, tieredQuota, tieredRes := TryTieredSettle(relayInfo, BuildTieredTokenParams(usage, false, tieredUsedVars))
	if tieredOk {
		tieredResult = tieredRes
	}

	relayInfo.ResponseEndTime = time.Now()
	useTimeSeconds := relayInfo.ResponseEndTime.Sub(relayInfo.StartTime) / time.Second
	textInputTokens := usage.PromptTokensDetails.TextTokens
	textOutTokens := usage.CompletionTokenDetails.TextTokens

	audioInputTokens := usage.PromptTokensDetails.AudioTokens
	audioOutTokens := usage.CompletionTokenDetails.AudioTokens

	tokenName := ctx.GetString("token_name")
	completionRatio := decimal.NewFromFloat(ratio_setting.GetCompletionRatio(relayInfo.OriginModelName))
	audioRatio := decimal.NewFromFloat(ratio_setting.GetAudioRatio(relayInfo.OriginModelName))
	audioCompletionRatio := decimal.NewFromFloat(ratio_setting.GetAudioCompletionRatio(relayInfo.OriginModelName))

	modelRatio := relayInfo.PriceData.ModelRatio
	groupRatio := relayInfo.PriceData.GroupRatioInfo.GroupRatio
	modelPrice := relayInfo.PriceData.ModelPrice
	usePrice := relayInfo.PriceData.UsePrice

	quotaInfo := QuotaInfo{
		InputDetails: TokenDetails{
			TextTokens:  textInputTokens,
			AudioTokens: audioInputTokens,
		},
		OutputDetails: TokenDetails{
			TextTokens:  textOutTokens,
			AudioTokens: audioOutTokens,
		},
		ModelName:  relayInfo.OriginModelName,
		UsePrice:   usePrice,
		ModelRatio: modelRatio,
		GroupRatio: groupRatio,
	}

	quota, clamp := calculateAudioQuota(quotaInfo)
	noteQuotaClamp(relayInfo, clamp)
	if tieredOk {
		quota = tieredQuota
	}

	totalTokens := usage.TotalTokens
	var logContent string
	if !usePrice {
		logContent = fmt.Sprintf("模型倍率 %.2f，补全倍率 %.2f，音频倍率 %.2f，音频补全倍率 %.2f，分组倍率 %.2f",
			modelRatio, completionRatio.InexactFloat64(), audioRatio.InexactFloat64(), audioCompletionRatio.InexactFloat64(), groupRatio)
	} else {
		logContent = fmt.Sprintf("模型价格 %.2f，分组倍率 %.2f", modelPrice, groupRatio)
	}

	// record all the consume log even if quota is 0
	if totalTokens == 0 {
		// in this case, must be some error happened
		// we cannot just return, because we may have to return the pre-consumed quota
		quota = 0
		logContent += "（可能是上游超时）"
		logger.LogError(ctx, fmt.Sprintf("total tokens is 0, cannot consume quota, userId %d, channelId %d, "+
			"tokenId %d, model %s， pre-consumed quota %d", relayInfo.UserId, relayInfo.ChannelId, relayInfo.TokenId, relayInfo.OriginModelName, relayInfo.FinalPreConsumedQuota))
	} else {
		model.UpdateUserUsedQuotaAndRequestCount(relayInfo.UserId, quota)
		model.UpdateChannelUsedQuota(relayInfo.ChannelId, quota)
	}

	setSubscriptionTokens(relayInfo, usagePromptTokens(usage), usageCompletionTokens(usage))
	if err := SettleBilling(ctx, relayInfo, quota); err != nil {
		logger.LogError(ctx, "error settling billing: "+err.Error())
	}

	logModel := relayInfo.OriginModelName
	if extraContent != "" {
		logContent += ", " + extraContent
	}
	other := GenerateAudioOtherInfo(ctx, relayInfo, usage, modelRatio, groupRatio,
		completionRatio.InexactFloat64(), audioRatio.InexactFloat64(), audioCompletionRatio.InexactFloat64(), modelPrice, relayInfo.PriceData.GroupRatioInfo.GroupSpecialRatio)
	if tieredResult != nil {
		InjectTieredBillingInfo(other, relayInfo, tieredResult)
	}
	attachQuotaSaturation(ctx, relayInfo, other)
	model.RecordConsumeLog(ctx, relayInfo.UserId, model.RecordConsumeLogParams{
		ReferralAdjustment: relayInfo.ReferralAdjustment,
		ChannelId:          relayInfo.ChannelId,
		PromptTokens:       usage.PromptTokens,
		CompletionTokens:   usage.CompletionTokens,
		ModelName:          logModel,
		TokenName:          tokenName,
		Quota:              quota,
		Content:            logContent,
		TokenId:            relayInfo.TokenId,
		UseTimeSeconds:     int(useTimeSeconds),
		IsStream:           relayInfo.IsStream,
		Group:              relayInfo.UsingGroup,
		Other:              other,
	})
	sample := usagePerformanceSample(usage)
	sample.CacheUnavailable = sample.CacheUnavailable || common.GetContextKeyBool(ctx, constant.ContextKeyLocalCountTokens)
	perfmetrics.RecordRelaySample(relayInfo, sample)
}

func PreConsumeTokenQuota(relayInfo *relaycommon.RelayInfo, quota int) error {
	if quota < 0 {
		return errors.New("quota 不能为负数！")
	}
	if relayInfo.IsPlayground {
		return nil
	}
	//if relayInfo.TokenUnlimited {
	//	return nil
	//}
	token, err := model.GetTokenByKey(relayInfo.TokenKey, false)
	if err != nil {
		return err
	}
	if !relayInfo.TokenUnlimited && token.RemainQuota < quota {
		return fmt.Errorf("token quota is not enough, token remain quota: %s, need quota: %s", logger.FormatQuota(token.RemainQuota), logger.FormatQuota(quota))
	}
	err = model.DecreaseTokenQuota(relayInfo.TokenId, relayInfo.TokenKey, quota)
	if err != nil {
		return err
	}
	return nil
}

func PostConsumeQuota(relayInfo *relaycommon.RelayInfo, quota int, preConsumedQuota int, sendEmail bool) (err error) {

	// 1) Consume from wallet quota OR subscription item
	if relayInfo != nil && relayInfo.BillingSource == BillingSourceSubscription {
		if relayInfo.SubscriptionId == 0 {
			return errors.New("subscription id is missing")
		}
		delta := int64(quota)
		if delta != 0 {
			if err := model.PostConsumeUserSubscriptionDelta(relayInfo.SubscriptionId, delta); err != nil {
				return err
			}
			relayInfo.SubscriptionPostDelta += delta
		}
	} else {
		// Wallet
		if quota > 0 {
			err = model.DecreaseUserQuota(relayInfo.UserId, quota, false)
		} else {
			err = model.IncreaseUserQuota(relayInfo.UserId, -quota, false)
		}
		if err != nil {
			return err
		}
	}

	if !relayInfo.IsPlayground {
		if quota > 0 {
			err = model.DecreaseTokenQuota(relayInfo.TokenId, relayInfo.TokenKey, quota)
		} else {
			err = model.IncreaseTokenQuota(relayInfo.TokenId, relayInfo.TokenKey, -quota)
		}
		if err != nil {
			return err
		}
	}

	if sendEmail {
		if (quota + preConsumedQuota) != 0 {
			checkAndSendQuotaNotify(relayInfo, quota, preConsumedQuota)
		}
	}

	return nil
}

func checkAndSendQuotaNotify(relayInfo *relaycommon.RelayInfo, quota int, preConsumedQuota int) {
	gopool.Go(func() {
		userSetting := relayInfo.UserSetting
		threshold := common.QuotaRemindThreshold
		if userSetting.QuotaWarningThreshold != 0 {
			threshold = int(userSetting.QuotaWarningThreshold)
		}

		consumeQuota := quota + preConsumedQuota
		remainingQuota := relayInfo.UserQuota - consumeQuota
		if remainingQuota < 0 {
			remainingQuota = 0
		}
		if remainingQuota < threshold {
			remainDisplay := logger.FormatQuota(remainingQuota)
			thresholdDisplay := logger.FormatQuota(threshold)
			topUpLink := PaymentReturnURL("/wallet")

			var title string
			var content string
			var values []interface{}

			notifyType := userSetting.NotifyType
			if notifyType == "" {
				notifyType = dto.NotifyTypeEmail
			}

			if notifyType == dto.NotifyTypeBark {
				title = "您的账户余额即将用尽"
				content = "{{value}}，剩余余额：{{value}}（预警阈值：{{value}}），请及时充值"
				values = []interface{}{title, remainDisplay, thresholdDisplay}
			} else if notifyType == dto.NotifyTypeGotify {
				title = "您的账户余额即将用尽"
				content = "{{value}}，当前剩余余额 {{value}}，已低于预警阈值 {{value}}，请及时充值。"
				values = []interface{}{title, remainDisplay, thresholdDisplay}
			} else if notifyType == dto.NotifyTypeWebhook {
				title = "账户余额不足提醒"
				content = "账户剩余余额 {{value}}，低于预警阈值 {{value}}，请及时充值。充值链接：{{value}}"
				values = []interface{}{remainDisplay, thresholdDisplay, topUpLink}
			} else {
				// Email: render rich branded HTML card
				accountLabel := fmt.Sprintf("用户 #%d", relayInfo.UserId)
				if u, err := model.GetUserById(relayInfo.UserId, false); err == nil && u != nil && u.Username != "" {
					accountLabel = u.Username
				}
				title = fmt.Sprintf("【%s】账户余额不足提醒（当前剩余 %s）", common.SystemName, remainDisplay)
				summary := []common.EmailKV{
					{Label: "账号", Value: accountLabel},
					{Label: "当前剩余余额", Value: remainDisplay, Tone: common.EmailSeverityDanger},
					{Label: "余额预警阈值", Value: thresholdDisplay},
				}
				if relayInfo.OriginModelName != "" {
					summary = append(summary, common.EmailKV{Label: "最近调用模型", Value: relayInfo.OriginModelName})
				}
				var action *common.EmailAction
				if topUpLink != "" {
					action = &common.EmailAction{Label: "立即前往钱包充值", URL: topUpLink}
				}
				content = common.RenderEmailHTML(common.EmailTemplate{
					Severity: common.EmailSeverityWarning,
					Badge:    "余额不足提醒",
					Title:    "您的账户余额已低于预警阈值",
					Subtitle: "为避免正在运行的 API 服务或应用中断，请尽快补充账户余额。",
					Summary:  summary,
					Sections: []common.EmailSection{
						{
							Title: "说明与建议",
							Bullets: []string{
								fmt.Sprintf("当前可用余额为 %s，已低于您设置的预警阈值 %s。", remainDisplay, thresholdDisplay),
								"余额耗尽后，新的模型调用将返回余额不足错误。",
								"您也可以在「个人设置 → 通知设置」中随时调整余额预警阈值或通知方式。",
							},
						},
					},
					Action: action,
				})
			}

			err := NotifyUser(relayInfo.UserId, relayInfo.UserEmail, relayInfo.UserSetting, dto.NewNotify(dto.NotifyTypeQuotaExceed, title, content, values))
			if err != nil {
				common.SysError(fmt.Sprintf("failed to send quota notify to user %d: %s", relayInfo.UserId, err.Error()))
			}
		}
	})
}

func checkAndSendSubscriptionQuotaNotify(relayInfo *relaycommon.RelayInfo) {
	gopool.Go(func() {
		if relayInfo == nil {
			return
		}
		if relayInfo.SubscriptionId == 0 || relayInfo.SubscriptionAmountTotal <= 0 {
			return
		}
		if len(relayInfo.SubscriptionAllocations) > 0 && relayInfo.SubscriptionAllocations[0].BillingUnit != model.SubscriptionUnitQuota {
			// Wallet warning thresholds are monetary and cannot be compared with counts.
			return
		}

		userSetting := relayInfo.UserSetting
		threshold := common.QuotaRemindThreshold
		if userSetting.QuotaWarningThreshold != 0 {
			threshold = int(userSetting.QuotaWarningThreshold)
		}

		usedAfter := relayInfo.SubscriptionAmountUsedAfterPreConsume + relayInfo.SubscriptionPostDelta
		remaining := relayInfo.SubscriptionAmountTotal - usedAfter
		if remaining < 0 {
			remaining = 0
		}
		if remaining >= int64(threshold) {
			return
		}

		remainDisplay := logger.FormatQuota(int(remaining))
		totalDisplay := logger.FormatQuota(int(relayInfo.SubscriptionAmountTotal))
		thresholdDisplay := logger.FormatQuota(threshold)
		topUpLink := PaymentReturnURL("/wallet")

		var title string
		var content string
		var values []interface{}
		notifyType := userSetting.NotifyType
		if notifyType == "" {
			notifyType = dto.NotifyTypeEmail
		}

		if notifyType == dto.NotifyTypeBark {
			title = "您的订阅额度即将用尽"
			content = "{{value}}，剩余订阅额度：{{value}} / {{value}}，请及时续费或充值"
			values = []interface{}{title, remainDisplay, totalDisplay}
		} else if notifyType == dto.NotifyTypeGotify {
			title = "您的订阅额度即将用尽"
			content = "{{value}}，当前剩余订阅额度为 {{value}}（总额度 {{value}}），请及时续费或充值。"
			values = []interface{}{title, remainDisplay, totalDisplay}
		} else if notifyType == dto.NotifyTypeWebhook {
			title = "订阅额度不足提醒"
			content = "当前剩余订阅额度 {{value}} / {{value}}，低于预警阈值 {{value}}。充值/续费链接：{{value}}"
			values = []interface{}{remainDisplay, totalDisplay, thresholdDisplay, topUpLink}
		} else {
			accountLabel := fmt.Sprintf("用户 #%d", relayInfo.UserId)
			if u, err := model.GetUserById(relayInfo.UserId, false); err == nil && u != nil && u.Username != "" {
				accountLabel = u.Username
			}
			title = fmt.Sprintf("【%s】订阅额度即将用尽（当前剩余 %s）", common.SystemName, remainDisplay)
			summary := []common.EmailKV{
				{Label: "账号", Value: accountLabel},
				{Label: "剩余订阅额度", Value: remainDisplay, Tone: common.EmailSeverityDanger},
				{Label: "订阅周期总额度", Value: totalDisplay},
				{Label: "预警阈值", Value: thresholdDisplay},
			}
			var action *common.EmailAction
			if topUpLink != "" {
				action = &common.EmailAction{Label: "前往钱包充值或续费", URL: topUpLink}
			}
			content = common.RenderEmailHTML(common.EmailTemplate{
				Severity: common.EmailSeverityWarning,
				Badge:    "订阅额度预警",
				Title:    "您的订阅套餐剩余额度即将用尽",
				Subtitle: "为避免影响业务连续性，建议及时升级订阅套餐或确保钱包余额充足以自动承接。",
				Summary:  summary,
				Sections: []common.EmailSection{
					{
						Title: "说明与建议",
						Bullets: []string{
							fmt.Sprintf("当前订阅周期剩余额度 %s（总额度 %s），已低于预警阈值 %s。", remainDisplay, totalDisplay, thresholdDisplay),
							"订阅额度耗尽后将按平台规则切换至钱包余额或拒绝请求。",
						},
					},
				},
				Action: action,
			})
		}

		if err := NotifyUser(relayInfo.UserId, relayInfo.UserEmail, relayInfo.UserSetting, dto.NewNotify(dto.NotifyTypeQuotaExceed, title, content, values)); err != nil {
			common.SysError(fmt.Sprintf("failed to send subscription quota notify to user %d: %s", relayInfo.UserId, err.Error()))
		}
	})
}
