package model

import (
	"errors"
	"fmt"
	"math"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

const (
	subscriptionRefundPending = "refund_pending"
	subscriptionRefunded      = "refunded"
)

func (sub *UserSubscription) refundLocked() bool {
	return sub.Status == subscriptionRefundPending || sub.Status == subscriptionRefunded
}

func (sub *UserSubscription) startNewUsageCycle() {
	sub.LifetimeUsed = max(sub.AmountUsed, sub.LifetimeUsed)
	sub.AmountUsed = 0
	sub.UsageCycle++
}

// A request crossing a reset still belongs to its original billing cycle.
// Never take a late reversal out of another request's new-cycle allowance.
func (sub *UserSubscription) adjustUsage(delta, cycle int64) error {
	if sub.refundLocked() {
		return errors.New("订阅正在退款或已退款")
	}
	if sub.LifetimeUsed < 0 || sub.AmountUsed < 0 || cycle < 0 || cycle > sub.UsageCycle {
		return errors.New("invalid subscription usage")
	}
	lifetime := max(sub.LifetimeUsed, sub.AmountUsed)
	if delta > 0 && lifetime > math.MaxInt64-delta {
		return errors.New("subscription usage overflow")
	}
	if cycle == sub.UsageCycle {
		next := max(int64(0), sub.AmountUsed+delta)
		if sub.AmountTotal > 0 && next > sub.AmountTotal {
			return fmt.Errorf("subscription used exceeds total, used=%d total=%d", next, sub.AmountTotal)
		}
		sub.AmountUsed = next
	}
	sub.LifetimeUsed = max(sub.AmountUsed, lifetime+delta)
	return nil
}

// Additional reservations and final settlement share the pre-consume row.
// A refund cannot slip between the last delta and the settlement marker.
func AdjustSubscriptionReservation(requestID string, subscriptionID int, delta int64) error {
	return updateSubscriptionReservation(requestID, subscriptionID, delta, "reserved")
}

func SettleSubscriptionPreConsume(requestID string, subscriptionID int, delta int64) error {
	return updateSubscriptionReservation(requestID, subscriptionID, delta, "settled")
}

func RefundSubscriptionPreConsume(requestID string) error {
	return updateSubscriptionReservation(requestID, 0, 0, "refunded")
}

func updateSubscriptionReservation(requestID string, subscriptionID int, delta int64, status string) error {
	if requestID == "" || (status != "refunded" && subscriptionID <= 0) {
		return errors.New("invalid subscription reservation")
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		// Match refund preparation and pre-consumption: lock the entitlement
		// before its reservation. A zero-delta settlement needs only the latter.
		var sub UserSubscription
		if status == "refunded" {
			var binding SubscriptionPreConsumeRecord
			if err := tx.Select("user_subscription_id", "status").Where("request_id = ?", requestID).Take(&binding).Error; err != nil {
				return err
			}
			if binding.Status == status {
				return nil
			}
			subscriptionID = binding.UserSubscriptionId
		}
		if status == "refunded" || delta != 0 {
			if subscriptionID <= 0 {
				return errors.New("invalid subscription reservation")
			}
			if err := lockForUpdate(tx).First(&sub, subscriptionID).Error; err != nil {
				return err
			}
		}
		var record SubscriptionPreConsumeRecord
		if err := lockForUpdate(tx).Where("request_id = ?", requestID).First(&record).Error; err != nil {
			return err
		}
		if record.UserSubscriptionId != subscriptionID {
			return errors.New("subscription reservation mismatch")
		}
		if status != "reserved" && record.Status == status {
			return nil
		}
		if record.Status != "reserved" && !(record.Status == "consumed" && status == "refunded") {
			return errors.New("subscription reservation already closed")
		}
		if record.PreConsumed < 0 {
			return errors.New("invalid subscription reservation amount")
		}
		if status == "refunded" {
			delta = -record.PreConsumed
		}
		if delta < -record.PreConsumed || (delta > 0 && record.PreConsumed > math.MaxInt64-delta) {
			return errors.New("invalid subscription settlement")
		}
		if delta != 0 {
			if err := sub.adjustUsage(delta, record.UsageCycle); err != nil {
				return err
			}
			if err := tx.Save(&sub).Error; err != nil {
				return err
			}
		}
		if status == "reserved" {
			record.PreConsumed += delta
		}
		record.Status = status
		return tx.Save(&record).Error
	})
}

// RefundSubscriptionTaskPayment reverses a task funded by a plan and its
// wallet overage. Both sides move together, using the original billing cycle.
func RefundSubscriptionTaskPayment(userID, subID int, cycle, planRefund int64, walletRefund int) error {
	if userID <= 0 || subID <= 0 || planRefund <= 0 || walletRefund < 0 || walletRefund > common.MaxQuota {
		return errors.New("invalid task payment reversal")
	}
	err := DB.Transaction(func(tx *gorm.DB) error {
		if walletRefund > 0 {
			result := tx.Model(&User{}).Where("id = ? AND quota <= ?", userID, common.MaxQuota-walletRefund).
				UpdateColumn("quota", gorm.Expr("quota + ?", walletRefund))
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected != 1 {
				return errors.New("wallet reversal exceeds available capacity")
			}
		}
		var sub UserSubscription
		if err := lockForUpdate(tx).Where("user_id = ?", userID).First(&sub, subID).Error; err != nil {
			return err
		}
		if max(sub.LifetimeUsed, sub.AmountUsed) < planRefund || (cycle == sub.UsageCycle && sub.AmountUsed < planRefund) {
			return errors.New("task reversal exceeds subscription usage")
		}
		if err := sub.adjustUsage(-planRefund, cycle); err != nil {
			return err
		}
		return tx.Save(&sub).Error
	})
	if err == nil && walletRefund > 0 {
		_ = invalidateUserCache(userID)
	}
	return err
}
