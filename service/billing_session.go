package service

import (
	"errors"
	"fmt"
	"net/http"
	"strings"
	"sync"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/types"

	"github.com/bytedance/gopkg/util/gopool"
	"github.com/gin-gonic/gin"
)

// ---------------------------------------------------------------------------
// BillingSession — 统一计费会话
// ---------------------------------------------------------------------------

// BillingSession 封装单次请求的预扣费/结算/退款生命周期。
// 实现 relaycommon.BillingSettler 接口。
type BillingSession struct {
	relayInfo        *relaycommon.RelayInfo
	funding          FundingSource
	preConsumedQuota int    // 实际预扣额度（信任用户可能为 0）
	tokenConsumed    int    // 令牌额度实际扣减量
	extraReserved    int    // 发送前补充预扣的额度
	trusted          bool   // 是否命中信任额度旁路
	fundingSettled   bool   // funding.Settle 已成功，资金来源已提交
	settled          bool   // Settle 全部完成（资金 + 令牌）
	refunded         bool   // Refund 已调用
	releaseRateLimit func() // 可选套餐并发释放钩子
	mu               sync.Mutex
}

func (s *BillingSession) releaseLimitsLocked() {
	if s.releaseRateLimit != nil {
		fn := s.releaseRateLimit
		s.releaseRateLimit = nil
		fn()
	}
}

// Settle 根据实际消耗额度进行结算。
// 资金来源和令牌额度分两步提交：若资金来源已提交但令牌调整失败，
// 会标记 fundingSettled 防止 Refund 对已提交的资金来源执行退款。
func (s *BillingSession) Settle(actualQuota int) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.settled || s.refunded {
		return nil
	}
	if actualQuota < 0 || actualQuota > common.MaxQuota {
		return errors.New("invalid settlement quota")
	}
	defer s.releaseLimitsLocked()

	if !s.fundingSettled {
		// Some transports only report the final group at settlement.
		if hf, ok := s.funding.(*HybridFunding); ok && (hf.metered() || hf.groupChanged(s.relayInfo.UsingGroup)) {
			if err := hf.reconcile(s.relayInfo.UsingGroup, actualQuota, s.relayInfo.SubscriptionActualTokens, true); err != nil {
				return err
			}
		} else if err := s.funding.Settle(actualQuota - s.preConsumedQuota); err != nil {
			return err
		}
		s.fundingSettled = true
	}

	// 2) 调整令牌额度（按原始 tokenConsumed 与 actualQuota 的差额）
	tokenDelta := actualQuota - s.tokenConsumed
	var tokenErr error
	if !s.relayInfo.IsPlayground && tokenDelta != 0 {
		if tokenDelta > 0 {
			tokenErr = model.DecreaseTokenQuota(s.relayInfo.TokenId, s.relayInfo.TokenKey, tokenDelta)
		} else {
			tokenErr = model.IncreaseTokenQuota(s.relayInfo.TokenId, s.relayInfo.TokenKey, -tokenDelta)
		}
		if tokenErr != nil {
			// 资金来源已提交，令牌调整失败只能记录日志；标记 settled 防止 Refund 误退资金
			common.SysLog(fmt.Sprintf("error adjusting token quota after funding settled (userId=%d, tokenId=%d, delta=%d): %s",
				s.relayInfo.UserId, s.relayInfo.TokenId, tokenDelta, tokenErr.Error()))
		} else {
			s.tokenConsumed = actualQuota
		}
	}

	// 3) 同步最终的计费结果到 RelayInfo（用于日志、任务绑定、通知）
	if _, ok := s.funding.(*HybridFunding); ok {
		s.syncRelayInfo()
	}
	s.settled = true
	return tokenErr
}

// Refund 退还所有预扣费，幂等安全，异步执行。
func (s *BillingSession) Refund(c *gin.Context) {
	s.mu.Lock()
	s.releaseLimitsLocked()
	if s.settled || s.refunded || !s.needsRefundLocked() {
		s.mu.Unlock()
		return
	}
	s.refunded = true
	s.mu.Unlock()

	logger.LogInfo(c, fmt.Sprintf("用户 %d 请求失败, 返还预扣费（token_quota=%s, funding=%s）",
		s.relayInfo.UserId,
		logger.FormatQuota(s.tokenConsumed),
		s.funding.Source(),
	))

	// 复制需要的值到闭包中
	tokenId := s.relayInfo.TokenId
	tokenKey := s.relayInfo.TokenKey
	isPlayground := s.relayInfo.IsPlayground
	tokenConsumed := s.tokenConsumed
	funding := s.funding

	gopool.Go(func() {
		// 1) 退还资金来源
		if err := funding.Refund(); err != nil {
			common.SysLog("error refunding billing source: " + err.Error())
		}
		// 2) 退还令牌额度
		if tokenConsumed > 0 && !isPlayground {
			if err := model.IncreaseTokenQuota(tokenId, tokenKey, tokenConsumed); err != nil {
				common.SysLog("error refunding token quota: " + err.Error())
			}
		}
	})
}

// NeedsRefund 返回是否存在需要退还的预扣状态。
func (s *BillingSession) NeedsRefund() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.needsRefundLocked()
}

func (s *BillingSession) needsRefundLocked() bool {
	if s.settled || s.refunded || s.fundingSettled {
		// fundingSettled 时资金来源已提交结算，不能再退预扣费
		return false
	}
	if s.tokenConsumed > 0 {
		return true
	}
	switch f := s.funding.(type) {
	case *HybridFunding:
		return len(f.allocations) > 0 || f.subPreConsumed > 0 || f.walletConsumed > 0
	case *SubscriptionFunding:
		return f.preConsumed > 0
	case *WalletFunding:
		return f.consumed > 0
	}
	return false
}

// GetPreConsumedQuota 返回实际预扣的额度。
func (s *BillingSession) GetPreConsumedQuota() int {
	return s.preConsumedQuota
}

// RebindGroup rechecks funding and admission before sending a cross-group retry.
func (s *BillingSession) RebindGroup() *types.NewAPIError {
	s.mu.Lock()
	defer s.mu.Unlock()
	hf, ok := s.funding.(*HybridFunding)
	if !ok || s.fundingSettled || s.refunded || !hf.groupChanged(s.relayInfo.UsingGroup) {
		return nil
	}
	if err := hf.reconcile(s.relayInfo.UsingGroup, s.preConsumedQuota, hf.estimatedTokens, false); err != nil {
		return billingFundingError(err)
	}
	s.syncRelayInfo()
	return nil
}

func billingFundingError(err error) *types.NewAPIError {
	var apiErr *types.NewAPIError
	if errors.As(err, &apiErr) {
		return apiErr
	}
	if errors.Is(err, ErrInsufficientHybridQuota) || errors.Is(err, model.ErrSubscriptionWalletInsufficient) ||
		strings.Contains(err.Error(), "no active subscription") || strings.Contains(err.Error(), "subscription quota insufficient") {
		return types.NewErrorWithStatusCode(err, types.ErrorCodeInsufficientUserQuota, http.StatusForbidden, types.ErrOptionWithSkipRetry(), types.ErrOptionWithNoRecordErrorLog())
	}
	return types.NewError(err, types.ErrorCodeUpdateDataError, types.ErrOptionWithSkipRetry())
}

func (s *BillingSession) Reserve(targetQuota int) error {
	return s.reserve(targetQuota, 0)
}

// A realtime connection can accumulate raw tokens even at a flat price.
func (s *BillingSession) reserve(targetQuota, targetTokens int) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.settled || s.fundingSettled || s.refunded || s.trusted {
		return nil
	}
	if targetQuota <= s.preConsumedQuota {
		hf, ok := s.funding.(*HybridFunding)
		if !ok || !hf.metered() || targetTokens <= hf.estimatedTokens {
			return nil
		}
		targetQuota = s.preConsumedQuota
	}
	delta := targetQuota - s.preConsumedQuota

	switch funding := s.funding.(type) {
	case *HybridFunding:
		if funding.metered() {
			// Raising the price estimate does not create another request.
			if err := s.reserveToken(delta); err != nil {
				return err
			}
			targetTokens = max(targetTokens, funding.estimatedTokens)
			if err := funding.reconcile(funding.usingGroup, targetQuota, targetTokens, false); err != nil {
				if delta > 0 && !s.relayInfo.IsPlayground {
					if rbErr := model.IncreaseTokenQuota(s.relayInfo.TokenId, s.relayInfo.TokenKey, delta); rbErr != nil {
						common.SysError("API key quota rollback failed: " + rbErr.Error())
					}
				}
				return billingFundingError(err)
			}
			funding.estimatedTokens = targetTokens
			break
		}
		subAdded, walletAdded, err := funding.ReserveExtra(delta)
		if err != nil {
			return billingFundingError(err)
		}
		if err := s.reserveToken(delta); err != nil {
			funding.RollbackExtra(subAdded, walletAdded)
			return err
		}
	case *WalletFunding:
		if err := model.DecreaseUserQuota(funding.userId, delta, false); err != nil {
			return types.NewError(err, types.ErrorCodeUpdateDataError, types.ErrOptionWithSkipRetry())
		}
		funding.consumed += delta
		if err := s.reserveToken(delta); err != nil {
			if rbErr := model.IncreaseUserQuota(funding.userId, delta, false); rbErr != nil {
				common.SysLog("error rolling back wallet funding reserve: " + rbErr.Error())
			} else {
				funding.consumed -= delta
			}
			return err
		}
	case *SubscriptionFunding:
		if err := model.AdjustSubscriptionReservation(funding.requestId, funding.subscriptionId, int64(delta)); err != nil {
			return types.NewErrorWithStatusCode(
				fmt.Errorf("订阅额度不足或未配置订阅: %s", err.Error()),
				types.ErrorCodeInsufficientUserQuota,
				http.StatusForbidden,
				types.ErrOptionWithSkipRetry(),
				types.ErrOptionWithNoRecordErrorLog(),
			)
		}
		if err := s.reserveToken(delta); err != nil {
			_ = model.AdjustSubscriptionReservation(funding.requestId, funding.subscriptionId, -int64(delta))
			return err
		}
	default:
		return types.NewError(fmt.Errorf("unsupported funding source: %s", s.funding.Source()), types.ErrorCodeUpdateDataError, types.ErrOptionWithSkipRetry())
	}

	s.preConsumedQuota += delta
	s.tokenConsumed += delta
	s.extraReserved += delta
	s.syncRelayInfo()
	return nil
}

// ---------------------------------------------------------------------------
// PreConsume — 统一预扣费入口（含信任额度旁路）
// ---------------------------------------------------------------------------

// preConsume 执行预扣费：信任检查 -> 令牌预扣 -> 资金来源预扣。
// 任一步骤失败时原子回滚已完成的步骤。
func (s *BillingSession) preConsume(c *gin.Context, quota int) *types.NewAPIError {
	effectiveQuota := quota

	// ---- 信任额度旁路 ----
	if s.shouldTrust(c) {
		s.trusted = true
		effectiveQuota = 0
		logger.LogInfo(c, fmt.Sprintf("用户 %d 额度充足, 信任且不需要预扣费 (funding=%s)", s.relayInfo.UserId, s.funding.Source()))
	} else if effectiveQuota > 0 {
		logger.LogInfo(c, fmt.Sprintf("用户 %d 需要预扣费 %s (funding=%s)", s.relayInfo.UserId, logger.FormatQuota(effectiveQuota), s.funding.Source()))
	}

	// ---- 1) 预扣令牌额度 ----
	if effectiveQuota > 0 {
		if err := PreConsumeTokenQuota(s.relayInfo, effectiveQuota); err != nil {
			s.releaseLimitsLocked()
			return types.NewErrorWithStatusCode(err, types.ErrorCodePreConsumeTokenQuotaFailed, http.StatusForbidden, types.ErrOptionWithSkipRetry(), types.ErrOptionWithNoRecordErrorLog())
		}
		s.tokenConsumed = effectiveQuota
	}

	// ---- 2) 预扣资金来源 ----
	if err := s.funding.PreConsume(effectiveQuota); err != nil {
		s.releaseLimitsLocked()
		// 预扣费失败，回滚令牌额度
		if s.tokenConsumed > 0 && !s.relayInfo.IsPlayground {
			if rollbackErr := model.IncreaseTokenQuota(s.relayInfo.TokenId, s.relayInfo.TokenKey, s.tokenConsumed); rollbackErr != nil {
				common.SysLog(fmt.Sprintf("error rolling back token quota (userId=%d, tokenId=%d, amount=%d, fundingErr=%s): %s",
					s.relayInfo.UserId, s.relayInfo.TokenId, s.tokenConsumed, err.Error(), rollbackErr.Error()))
			}
			s.tokenConsumed = 0
		}
		return billingFundingError(err)
	}

	s.preConsumedQuota = effectiveQuota

	// ---- 同步 RelayInfo 字段 ----
	s.syncRelayInfo()

	return nil
}

func (s *BillingSession) reserveToken(delta int) error {
	if delta <= 0 || s.relayInfo.IsPlayground {
		return nil
	}
	if err := PreConsumeTokenQuota(s.relayInfo, delta); err != nil {
		return types.NewErrorWithStatusCode(err, types.ErrorCodePreConsumeTokenQuotaFailed, http.StatusForbidden, types.ErrOptionWithSkipRetry(), types.ErrOptionWithNoRecordErrorLog())
	}
	return nil
}

// shouldTrust 统一信任额度检查：仅在纯钱包（无活跃订阅）路径下启用。
func (s *BillingSession) shouldTrust(c *gin.Context) bool {
	if s.relayInfo.ForcePreConsume {
		return false
	}
	trustQuota := common.GetTrustQuota()
	if trustQuota <= 0 {
		return false
	}
	tokenTrusted := s.relayInfo.TokenUnlimited
	if !tokenTrusted {
		tokenQuota := c.GetInt("token_quota")
		tokenTrusted = tokenQuota > trustQuota
	}
	if !tokenTrusted {
		return false
	}
	if _, ok := s.funding.(*WalletFunding); ok {
		return s.relayInfo.UserQuota > trustQuota
	}
	return false
}

func toAllocationLogs(allocs []model.SubscriptionAllocation) []relaycommon.SubscriptionAllocationLog {
	if len(allocs) == 0 {
		return nil
	}
	out := make([]relaycommon.SubscriptionAllocationLog, 0, len(allocs))
	for _, a := range allocs {
		cycles := make([]relaycommon.SubscriptionWindowCycleLog, 0, len(a.WindowCycles))
		for _, wc := range a.WindowCycles {
			cycles = append(cycles, relaycommon.SubscriptionWindowCycleLog{
				WindowKey:  wc.WindowKey,
				UsageCycle: wc.UsageCycle,
			})
		}
		out = append(out, relaycommon.SubscriptionAllocationLog{
			BillingUnit:        a.BillingUnit,
			CoveredQuota:       a.CoveredQuota,
			UserSubscriptionId: a.UserSubscriptionId,
			PlanId:             a.PlanId,
			PlanTitle:          a.PlanTitle,
			UsageCycle:         a.UsageCycle,
			PreConsumed:        a.PreConsumed,
			Consumed:           a.Consumed,
			AmountTotal:        a.AmountTotal,
			AmountUsedAfter:    a.AmountUsedAfter,
			WindowCycles:       cycles,
		})
	}
	return out
}

func (s *BillingSession) syncRelayInfo() {
	info := s.relayInfo
	info.FinalPreConsumedQuota = s.preConsumedQuota
	info.BillingSource = s.funding.Source()

	switch f := s.funding.(type) {
	case *HybridFunding:
		info.WalletQuotaDeducted = int64(f.walletConsumed)
		info.WalletFallbackReason = f.fallbackReason
		reserved, consumed := f.subPreConsumed, f.subFinalUsed
		if f.metered() {
			// Logs use native units. A monetary contribution to the same
			// request belongs only in the per-subscription breakdown.
			first := f.allocations[0]
			consumed = 0
			for _, a := range f.allocations {
				if a.BillingUnit == first.BillingUnit {
					consumed += a.Consumed
				}
			}
			reserved = consumed
			if s.fundingSettled && info.SubscriptionId == first.UserSubscriptionId {
				reserved = info.SubscriptionPreConsumed
			}
		}
		info.SubscriptionPreConsumed = reserved
		info.SubscriptionPostDelta = consumed - reserved
		info.ReferralAdjustment = 0
		for _, a := range f.allocations {
			info.ReferralAdjustment += a.ReferralAdjustment
		}
		info.SubscriptionAllocations = toAllocationLogs(f.allocations)
		if len(f.allocations) > 0 {
			first := f.allocations[0]
			info.SubscriptionId = first.UserSubscriptionId
			info.SubscriptionUsageCycle = first.UsageCycle
			info.SubscriptionPlanId = first.PlanId
			info.SubscriptionPlanTitle = first.PlanTitle
			info.SubscriptionAmountTotal = first.AmountTotal
			if !s.fundingSettled || !f.metered() {
				info.SubscriptionAmountUsedAfterPreConsume = first.AmountUsedAfter - info.SubscriptionPostDelta
			} else {
				info.SubscriptionAmountUsedAfterPreConsume = first.AmountUsedAfter - (first.Consumed - first.PreConsumed)
			}
		} else {
			info.SubscriptionId = 0
			info.SubscriptionUsageCycle = 0
			info.SubscriptionPlanId = 0
			info.SubscriptionPlanTitle = ""
			info.SubscriptionAmountTotal = 0
			info.SubscriptionAmountUsedAfterPreConsume = 0
		}
	case *SubscriptionFunding:
		info.SubscriptionId = f.subscriptionId
		info.SubscriptionUsageCycle = f.usageCycle
		info.SubscriptionPreConsumed = f.preConsumed + int64(s.extraReserved)
		info.SubscriptionPostDelta = 0
		info.SubscriptionAmountTotal = f.AmountTotal
		info.SubscriptionAmountUsedAfterPreConsume = f.AmountUsedAfter + int64(s.extraReserved)
		info.SubscriptionPlanId = f.PlanId
		info.SubscriptionPlanTitle = f.PlanTitle
		info.WalletQuotaDeducted = 0
	default:
		info.SubscriptionId = 0
		info.SubscriptionUsageCycle = 0
		info.SubscriptionPreConsumed = 0
		info.SubscriptionPostDelta = 0
		info.SubscriptionAllocations = nil
		info.WalletQuotaDeducted = int64(s.preConsumedQuota)
	}
}

// ---------------------------------------------------------------------------
// NewBillingSession 工厂 — 固定优先订阅榨干，不足由钱包补足
// ---------------------------------------------------------------------------

// NewBillingSession 创建计费会话：
// 全局固定策略：优先命中符合分组+模型范围的有效订阅，将订阅扣至 0，不足部分自动由钱包补足；
// 无有效订阅或不在套餐范围内的请求直接走钱包余额。
func NewBillingSession(c *gin.Context, relayInfo *relaycommon.RelayInfo, preConsumedQuota int) (*BillingSession, *types.NewAPIError) {
	if relayInfo == nil {
		return nil, types.NewError(fmt.Errorf("relayInfo is nil"), types.ErrorCodeInvalidRequest, types.ErrOptionWithSkipRetry())
	}

	tryWalletOnly := func() (*BillingSession, *types.NewAPIError) {
		userQuota, err := model.GetUserQuota(relayInfo.UserId, false)
		if err != nil {
			return nil, types.NewError(err, types.ErrorCodeQueryDataError, types.ErrOptionWithSkipRetry())
		}
		if userQuota <= 0 {
			return nil, types.NewErrorWithStatusCode(
				fmt.Errorf("用户额度不足, 剩余额度: %s", logger.FormatQuota(userQuota)),
				types.ErrorCodeInsufficientUserQuota, http.StatusForbidden,
				types.ErrOptionWithSkipRetry(), types.ErrOptionWithNoRecordErrorLog())
		}
		if userQuota-preConsumedQuota < 0 {
			return nil, types.NewErrorWithStatusCode(
				fmt.Errorf("预扣费额度失败, 用户剩余额度: %s, 需要预扣费额度: %s", logger.FormatQuota(userQuota), logger.FormatQuota(preConsumedQuota)),
				types.ErrorCodeInsufficientUserQuota, http.StatusForbidden,
				types.ErrOptionWithSkipRetry(), types.ErrOptionWithNoRecordErrorLog())
		}
		relayInfo.UserQuota = userQuota

		session := &BillingSession{
			relayInfo: relayInfo,
			funding:   &WalletFunding{userId: relayInfo.UserId},
		}
		if apiErr := session.preConsume(c, preConsumedQuota); apiErr != nil {
			return nil, apiErr
		}
		return session, nil
	}

	hasSub, subCheckErr := model.HasActiveUserSubscription(relayInfo.UserId)
	if subCheckErr != nil {
		return nil, types.NewError(subCheckErr, types.ErrorCodeQueryDataError, types.ErrOptionWithSkipRetry())
	}
	if !hasSub {
		return tryWalletOnly()
	}

	modelType := ""
	if relayInfo.OriginModelName != "" {
		modelType = model.GetModelCapabilities(relayInfo.OriginModelName).ModelType
	}

	// Keep an out-of-scope wallet reservation eligible for a later group
	// retry. The locked cascade determines which plans actually contribute.
	estimated := max(1, relayInfo.SubscriptionEstimatedTokens, relayInfo.GetEstimatePromptTokens())
	// Task prices and image placeholders are not token measurements.
	if relayInfo.TaskRelayInfo != nil || relayInfo.RelayFormat == types.RelayFormatOpenAIImage {
		estimated = 0
	}
	funding := &HybridFunding{
		estimatedTokens: estimated,
		requestId:       relayInfo.RequestId,
		userId:          relayInfo.UserId,
		usingGroup:      relayInfo.UsingGroup,
		modelName:       relayInfo.OriginModelName,
		modelType:       modelType,
		limits:          subscriptionLimits{requestID: relayInfo.RequestId},
	}
	session := &BillingSession{
		relayInfo:        relayInfo,
		funding:          funding,
		releaseRateLimit: funding.limits.rollback,
	}
	// Paid requests can round to zero. Reserve the smallest unit so that
	// an exhausted subscription cannot bypass the wallet balance check.
	if apiErr := session.preConsume(c, max(1, preConsumedQuota)); apiErr != nil {
		return nil, apiErr
	}
	session.releaseRateLimit = funding.limits.release
	return session, nil
}
