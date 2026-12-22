package service

import (
	"errors"
	"fmt"
	"time"

	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
)

var ErrInsufficientHybridQuota = errors.New("insufficient quota across subscriptions and wallet")

// ---------------------------------------------------------------------------
// FundingSource — 资金来源接口（钱包 / 订阅 / 混合）
// ---------------------------------------------------------------------------

// FundingSource 抽象了预扣费的资金来源。
type FundingSource interface {
	// Source 返回资金来源标识："wallet"、"subscription" 或 "hybrid"
	Source() string
	// PreConsume 从该资金来源预扣 amount 额度
	PreConsume(amount int) error
	// Settle 根据差额调整资金来源（正数补扣，负数退还）
	Settle(delta int) error
	// Refund 退还所有预扣费
	Refund() error
}

// ---------------------------------------------------------------------------
// WalletFunding — 钱包资金来源实现
// ---------------------------------------------------------------------------

type WalletFunding struct {
	userId   int
	consumed int // 实际预扣的用户额度
}

func (w *WalletFunding) Source() string { return BillingSourceWallet }

func (w *WalletFunding) PreConsume(amount int) error {
	if amount <= 0 {
		return nil
	}
	if err := model.DecreaseUserQuota(w.userId, amount, false); err != nil {
		return err
	}
	w.consumed = amount
	return nil
}

func (w *WalletFunding) Settle(delta int) error {
	if delta == 0 {
		return nil
	}
	if delta > 0 {
		return model.DecreaseUserQuota(w.userId, delta, false)
	}
	return model.IncreaseUserQuota(w.userId, -delta, false)
}

func (w *WalletFunding) Refund() error {
	if w.consumed <= 0 {
		return nil
	}
	// IncreaseUserQuota 是 quota += N 的非幂等操作，不能重试，否则会多退额度。
	return model.IncreaseUserQuota(w.userId, w.consumed, false)
}

// ---------------------------------------------------------------------------
// HybridFunding — 订阅优先榨干 + 钱包差额补足（全局统一资金来源）
// ---------------------------------------------------------------------------

type HybridFunding struct {
	requestId      string
	userId         int
	usingGroup     string
	modelName      string
	modelType      string
	allocations    []model.SubscriptionAllocation
	subPreConsumed int64
	subFinalUsed   int64
	walletConsumed int
	fallbackReason string
}

func (h *HybridFunding) Source() string {
	switch {
	case h.subFinalUsed > 0 && h.walletConsumed > 0:
		return BillingSourceHybrid
	case h.subFinalUsed > 0:
		return BillingSourceSubscription
	default:
		return BillingSourceWallet
	}
}

func (h *HybridFunding) PreConsume(amount int) error {
	if amount <= 0 {
		return nil
	}
	res, err := model.PreConsumeUserSubscriptionsCascade(h.requestId, h.userId, h.usingGroup, h.modelName, h.modelType, int64(amount))
	if err != nil {
		return err
	}
	h.allocations = res.Allocations
	h.subPreConsumed = res.TotalPreConsumed
	h.subFinalUsed = res.TotalPreConsumed
	h.fallbackReason = res.FallbackReason

	walletNeed := int(res.RemainingForWallet)
	if walletNeed <= 0 {
		return nil
	}

	userQuota, err := model.GetUserQuota(h.userId, false)
	if err != nil {
		if h.subPreConsumed > 0 {
			_ = refundWithRetry(func() error {
				return model.RefundSubscriptionCascade(h.requestId)
			})
			h.resetSubscriptionState()
		}
		return err
	}
	if userQuota < walletNeed {
		if h.subPreConsumed > 0 {
			_ = refundWithRetry(func() error {
				return model.RefundSubscriptionCascade(h.requestId)
			})
			h.resetSubscriptionState()
		}
		return fmt.Errorf("%w: 用户剩余额度: %s, 需要补扣钱包额度: %s",
			ErrInsufficientHybridQuota, logger.FormatQuota(userQuota), logger.FormatQuota(walletNeed))
	}
	if err := model.DecreaseUserQuota(h.userId, walletNeed, false); err != nil {
		if h.subPreConsumed > 0 {
			_ = refundWithRetry(func() error {
				return model.RefundSubscriptionCascade(h.requestId)
			})
			h.resetSubscriptionState()
		}
		return err
	}
	h.walletConsumed = walletNeed
	return nil
}

func (h *HybridFunding) resetSubscriptionState() {
	h.allocations = nil
	h.subPreConsumed = 0
	h.subFinalUsed = 0
}

// RebindGroupBeforeSettle handles the rare auto-group cross-group retry case where
// the final executed group no longer matches the subscriptions reserved during pre-consume.
// Returns an adjustment to preConsumed delta if subscriptions were refunded.
func (h *HybridFunding) RebindGroupBeforeSettle(newUsingGroup string) (int64, error) {
	if newUsingGroup == "" || newUsingGroup == h.usingGroup {
		return 0, nil
	}
	if h.subPreConsumed <= 0 {
		h.usingGroup = newUsingGroup
		return 0, nil
	}
	// Verify whether all currently reserved subscriptions still match newUsingGroup.
	allStillMatch := true
	for _, alloc := range h.allocations {
		var sub model.UserSubscription
		if err := model.DB.First(&sub, alloc.UserSubscriptionId).Error; err != nil {
			allStillMatch = false
			break
		}
		if !sub.MatchesScope(newUsingGroup, h.modelName, h.modelType) {
			allStillMatch = false
			break
		}
	}
	if allStillMatch {
		h.usingGroup = newUsingGroup
		return 0, nil
	}
	// Group left the subscription scope: refund the previous subscription reservations
	// and re-settle under the new group.
	refunded := h.subPreConsumed
	if err := refundWithRetry(func() error {
		return model.RefundSubscriptionCascade(h.requestId)
	}); err != nil {
		return 0, err
	}
	h.resetSubscriptionState()
	h.usingGroup = newUsingGroup
	return refunded, nil
}

func (h *HybridFunding) ReserveExtra(extra int) (int64, int, error) {
	if extra <= 0 {
		return 0, 0, nil
	}
	subAdded, err := model.ReserveAdditionalSubscriptionCascade(h.requestId, h.userId, h.usingGroup, h.modelName, h.modelType, int64(extra))
	if err != nil {
		return 0, 0, err
	}
	walletExtra := extra - int(subAdded)
	if walletExtra > 0 {
		userQuota, qErr := model.GetUserQuota(h.userId, false)
		if qErr != nil {
			if subAdded > 0 {
				_ = model.RollbackSubscriptionCascadeReserve(h.requestId, subAdded)
			}
			return 0, 0, qErr
		}
		if userQuota < walletExtra {
			if subAdded > 0 {
				_ = model.RollbackSubscriptionCascadeReserve(h.requestId, subAdded)
			}
			return 0, 0, fmt.Errorf("%w: 用户剩余额度: %s, 需要补充预扣钱包额度: %s",
				ErrInsufficientHybridQuota, logger.FormatQuota(userQuota), logger.FormatQuota(walletExtra))
		}
		if err := model.DecreaseUserQuota(h.userId, walletExtra, false); err != nil {
			if subAdded > 0 {
				_ = model.RollbackSubscriptionCascadeReserve(h.requestId, subAdded)
			}
			return 0, 0, err
		}
		h.walletConsumed += walletExtra
	}
	h.subPreConsumed += subAdded
	h.subFinalUsed += subAdded
	return subAdded, walletExtra, nil
}

func (h *HybridFunding) RollbackExtra(subAdded int64, walletAdded int) {
	if walletAdded > 0 {
		if err := model.IncreaseUserQuota(h.userId, walletAdded, false); err == nil {
			h.walletConsumed = max(0, h.walletConsumed-walletAdded)
		}
	}
	if subAdded > 0 {
		if err := model.RollbackSubscriptionCascadeReserve(h.requestId, subAdded); err == nil {
			h.subPreConsumed = max(int64(0), h.subPreConsumed-subAdded)
			h.subFinalUsed = max(int64(0), h.subFinalUsed-subAdded)
		}
	}
}

func (h *HybridFunding) Settle(delta int) error {
	if delta == 0 {
		if len(h.allocations) > 0 || h.subPreConsumed > 0 {
			_, updated, err := model.SettleSubscriptionCascade(h.requestId, h.userId, h.usingGroup, h.modelName, h.modelType, 0)
			if err != nil {
				return err
			}
			if updated != nil {
				h.allocations = updated
			}
		}
		return nil
	}

	// Negative delta: refund wallet FIRST, then refund subscriptions in reverse order.
	if delta < 0 {
		toRefund := -delta
		walletRefund := min(toRefund, h.walletConsumed)
		subRefund := toRefund - walletRefund

		if walletRefund > 0 {
			if err := model.IncreaseUserQuota(h.userId, walletRefund, false); err != nil {
				return err
			}
			h.walletConsumed -= walletRefund
		}
		if len(h.allocations) > 0 || h.subPreConsumed > 0 {
			applied, updated, err := model.SettleSubscriptionCascade(h.requestId, h.userId, h.usingGroup, h.modelName, h.modelType, -int64(subRefund))
			if err != nil {
				return err
			}
			h.subFinalUsed = max(int64(0), h.subFinalUsed+applied)
			h.allocations = updated
		}
		return nil
	}

	// Positive delta: drain remaining matching subscriptions FIRST, then cover remainder from wallet.
	applied, updated, err := model.SettleSubscriptionCascade(h.requestId, h.userId, h.usingGroup, h.modelName, h.modelType, int64(delta))
	if err != nil {
		return err
	}
	h.subFinalUsed += applied
	h.allocations = updated

	walletExtra := delta - int(applied)
	if walletExtra > 0 {
		if err := model.DecreaseUserQuota(h.userId, walletExtra, false); err != nil {
			return err
		}
		h.walletConsumed += walletExtra
	}
	return nil
}

func (h *HybridFunding) Refund() error {
	var firstErr error
	if h.subPreConsumed > 0 || len(h.allocations) > 0 {
		if err := refundWithRetry(func() error {
			return model.RefundSubscriptionCascade(h.requestId)
		}); err != nil {
			firstErr = err
		}
	}
	if h.walletConsumed > 0 {
		if err := model.IncreaseUserQuota(h.userId, h.walletConsumed, false); err != nil && firstErr == nil {
			firstErr = err
		}
	}
	return firstErr
}

// ---------------------------------------------------------------------------
// SubscriptionFunding — 保留向后兼容单订阅实现（仅供旧代码引用）
// ---------------------------------------------------------------------------

type SubscriptionFunding struct {
	requestId      string
	userId         int
	modelName      string
	amount         int64
	usageCycle     int64
	subscriptionId int
	preConsumed    int64
	AmountTotal     int64
	AmountUsedAfter int64
	PlanId          int
	PlanTitle       string
}

func (s *SubscriptionFunding) Source() string { return BillingSourceSubscription }

func (s *SubscriptionFunding) PreConsume(_ int) error {
	res, err := model.PreConsumeUserSubscription(s.requestId, s.userId, s.modelName, 0, s.amount)
	if err != nil {
		return err
	}
	s.subscriptionId = res.UserSubscriptionId
	s.usageCycle = res.UsageCycle
	s.preConsumed = res.PreConsumed
	s.AmountTotal = res.AmountTotal
	s.AmountUsedAfter = res.AmountUsedAfter
	if planInfo, err := model.GetSubscriptionPlanInfoByUserSubscriptionId(res.UserSubscriptionId); err == nil && planInfo != nil {
		s.PlanId = planInfo.PlanId
		s.PlanTitle = planInfo.PlanTitle
	}
	return nil
}

func (s *SubscriptionFunding) Settle(delta int) error {
	return model.SettleSubscriptionPreConsume(s.requestId, s.subscriptionId, int64(delta))
}

func (s *SubscriptionFunding) Refund() error {
	if s.preConsumed <= 0 {
		return nil
	}
	return refundWithRetry(func() error {
		return model.RefundSubscriptionPreConsume(s.requestId)
	})
}

// refundWithRetry 尝试多次执行退款操作以提高成功率，只能用于基于事务的退款函数！！！！！！
// try to refund with retries, only for refund functions based on transactions!!!
func refundWithRetry(fn func() error) error {
	if fn == nil {
		return nil
	}
	const maxAttempts = 3
	var lastErr error
	for i := 0; i < maxAttempts; i++ {
		if err := fn(); err == nil {
			return nil
		} else {
			lastErr = err
		}
		if i < maxAttempts-1 {
			time.Sleep(time.Duration(200*(i+1)) * time.Millisecond)
		}
	}
	return lastErr
}
