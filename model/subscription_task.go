package model

import (
	"errors"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

// Positive deltas collect delivered usage. A negative delta can only return
// previously charged wallet quota, never the value of a plan allowance.
func adjustSubscriptionWalletTx(tx *gorm.DB, userID, delta int) error {
	if delta == 0 {
		return nil
	}
	q := tx.Model(&User{}).Where("id = ?", userID)
	if delta < 0 {
		q = q.Where("quota <= ?", common.MaxQuota+delta)
	}
	result := q.UpdateColumn("quota", gorm.Expr("quota - ?", delta))
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return errors.New("subscription wallet adjustment failed")
	}
	return nil
}

func (sp TaskSubscriptionSplit) reservation() *SubscriptionPreConsumeRecord {
	return &SubscriptionPreConsumeRecord{
		UserSubscriptionId: sp.UserSubscriptionId,
		PreConsumed:        sp.PaidQuota, UsageCycle: sp.UsageCycle,
		WindowCyclesJSON: MarshalWindowCycleRefs(sp.WindowCycles),
	}
}

// AdjustSubscriptionTaskFunding changes the actual payment and its durable
// breakdown together. The terminal transition's wallet guard stays held.
func AdjustSubscriptionTaskFunding(task *Task, delta int, modelName, modelType string) error {
	if task == nil || task.UserId <= 0 || task.Quota <= 0 || delta < -task.Quota || delta > common.MaxQuota-task.Quota {
		return errors.New("invalid task payment adjustment")
	}
	p := task.PrivateData
	splits := append([]TaskSubscriptionSplit(nil), p.SubscriptionSplits...)
	legacy := len(splits) == 0
	if legacy {
		// Before per-plan splits were stored, a pure subscription task's
		// entire original charge belonged to its one recorded entitlement.
		if delta <= 0 || p.BillingSource != "subscription" || p.SubscriptionId <= 0 {
			return errors.New("missing task subscription split")
		}
		splits = []TaskSubscriptionSplit{{
			UserSubscriptionId: p.SubscriptionId, UsageCycle: p.SubscriptionUsageCycle, PaidQuota: int64(task.Quota),
		}}
	}
	originalWallet := task.Quota
	used := make(map[int]struct{}, len(splits))
	for _, sp := range splits {
		_, duplicate := used[sp.UserSubscriptionId]
		if duplicate || sp.UserSubscriptionId <= 0 || sp.PaidQuota <= 0 || sp.PaidQuota > int64(originalWallet) {
			return errors.New("invalid task subscription split")
		}
		used[sp.UserSubscriptionId] = struct{}{}
		originalWallet -= int(sp.PaidQuota)
	}
	actual := task.Quota + delta
	walletDelta := 0
	var referralAdjustment int64
	err := DB.Transaction(func(tx *gorm.DB) error {
		if err := lockForUpdate(tx).Select("id").First(&User{}, task.UserId).Error; err != nil {
			return err
		}
		if splits[0].BillingUnit == SubscriptionUnitRequests {
			// A task costs one request, even when its final price changes.
			if len(splits) != 1 || originalWallet != 0 {
				return errors.New("invalid per-request task payment")
			}
			sp := &splits[0]
			var sub UserSubscription
			if err := lockForUpdate(tx).Where("user_id = ?", task.UserId).First(&sub, sp.UserSubscriptionId).Error; err != nil {
				return err
			}
			if sub.BillingUnit != SubscriptionUnitRequests || sub.LifetimeUsed < 1 || sub.refundLocked() {
				return errors.New("invalid per-request task subscription")
			}
			var units int64
			if actual == 0 {
				units = -1
				if err := applySubscriptionRecordDeltaTx(tx, &sub, sp.reservation(), -1, -1); err != nil {
					return err
				}
			}
			// Task price increases enter usage reports, refunds do not.
			adjustment, err := sub.referralUsageTx(tx, units, int64(max(0, delta)))
			if err != nil {
				return err
			}
			referralAdjustment += adjustment
			sp.PaidQuota = int64(actual)
		} else if delta < 0 {
			walletDelta = -min(-delta, originalWallet)
			remaining := int64(walletDelta - delta)
			for i := len(splits) - 1; i >= 0 && remaining > 0; i-- {
				sp := &splits[i]
				var sub UserSubscription
				if err := lockForUpdate(tx).Where("user_id = ?", task.UserId).First(&sub, sp.UserSubscriptionId).Error; err != nil {
					return err
				}
				give := min(remaining, sp.PaidQuota)
				if max(sub.LifetimeUsed, sub.AmountUsed) < give {
					return errors.New("task reversal exceeds subscription usage")
				}
				// A partial reduction still represents one successful request.
				var requests int64
				if give == sp.PaidQuota {
					requests = -1
				}
				if err := applySubscriptionRecordDeltaTx(tx, &sub, sp.reservation(), -give, requests); err != nil {
					return err
				}
				adjustment, err := sub.referralUsageTx(tx, -give, 0)
				if err != nil {
					return err
				}
				referralAdjustment += adjustment
				remaining -= give
				sp.PaidQuota -= give
				if sp.PaidQuota == 0 {
					splits = splits[:i]
				}
			}
		} else {
			now := GetDBTimestampTx(tx)
			need := int64(delta)
			for i := range splits {
				if need == 0 {
					break
				}
				sp := &splits[i]
				var sub UserSubscription
				if err := lockForUpdate(tx).Where("user_id = ?", task.UserId).First(&sub, sp.UserSubscriptionId).Error; err != nil {
					return err
				}
				if legacy {
					var windows []UserSubscriptionWindow
					if err := lockForUpdate(tx).Where("user_subscription_id = ?", sub.Id).Find(&windows).Error; err != nil {
						return err
					}
					// Only a migrated single bucket can be linked to a legacy
					// cycle. Never guess the cycles of newly added windows.
					if len(windows) > 0 {
						if len(windows) != 1 || windows[0].WindowKey != "legacy" || windows[0].UsageCycle != sp.UsageCycle {
							continue
						}
						sp.WindowCycles = []SubscriptionWindowCycleRef{{WindowKey: "legacy", UsageCycle: sp.UsageCycle}}
					}
				}
				take, err := increaseSubscriptionRecordTx(tx, &sub, sp.reservation(), need, now)
				if err != nil {
					return err
				}
				adjustment, err := sub.referralUsageTx(tx, take, take)
				if err != nil {
					return err
				}
				referralAdjustment += adjustment
				sp.PaidQuota += take
				need -= take
			}
			added := &SubscriptionCascadePreConsumeResult{RemainingForWallet: need}
			if err := drainMatchingSubscriptionsTx(tx, task.UserId, task.Group, modelName, modelType, now, used, added); err != nil {
				return err
			}
			for _, a := range added.Allocations {
				adjustment, err := a.subscription.referralUsageTx(tx, a.Consumed, a.CoveredQuota)
				if err != nil {
					return err
				}
				referralAdjustment += adjustment
				splits = append(splits, TaskSubscriptionSplit{
					UserSubscriptionId: a.UserSubscriptionId, PaidQuota: a.Consumed,
					UsageCycle: a.UsageCycle, WindowCycles: a.WindowCycles,
				})
			}
			walletDelta = int(added.RemainingForWallet)
		}

		if err := adjustSubscriptionWalletTx(tx, task.UserId, walletDelta); err != nil {
			return err
		}
		if actual == 0 {
			// A failed task keeps its original charge as the refund audit trail.
			return nil
		}
		p.SubscriptionSplits = splits
		p.SubscriptionPaidQuota = int64(actual - originalWallet - walletDelta)
		p.BillingSource = "subscription"
		if actual > int(p.SubscriptionPaidQuota) {
			p.BillingSource = "hybrid"
		}
		if task.ID == 0 {
			return nil
		}
		result := tx.Model(&Task{}).Where("id = ? AND user_id = ? AND quota = ?", task.ID, task.UserId, task.Quota).
			Updates(map[string]any{"quota": actual, "private_data": p})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return errors.New("task payment has already changed")
		}
		return nil
	})
	if err != nil {
		return err
	}
	task.ReferralAdjustment = referralAdjustment
	if walletDelta != 0 {
		_ = invalidateUserCache(task.UserId)
	}
	if actual > 0 {
		task.Quota, task.PrivateData = actual, p
	}
	return nil
}
