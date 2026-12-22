package model

import (
	"errors"
	"fmt"
	"sort"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

// SubscriptionAllocation captures one subscription's contribution inside a request's billing lifecycle.
type SubscriptionAllocation struct {
	RecordRequestId    string                       `json:"record_request_id"`
	UserSubscriptionId int                          `json:"user_subscription_id"`
	PlanId             int                          `json:"plan_id"`
	PlanTitle          string                       `json:"plan_title"`
	UsageCycle         int64                        `json:"usage_cycle"`
	PreConsumed        int64                        `json:"pre_consumed"`
	Consumed           int64                        `json:"consumed"`
	AmountTotal        int64                        `json:"amount_total"`
	AmountUsedAfter    int64                        `json:"amount_used_after"`
	WindowCycles       []SubscriptionWindowCycleRef `json:"window_cycles,omitempty"`
}

// SubscriptionCascadePreConsumeResult summarizes a multi-subscription cascade pre-consume attempt.
type SubscriptionCascadePreConsumeResult struct {
	Allocations        []SubscriptionAllocation
	TotalPreConsumed   int64
	RemainingForWallet int64
	FallbackReason     string // "" / "no_active" / "scope_mismatch" / "window_exhausted"
	MatchedAnyPlan     bool
	MatchedSubs        []UserSubscription // Matched active subscriptions (for optional rate-limit checks)
}

func cascadeRecordRequestID(baseRequestID string, seq int) string {
	if seq == 0 {
		return baseRequestID
	}
	return fmt.Sprintf("%s:%d", baseRequestID, seq)
}

// activateDueScheduledForUserTx promotes any scheduled subscriptions for a single user whose StartTime <= now.
func activateDueScheduledForUserTx(tx *gorm.DB, userId int, now int64) (bool, error) {
	var due []UserSubscription
	if err := lockForUpdate(tx).
		Where("user_id = ? AND status = ? AND start_time <= ?", userId, SubscriptionStatusScheduled, now).
		Order("start_time asc, id asc").
		Find(&due).Error; err != nil {
		return false, err
	}
	if len(due) == 0 {
		return false, nil
	}
	activated := false
	for i := range due {
		sub := &due[i]
		if sub.EndTime > 0 && sub.EndTime <= now {
			if err := tx.Model(sub).Updates(map[string]any{
				"status":     SubscriptionStatusExpired,
				"updated_at": common.GetTimestamp(),
			}).Error; err != nil {
				return activated, err
			}
			continue
		}
		if err := tx.Model(sub).Updates(map[string]any{
			"status":     SubscriptionStatusActive,
			"updated_at": common.GetTimestamp(),
		}).Error; err != nil {
			return activated, err
		}
		sub.Status = SubscriptionStatusActive
		activated = true
		plan, _ := getSubscriptionPlanByIdTx(tx, sub.PlanId)
		if plan != nil {
			windows, err := EnsureSubscriptionWindowsTx(tx, sub, plan, now, true)
			if err != nil {
				return activated, err
			}
			for j := range windows {
				if AdvanceWindowIfDue(&windows[j], sub.StartTime, sub.EndTime, now, false) {
					if err := tx.Save(&windows[j]).Error; err != nil {
						return activated, err
					}
				}
			}
			if len(windows) > 0 {
				SyncSubscriptionLegacyMirror(sub, windows)
				if err := tx.Save(sub).Error; err != nil {
					return activated, err
				}
			}
		}
		// Apply legacy upgrade group if configured and not already in that group.
		if upgradeGroup := strings.TrimSpace(sub.UpgradeGroup); upgradeGroup != "" {
			if currentGroup, err := getUserGroupByIdTx(tx, userId); err == nil && currentGroup != upgradeGroup {
				if sub.PrevUserGroup == "" {
					sub.PrevUserGroup = currentGroup
					_ = tx.Model(sub).Update("prev_user_group", currentGroup).Error
				}
				_ = tx.Model(&User{}).Where("id = ?", userId).Update("group", upgradeGroup).Error
			}
		}
	}
	return activated, nil
}

// FindMatchingActiveSubscriptions returns active subscriptions for a user that match the given scope,
// ordered by priority: specificity DESC -> plan sort_order DESC -> end_time ASC -> id ASC.
func FindMatchingActiveSubscriptions(userId int, usingGroup, modelName, modelType string) ([]UserSubscription, bool, error) {
	if userId <= 0 {
		return nil, false, nil
	}
	now := GetDBTimestamp()
	var subs []UserSubscription
	if err := DB.Where("user_id = ? AND status IN ? AND start_time <= ? AND end_time > ?",
		userId, []string{SubscriptionStatusActive, SubscriptionStatusScheduled}, now, now).
		Order("end_time asc, id asc").
		Find(&subs).Error; err != nil {
		return nil, false, err
	}
	if len(subs) == 0 {
		return nil, false, nil
	}
	matched := filterAndSortMatchingSubscriptions(nil, subs, usingGroup, modelName, modelType)
	return matched, true, nil
}

func filterAndSortMatchingSubscriptions(tx *gorm.DB, subs []UserSubscription, usingGroup, modelName, modelType string) []UserSubscription {
	type rankedSub struct {
		sub         UserSubscription
		specificity int
		sortOrder   int
	}
	ranked := make([]rankedSub, 0, len(subs))
	for _, s := range subs {
		if !s.MatchesScope(usingGroup, modelName, modelType) {
			continue
		}
		sortOrder := 0
		if plan, err := getSubscriptionPlanByIdTx(tx, s.PlanId); err == nil && plan != nil {
			sortOrder = plan.SortOrder
		}
		ranked = append(ranked, rankedSub{
			sub:         s,
			specificity: s.ScopeSpecificity(),
			sortOrder:   sortOrder,
		})
	}
	sort.Slice(ranked, func(i, j int) bool {
		if ranked[i].specificity != ranked[j].specificity {
			return ranked[i].specificity > ranked[j].specificity
		}
		if ranked[i].sortOrder != ranked[j].sortOrder {
			return ranked[i].sortOrder > ranked[j].sortOrder
		}
		if ranked[i].sub.EndTime != ranked[j].sub.EndTime {
			return ranked[i].sub.EndTime < ranked[j].sub.EndTime
		}
		return ranked[i].sub.Id < ranked[j].sub.Id
	})
	out := make([]UserSubscription, len(ranked))
	for i := range ranked {
		out[i] = ranked[i].sub
	}
	return out
}

func loadExistingCascadeAllocationsTx(tx *gorm.DB, requestId string, userId int) ([]SubscriptionAllocation, bool, error) {
	var records []SubscriptionPreConsumeRecord
	if err := tx.Where("group_request_id = ? OR request_id = ?", requestId, requestId).
		Order("seq asc, id asc").
		Find(&records).Error; err != nil {
		return nil, false, err
	}
	if len(records) == 0 {
		return nil, false, nil
	}
	allocs := make([]SubscriptionAllocation, 0, len(records))
	for _, rec := range records {
		if rec.UserId != userId || rec.Status != "reserved" {
			return nil, true, errors.New("subscription pre-consume unavailable")
		}
		var sub UserSubscription
		if err := tx.Where("id = ?", rec.UserSubscriptionId).First(&sub).Error; err != nil {
			return nil, true, err
		}
		planTitle := ""
		if plan, err := getSubscriptionPlanByIdTx(tx, sub.PlanId); err == nil && plan != nil {
			planTitle = plan.Title
		}
		allocs = append(allocs, SubscriptionAllocation{
			RecordRequestId:    rec.RequestId,
			UserSubscriptionId: sub.Id,
			PlanId:             sub.PlanId,
			PlanTitle:          planTitle,
			UsageCycle:         rec.UsageCycle,
			PreConsumed:        rec.PreConsumed,
			Consumed:           rec.PreConsumed,
			AmountTotal:        sub.AmountTotal,
			AmountUsedAfter:    sub.AmountUsed,
			WindowCycles:       ParseWindowCycleRefs(rec.WindowCyclesJSON),
		})
	}
	return allocs, true, nil
}

// PreConsumeUserSubscriptionsCascade drains all matching active subscriptions in priority order
// (partial drain allowed down to 0 across all multi-window constraints) and returns any remainder
// that must be covered by wallet balance.
func PreConsumeUserSubscriptionsCascade(requestId string, userId int, usingGroup, modelName, modelType string, amount int64) (*SubscriptionCascadePreConsumeResult, error) {
	if userId <= 0 {
		return nil, errors.New("invalid userId")
	}
	if strings.TrimSpace(requestId) == "" {
		return nil, errors.New("requestId is empty")
	}
	if amount <= 0 {
		return &SubscriptionCascadePreConsumeResult{RemainingForWallet: 0}, nil
	}
	now := GetDBTimestamp()
	result := &SubscriptionCascadePreConsumeResult{
		RemainingForWallet: amount,
	}
	activatedScheduled := false

	err := DB.Transaction(func(tx *gorm.DB) error {
		// 1. Idempotency check
		if existing, found, err := loadExistingCascadeAllocationsTx(tx, requestId, userId); err != nil {
			return err
		} else if found {
			var total int64
			for _, a := range existing {
				total += a.PreConsumed
			}
			result.Allocations = existing
			result.TotalPreConsumed = total
			result.RemainingForWallet = max(int64(0), amount-total)
			result.MatchedAnyPlan = true
			return nil
		}

		// 2. Activate any scheduled subscriptions whose start_time <= now
		var actErr error
		activatedScheduled, actErr = activateDueScheduledForUserTx(tx, userId, now)
		if actErr != nil {
			return actErr
		}

		// 3. Lock all active subscriptions for the user
		var subs []UserSubscription
		if err := lockForUpdate(tx).
			Where("user_id = ? AND status = ? AND start_time <= ? AND end_time > ?", userId, SubscriptionStatusActive, now, now).
			Order("end_time asc, id asc").
			Find(&subs).Error; err != nil {
			return err
		}
		if len(subs) == 0 {
			result.FallbackReason = "no_active"
			return nil
		}

		// 4. Filter by scope (group + model + model_type) and rank by priority
		matched := filterAndSortMatchingSubscriptions(tx, subs, usingGroup, modelName, modelType)
		if len(matched) == 0 {
			result.FallbackReason = "scope_mismatch"
			return nil
		}
		result.MatchedAnyPlan = true
		result.MatchedSubs = matched

		// 5. Cascade-drain matched subscriptions until need == 0
		need := amount
		seq := 0
		for i := range matched {
			if need <= 0 {
				break
			}
			sub := matched[i]
			if sub.refundLocked() {
				continue
			}
			plan, err := getSubscriptionPlanByIdTx(tx, sub.PlanId)
			if err != nil {
				return err
			}

			// Ensure and refresh windows without activating idle rolling_on_use yet
			windows, err := EnsureSubscriptionWindowsTx(tx, &sub, plan, now, true)
			if err != nil {
				return err
			}
			if len(windows) > 0 {
				anyAdvanced := false
				for j := range windows {
					if AdvanceWindowIfDue(&windows[j], sub.StartTime, sub.EndTime, now, false) {
						anyAdvanced = true
						if err := tx.Save(&windows[j]).Error; err != nil {
							return err
						}
					}
				}
				if anyAdvanced {
					SyncSubscriptionLegacyMirror(&sub, windows)
				}
			} else if err := maybeResetUserSubscriptionWithPlanTx(tx, &sub, plan, now); err != nil {
				return err
			}

			var avail int64
			if len(windows) > 0 {
				avail, _ = ComputeSubscriptionAvailableQuota(windows, need)
			} else if sub.AmountTotal > 0 {
				avail = max(int64(0), sub.AmountTotal-sub.AmountUsed)
			} else {
				avail = need
			}
			if avail <= 0 {
				continue
			}

			take := min(need, avail)
			// Activate any idle rolling_on_use windows now that this subscription is actually used
			windowCycles := make([]SubscriptionWindowCycleRef, 0, len(windows))
			for j := range windows {
				_ = AdvanceWindowIfDue(&windows[j], sub.StartTime, sub.EndTime, now, true)
				if err := AdjustWindowUsage(&windows[j], take, 1, windows[j].UsageCycle); err != nil {
					return err
				}
				if err := tx.Save(&windows[j]).Error; err != nil {
					return err
				}
				windowCycles = append(windowCycles, SubscriptionWindowCycleRef{
					WindowKey:  windows[j].WindowKey,
					UsageCycle: windows[j].UsageCycle,
				})
			}

			if len(windows) > 0 {
				SyncSubscriptionLegacyMirror(&sub, windows)
				sub.LifetimeUsed = max(sub.AmountUsed, sub.LifetimeUsed+take)
			} else {
				if err := sub.adjustUsage(take, sub.UsageCycle); err != nil {
					return err
				}
			}
			if err := tx.Save(&sub).Error; err != nil {
				return err
			}

			recReqID := cascadeRecordRequestID(requestId, seq)
			record := &SubscriptionPreConsumeRecord{
				RequestId:          recReqID,
				GroupRequestId:     requestId,
				Seq:                seq,
				UserId:             userId,
				UserSubscriptionId: sub.Id,
				PreConsumed:        take,
				Status:             "reserved",
				UsageCycle:         sub.UsageCycle,
				WindowCyclesJSON:   MarshalWindowCycleRefs(windowCycles),
			}
			if err := tx.Create(record).Error; err != nil {
				return err
			}

			planTitle := ""
			if plan != nil {
				planTitle = plan.Title
			}
			result.Allocations = append(result.Allocations, SubscriptionAllocation{
				RecordRequestId:    recReqID,
				UserSubscriptionId: sub.Id,
				PlanId:             sub.PlanId,
				PlanTitle:          planTitle,
				UsageCycle:         sub.UsageCycle,
				PreConsumed:        take,
				Consumed:           take,
				AmountTotal:        sub.AmountTotal,
				AmountUsedAfter:    sub.AmountUsed,
				WindowCycles:       windowCycles,
			})
			result.TotalPreConsumed += take
			need -= take
			seq++
		}

		result.RemainingForWallet = need
		if result.TotalPreConsumed == 0 && result.MatchedAnyPlan {
			result.FallbackReason = "window_exhausted"
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	if activatedScheduled {
		InvalidateUserSubscriptionGroupCache(userId)
	}
	return result, nil
}

// applySubscriptionRecordDeltaTx adjusts a single subscription reservation (and its multi-windows)
// by delta (positive = consume more, negative = refund) and updates record status.
func applySubscriptionRecordDeltaTx(tx *gorm.DB, sub *UserSubscription, record *SubscriptionPreConsumeRecord, delta int64, requestDelta int64) error {
	if delta == 0 && requestDelta == 0 {
		return nil
	}
	if sub.refundLocked() {
		return errors.New("订阅正在退款或已退款")
	}
	prevLifetime := max(sub.LifetimeUsed, sub.AmountUsed)
	windowCycles := ParseWindowCycleRefs(record.WindowCyclesJSON)
	if len(windowCycles) > 0 {
		cycleMap := make(map[string]int64, len(windowCycles))
		for _, ref := range windowCycles {
			cycleMap[ref.WindowKey] = ref.UsageCycle
		}
		var windows []UserSubscriptionWindow
		if err := lockForUpdate(tx).
			Where("user_subscription_id = ?", sub.Id).
			Order("sort_order asc, id asc").
			Find(&windows).Error; err != nil {
			return err
		}
		windowMutated := false
		for i := range windows {
			expectedCycle, ok := cycleMap[windows[i].WindowKey]
			if !ok || expectedCycle != windows[i].UsageCycle {
				continue
			}
			if err := AdjustWindowUsage(&windows[i], delta, requestDelta, expectedCycle); err != nil {
				return err
			}
			if err := tx.Save(&windows[i]).Error; err != nil {
				return err
			}
			windowMutated = true
		}
		if windowMutated && len(windows) > 0 {
			SyncSubscriptionLegacyMirror(sub, windows)
		}
		nextLifetime := max(int64(0), prevLifetime+delta)
		sub.LifetimeUsed = max(sub.AmountUsed, nextLifetime)
	} else {
		if err := sub.adjustUsage(delta, record.UsageCycle); err != nil {
			return err
		}
	}
	return tx.Save(sub).Error
}

// SettleSubscriptionCascade settles all subscription reservations for a request.
//   - If subDelta == 0: closes all reservations as "settled".
//   - If subDelta < 0: refunds (-subDelta) across reservations in reverse order (LIFO) and closes all as "settled".
//   - If subDelta > 0: attempts to charge up to subDelta across already-reserved subscriptions first,
//     then cascades into any other matching active subscriptions for (usingGroup, modelName, modelType).
//     Returns appliedDelta (<= subDelta); any remaining (subDelta - appliedDelta) must be charged to wallet.
func SettleSubscriptionCascade(requestId string, userId int, usingGroup, modelName, modelType string, subDelta int64) (int64, []SubscriptionAllocation, error) {
	if strings.TrimSpace(requestId) == "" {
		return 0, nil, errors.New("requestId is empty")
	}
	now := GetDBTimestamp()
	var applied int64
	var finalAllocs []SubscriptionAllocation

	err := DB.Transaction(func(tx *gorm.DB) error {
		var records []SubscriptionPreConsumeRecord
		if err := lockForUpdate(tx).
			Where("group_request_id = ? OR request_id = ?", requestId, requestId).
			Order("seq asc, id asc").
			Find(&records).Error; err != nil {
			return err
		}

		// Map record index -> locked subscription
		subsById := make(map[int]*UserSubscription, len(records))
		for _, rec := range records {
			if _, exists := subsById[rec.UserSubscriptionId]; exists {
				continue
			}
			var sub UserSubscription
			if err := lockForUpdate(tx).First(&sub, rec.UserSubscriptionId).Error; err != nil {
				return err
			}
			subsById[sub.Id] = &sub
		}

		// Verify open state / idempotency
		allSettled := len(records) > 0
		for _, rec := range records {
			if rec.Status != "settled" {
				allSettled = false
				break
			}
		}
		if allSettled && subDelta == 0 {
			return nil
		}

		// Case 1: Refund part or all of subscription reservations (LIFO order)
		if subDelta < 0 {
			toRefund := -subDelta
			for i := len(records) - 1; i >= 0; i-- {
				rec := &records[i]
				if rec.Status != "reserved" {
					continue
				}
				sub := subsById[rec.UserSubscriptionId]
				if toRefund > 0 && rec.PreConsumed > 0 {
					giveBack := min(toRefund, rec.PreConsumed)
					reqDelta := int64(0)
					if giveBack == rec.PreConsumed {
						reqDelta = -1
					}
					if err := applySubscriptionRecordDeltaTx(tx, sub, rec, -giveBack, reqDelta); err != nil {
						return err
					}
					rec.PreConsumed -= giveBack
					toRefund -= giveBack
					applied -= giveBack
				}
				rec.Status = "settled"
				if err := tx.Save(rec).Error; err != nil {
					return err
				}
			}
		} else if subDelta == 0 {
			for i := range records {
				rec := &records[i]
				if rec.Status != "reserved" {
					continue
				}
				rec.Status = "settled"
				if err := tx.Save(rec).Error; err != nil {
					return err
				}
			}
		} else {
			// Case 2: Positive delta — try draining existing reserved subscriptions first, then any other matching subscriptions
			need := subDelta
			usedSubIds := make(map[int]struct{}, len(records))
			maxSeq := -1
			for i := range records {
				rec := &records[i]
				if rec.Seq > maxSeq {
					maxSeq = rec.Seq
				}
				usedSubIds[rec.UserSubscriptionId] = struct{}{}
				if rec.Status != "reserved" {
					continue
				}
				sub := subsById[rec.UserSubscriptionId]
				if need > 0 && !sub.refundLocked() && sub.Status == SubscriptionStatusActive && sub.EndTime > now {
					avail, err := availableQuotaForRecordTx(tx, sub, rec, need)
					if err != nil {
						return err
					}
					if avail > 0 {
						take := min(need, avail)
						if err := applySubscriptionRecordDeltaTx(tx, sub, rec, take, 0); err != nil {
							return err
						}
						rec.PreConsumed += take
						applied += take
						need -= take
					}
				}
				rec.Status = "settled"
				if err := tx.Save(rec).Error; err != nil {
					return err
				}
			}

			// Cascade into remaining matching active subscriptions if still need > 0
			if need > 0 && userId > 0 {
				var activeSubs []UserSubscription
				if err := lockForUpdate(tx).
					Where("user_id = ? AND status = ? AND start_time <= ? AND end_time > ?", userId, SubscriptionStatusActive, now, now).
					Order("end_time asc, id asc").
					Find(&activeSubs).Error; err != nil {
					return err
				}
				matched := filterAndSortMatchingSubscriptions(tx, activeSubs, usingGroup, modelName, modelType)
				seq := maxSeq + 1
				for i := range matched {
					if need <= 0 {
						break
					}
					sub := matched[i]
					if _, already := usedSubIds[sub.Id]; already {
						continue
					}
					if sub.refundLocked() {
						continue
					}
					plan, err := getSubscriptionPlanByIdTx(tx, sub.PlanId)
					if err != nil {
						return err
					}
					windows, err := EnsureSubscriptionWindowsTx(tx, &sub, plan, now, true)
					if err != nil {
						return err
					}
					for j := range windows {
						if AdvanceWindowIfDue(&windows[j], sub.StartTime, sub.EndTime, now, false) {
							if err := tx.Save(&windows[j]).Error; err != nil {
								return err
							}
						}
					}
					var avail int64
					if len(windows) > 0 {
						avail, _ = ComputeSubscriptionAvailableQuota(windows, need)
					} else if sub.AmountTotal > 0 {
						avail = max(int64(0), sub.AmountTotal-sub.AmountUsed)
					} else {
						avail = need
					}
					if avail <= 0 {
						continue
					}
					take := min(need, avail)
					windowCycles := make([]SubscriptionWindowCycleRef, 0, len(windows))
					for j := range windows {
						_ = AdvanceWindowIfDue(&windows[j], sub.StartTime, sub.EndTime, now, true)
						if err := AdjustWindowUsage(&windows[j], take, 1, windows[j].UsageCycle); err != nil {
							return err
						}
						if err := tx.Save(&windows[j]).Error; err != nil {
							return err
						}
						windowCycles = append(windowCycles, SubscriptionWindowCycleRef{
							WindowKey:  windows[j].WindowKey,
							UsageCycle: windows[j].UsageCycle,
						})
					}
					if len(windows) > 0 {
						SyncSubscriptionLegacyMirror(&sub, windows)
						sub.LifetimeUsed = max(sub.AmountUsed, sub.LifetimeUsed+take)
					} else {
						if err := sub.adjustUsage(take, sub.UsageCycle); err != nil {
							return err
						}
					}
					if err := tx.Save(&sub).Error; err != nil {
						return err
					}
					rec := SubscriptionPreConsumeRecord{
						RequestId:          cascadeRecordRequestID(requestId, seq),
						GroupRequestId:     requestId,
						Seq:                seq,
						UserId:             userId,
						UserSubscriptionId: sub.Id,
						PreConsumed:        take,
						Status:             "settled",
						UsageCycle:         sub.UsageCycle,
						WindowCyclesJSON:   MarshalWindowCycleRefs(windowCycles),
					}
					if err := tx.Create(&rec).Error; err != nil {
						return err
					}
					subCopy := sub
					subsById[sub.Id] = &subCopy
					records = append(records, rec)
					applied += take
					need -= take
					seq++
				}
			}
		}

		// Build final allocations snapshot
		finalAllocs = make([]SubscriptionAllocation, 0, len(records))
		for _, rec := range records {
			if rec.PreConsumed <= 0 {
				continue
			}
			sub := subsById[rec.UserSubscriptionId]
			planTitle := ""
			if sub != nil {
				if plan, err := getSubscriptionPlanByIdTx(tx, sub.PlanId); err == nil && plan != nil {
					planTitle = plan.Title
				}
			}
			alloc := SubscriptionAllocation{
				RecordRequestId:    rec.RequestId,
				UserSubscriptionId: rec.UserSubscriptionId,
				UsageCycle:         rec.UsageCycle,
				PreConsumed:        rec.PreConsumed,
				Consumed:           rec.PreConsumed,
				WindowCycles:       ParseWindowCycleRefs(rec.WindowCyclesJSON),
			}
			if sub != nil {
				alloc.PlanId = sub.PlanId
				alloc.PlanTitle = planTitle
				alloc.AmountTotal = sub.AmountTotal
				alloc.AmountUsedAfter = sub.AmountUsed
			}
			finalAllocs = append(finalAllocs, alloc)
		}
		return nil
	})
	if err != nil {
		return 0, nil, err
	}
	return applied, finalAllocs, nil
}

func availableQuotaForRecordTx(tx *gorm.DB, sub *UserSubscription, rec *SubscriptionPreConsumeRecord, need int64) (int64, error) {
	windowCycles := ParseWindowCycleRefs(rec.WindowCyclesJSON)
	if len(windowCycles) == 0 {
		if sub.AmountTotal <= 0 {
			return need, nil
		}
		if rec.UsageCycle != sub.UsageCycle {
			return 0, nil
		}
		return max(int64(0), sub.AmountTotal-sub.AmountUsed), nil
	}
	cycleMap := make(map[string]int64, len(windowCycles))
	for _, ref := range windowCycles {
		cycleMap[ref.WindowKey] = ref.UsageCycle
	}
	var windows []UserSubscriptionWindow
	if err := tx.Where("user_subscription_id = ?", sub.Id).Order("sort_order asc, id asc").Find(&windows).Error; err != nil {
		return 0, err
	}
	avail := need
	for i := range windows {
		w := &windows[i]
		expectedCycle, ok := cycleMap[w.WindowKey]
		if !ok {
			continue
		}
		// Never charge a later reset cycle for an old reservation's post-settlement overflow.
		if expectedCycle != w.UsageCycle {
			return 0, nil
		}
		if w.QuotaLimit > 0 {
			remain := w.QuotaLimit - w.QuotaUsed
			if remain <= 0 {
				return 0, nil
			}
			if remain < avail {
				avail = remain
			}
		}
	}
	return avail, nil
}

// ReserveAdditionalSubscriptionCascade adds extra pre-consume quota to an in-flight request,
// continuing to drain active matching subscriptions before falling back to wallet.
func ReserveAdditionalSubscriptionCascade(requestId string, userId int, usingGroup, modelName, modelType string, extra int64) (int64, error) {
	if strings.TrimSpace(requestId) == "" || extra <= 0 {
		return 0, nil
	}
	now := GetDBTimestamp()
	var reserved int64
	err := DB.Transaction(func(tx *gorm.DB) error {
		var records []SubscriptionPreConsumeRecord
		if err := lockForUpdate(tx).
			Where("group_request_id = ? OR request_id = ?", requestId, requestId).
			Order("seq asc, id asc").
			Find(&records).Error; err != nil {
			return err
		}
		need := extra
		usedSubIds := make(map[int]struct{}, len(records))
		maxSeq := -1
		for i := range records {
			rec := &records[i]
			if rec.Seq > maxSeq {
				maxSeq = rec.Seq
			}
			usedSubIds[rec.UserSubscriptionId] = struct{}{}
			if rec.Status != "reserved" || need <= 0 {
				continue
			}
			var sub UserSubscription
			if err := lockForUpdate(tx).First(&sub, rec.UserSubscriptionId).Error; err != nil {
				return err
			}
			if sub.refundLocked() || sub.Status != SubscriptionStatusActive || sub.EndTime <= now {
				continue
			}
			avail, err := availableQuotaForRecordTx(tx, &sub, rec, need)
			if err != nil {
				return err
			}
			if avail <= 0 {
				continue
			}
			take := min(need, avail)
			if err := applySubscriptionRecordDeltaTx(tx, &sub, rec, take, 0); err != nil {
				return err
			}
			rec.PreConsumed += take
			if err := tx.Save(rec).Error; err != nil {
				return err
			}
			reserved += take
			need -= take
		}

		if need > 0 && userId > 0 {
			var activeSubs []UserSubscription
			if err := lockForUpdate(tx).
				Where("user_id = ? AND status = ? AND start_time <= ? AND end_time > ?", userId, SubscriptionStatusActive, now, now).
				Order("end_time asc, id asc").
				Find(&activeSubs).Error; err != nil {
				return err
			}
			matched := filterAndSortMatchingSubscriptions(tx, activeSubs, usingGroup, modelName, modelType)
			seq := maxSeq + 1
			for i := range matched {
				if need <= 0 {
					break
				}
				sub := matched[i]
				if _, exists := usedSubIds[sub.Id]; exists || sub.refundLocked() {
					continue
				}
				plan, err := getSubscriptionPlanByIdTx(tx, sub.PlanId)
				if err != nil {
					return err
				}
				windows, err := EnsureSubscriptionWindowsTx(tx, &sub, plan, now, true)
				if err != nil {
					return err
				}
				for j := range windows {
					if AdvanceWindowIfDue(&windows[j], sub.StartTime, sub.EndTime, now, false) {
						if err := tx.Save(&windows[j]).Error; err != nil {
							return err
						}
					}
				}
				var avail int64
				if len(windows) > 0 {
					avail, _ = ComputeSubscriptionAvailableQuota(windows, need)
				} else if sub.AmountTotal > 0 {
					avail = max(int64(0), sub.AmountTotal-sub.AmountUsed)
				} else {
					avail = need
				}
				if avail <= 0 {
					continue
				}
				take := min(need, avail)
				windowCycles := make([]SubscriptionWindowCycleRef, 0, len(windows))
				for j := range windows {
					_ = AdvanceWindowIfDue(&windows[j], sub.StartTime, sub.EndTime, now, true)
					if err := AdjustWindowUsage(&windows[j], take, 1, windows[j].UsageCycle); err != nil {
						return err
					}
					if err := tx.Save(&windows[j]).Error; err != nil {
						return err
					}
					windowCycles = append(windowCycles, SubscriptionWindowCycleRef{
						WindowKey:  windows[j].WindowKey,
						UsageCycle: windows[j].UsageCycle,
					})
				}
				if len(windows) > 0 {
					SyncSubscriptionLegacyMirror(&sub, windows)
					sub.LifetimeUsed = max(sub.AmountUsed, sub.LifetimeUsed+take)
				} else {
					if err := sub.adjustUsage(take, sub.UsageCycle); err != nil {
						return err
					}
				}
				if err := tx.Save(&sub).Error; err != nil {
					return err
				}
				rec := &SubscriptionPreConsumeRecord{
					RequestId:          cascadeRecordRequestID(requestId, seq),
					GroupRequestId:     requestId,
					Seq:                seq,
					UserId:             userId,
					UserSubscriptionId: sub.Id,
					PreConsumed:        take,
					Status:             "reserved",
					UsageCycle:         sub.UsageCycle,
					WindowCyclesJSON:   MarshalWindowCycleRefs(windowCycles),
				}
				if err := tx.Create(rec).Error; err != nil {
					return err
				}
				reserved += take
				need -= take
				seq++
			}
		}
		return nil
	})
	return reserved, err
}

// RefundSubscriptionCascade idempotently refunds all subscription reservations belonging to requestId.
func RefundSubscriptionCascade(requestId string) error {
	if strings.TrimSpace(requestId) == "" {
		return errors.New("invalid subscription reservation")
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		var records []SubscriptionPreConsumeRecord
		if err := lockForUpdate(tx).
			Where("group_request_id = ? OR request_id = ?", requestId, requestId).
			Order("seq desc, id desc").
			Find(&records).Error; err != nil {
			return err
		}
		if len(records) == 0 {
			return nil
		}
		for i := range records {
			rec := &records[i]
			if rec.Status == "refunded" {
				continue
			}
			if rec.Status != "reserved" && rec.Status != "consumed" {
				continue
			}
			var sub UserSubscription
			if err := lockForUpdate(tx).First(&sub, rec.UserSubscriptionId).Error; err != nil {
				return err
			}
			if rec.PreConsumed > 0 {
				if err := applySubscriptionRecordDeltaTx(tx, &sub, rec, -rec.PreConsumed, -1); err != nil {
					return err
				}
			}
			rec.Status = "refunded"
			if err := tx.Save(rec).Error; err != nil {
				return err
			}
		}
		return nil
	})
}

// RollbackSubscriptionCascadeReserve rolls back an extra reserve amount (LIFO) while keeping reservations open.
func RollbackSubscriptionCascadeReserve(requestId string, rollbackAmount int64) error {
	if strings.TrimSpace(requestId) == "" || rollbackAmount <= 0 {
		return nil
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		var records []SubscriptionPreConsumeRecord
		if err := lockForUpdate(tx).
			Where("(group_request_id = ? OR request_id = ?) AND status = ?", requestId, requestId, "reserved").
			Order("seq desc, id desc").
			Find(&records).Error; err != nil {
			return err
		}
		remaining := rollbackAmount
		for i := range records {
			if remaining <= 0 {
				break
			}
			rec := &records[i]
			if rec.PreConsumed <= 0 {
				continue
			}
			var sub UserSubscription
			if err := lockForUpdate(tx).First(&sub, rec.UserSubscriptionId).Error; err != nil {
				return err
			}
			giveBack := min(remaining, rec.PreConsumed)
			reqDelta := int64(0)
			if giveBack == rec.PreConsumed {
				reqDelta = -1
			}
			if err := applySubscriptionRecordDeltaTx(tx, &sub, rec, -giveBack, reqDelta); err != nil {
				return err
			}
			rec.PreConsumed -= giveBack
			if err := tx.Save(rec).Error; err != nil {
				return err
			}
			remaining -= giveBack
		}
		return nil
	})
}

// ActivateDueScheduledSubscriptions promotes scheduled subscriptions whose start_time <= now.
func ActivateDueScheduledSubscriptions(limit int) (int, error) {
	if limit <= 0 {
		limit = 200
	}
	now := GetDBTimestamp()
	var due []UserSubscription
	if err := DB.Select("DISTINCT user_id").
		Where("status = ? AND start_time <= ?", SubscriptionStatusScheduled, now).
		Limit(limit).
		Find(&due).Error; err != nil {
		return 0, err
	}
	if len(due) == 0 {
		return 0, nil
	}
	count := 0
	for _, row := range due {
		if row.UserId <= 0 {
			continue
		}
		var activated bool
		err := DB.Transaction(func(tx *gorm.DB) error {
			var txErr error
			activated, txErr = activateDueScheduledForUserTx(tx, row.UserId, now)
			return txErr
		})
		if err != nil {
			return count, err
		}
		if activated {
			count++
			InvalidateUserSubscriptionGroupCache(row.UserId)
			if group, err := getUserGroupByIdTx(nil, row.UserId); err == nil && group != "" {
				_ = UpdateUserGroupCache(row.UserId, group)
			}
		}
	}
	return count, nil
}

// ResetDueSubscriptionWindows proactively resets active subscription windows whose window_end <= now.
func ResetDueSubscriptionWindows(limit int) (int, error) {
	if limit <= 0 {
		limit = 200
	}
	now := GetDBTimestamp()
	var dueWindows []UserSubscriptionWindow
	if err := DB.Where("window_end > 0 AND window_end <= ?", now).
		Order("window_end asc, id asc").
		Limit(limit).
		Find(&dueWindows).Error; err != nil {
		return 0, err
	}
	if len(dueWindows) == 0 {
		return 0, nil
	}
	seenSubs := make(map[int]struct{}, len(dueWindows))
	resetCount := 0
	for _, w := range dueWindows {
		if _, ok := seenSubs[w.UserSubscriptionId]; ok {
			continue
		}
		seenSubs[w.UserSubscriptionId] = struct{}{}
		err := DB.Transaction(func(tx *gorm.DB) error {
			var sub UserSubscription
			if err := lockForUpdate(tx).
				Where("id = ? AND status = ? AND end_time > ?", w.UserSubscriptionId, SubscriptionStatusActive, now).
				First(&sub).Error; err != nil {
				return nil
			}
			var windows []UserSubscriptionWindow
			if err := lockForUpdate(tx).
				Where("user_subscription_id = ?", sub.Id).
				Order("sort_order asc, id asc").
				Find(&windows).Error; err != nil {
				return err
			}
			changed := false
			for i := range windows {
				if AdvanceWindowIfDue(&windows[i], sub.StartTime, sub.EndTime, now, false) {
					changed = true
					if err := tx.Save(&windows[i]).Error; err != nil {
						return err
					}
				}
			}
			if changed {
				SyncSubscriptionLegacyMirror(&sub, windows)
				if err := tx.Save(&sub).Error; err != nil {
					return err
				}
				resetCount++
			}
			return nil
		})
		if err != nil {
			return resetCount, err
		}
	}
	return resetCount, nil
}

// RefundSubscriptionTaskSplits atomically reverses wallet overage plus multi-subscription splits for a task.
func RefundSubscriptionTaskSplits(userID int, splits []TaskSubscriptionSplit, walletRefund int) error {
	if userID <= 0 || walletRefund < 0 || walletRefund > common.MaxQuota {
		return errors.New("invalid task split reversal")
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
		for _, sp := range splits {
			if sp.UserSubscriptionId <= 0 || sp.PaidQuota <= 0 {
				continue
			}
			var sub UserSubscription
			if err := lockForUpdate(tx).Where("user_id = ?", userID).First(&sub, sp.UserSubscriptionId).Error; err != nil {
				return err
			}
			if sub.refundLocked() {
				return errors.New("订阅正在退款或已退款")
			}
			if max(sub.LifetimeUsed, sub.AmountUsed) < sp.PaidQuota {
				return errors.New("task reversal exceeds subscription usage")
			}
			prevLifetime := max(sub.LifetimeUsed, sub.AmountUsed)
			if len(sp.WindowCycles) > 0 {
				cycleMap := make(map[string]int64, len(sp.WindowCycles))
				for _, ref := range sp.WindowCycles {
					cycleMap[ref.WindowKey] = ref.UsageCycle
				}
				var windows []UserSubscriptionWindow
				if err := lockForUpdate(tx).Where("user_subscription_id = ?", sub.Id).Order("sort_order asc, id asc").Find(&windows).Error; err != nil {
					return err
				}
				windowMutated := false
				for i := range windows {
					expectedCycle, ok := cycleMap[windows[i].WindowKey]
					if !ok || expectedCycle != windows[i].UsageCycle {
						continue
					}
					if err := AdjustWindowUsage(&windows[i], -sp.PaidQuota, -1, expectedCycle); err != nil {
						return err
					}
					if err := tx.Save(&windows[i]).Error; err != nil {
						return err
					}
					windowMutated = true
				}
				if windowMutated && len(windows) > 0 {
					SyncSubscriptionLegacyMirror(&sub, windows)
				}
				sub.LifetimeUsed = max(sub.AmountUsed, max(int64(0), prevLifetime-sp.PaidQuota))
			} else {
				if err := sub.adjustUsage(-sp.PaidQuota, sp.UsageCycle); err != nil {
					return err
				}
			}
			if err := tx.Save(&sub).Error; err != nil {
				return err
			}
		}
		return nil
	})
	if err == nil && walletRefund > 0 {
		_ = invalidateUserCache(userID)
	}
	return err
}

// GetSubscriptionPlanStatsMap computes per-plan operational stats (active/scheduled counts, revenue, consumed quota).
func GetSubscriptionPlanStatsMap() (map[int]SubscriptionPlanStats, error) {
	now := GetDBTimestamp()
	stats := make(map[int]SubscriptionPlanStats)

	type subAgg struct {
		PlanId             int
		ActiveCount        int64
		ScheduledCount     int64
		TotalConsumedQuota int64
	}
	var subRows []subAgg
	if err := DB.Model(&UserSubscription{}).
		Select(
			"plan_id, "+
				"SUM(CASE WHEN status = ? AND start_time <= ? AND end_time > ? THEN 1 ELSE 0 END) AS active_count, "+
				"SUM(CASE WHEN status = ? AND start_time > ? THEN 1 ELSE 0 END) AS scheduled_count, "+
				"COALESCE(SUM(CASE WHEN lifetime_used > amount_used THEN lifetime_used ELSE amount_used END), 0) AS total_consumed_quota",
			SubscriptionStatusActive, now, now,
			SubscriptionStatusScheduled, now,
		).
		Group("plan_id").
		Scan(&subRows).Error; err != nil {
		return nil, err
	}
	for _, r := range subRows {
		s := stats[r.PlanId]
		s.PlanId = r.PlanId
		s.ActiveCount = r.ActiveCount
		s.ScheduledCount = r.ScheduledCount
		s.TotalConsumedQuota = r.TotalConsumedQuota
		stats[r.PlanId] = s
	}

	var orders []SubscriptionOrder
	if err := DB.Select("plan_id", "money", "payment_provider", "payment_method", "paid_quota", "quota_per_unit", "epay_unit_price").
		Where("status = ?", common.TopUpStatusSuccess).
		Find(&orders).Error; err != nil {
		return nil, err
	}
	for _, o := range orders {
		s := stats[o.PlanId]
		s.PlanId = o.PlanId
		s.TotalOrders++
		if o.PaidQuota > 0 && positiveFinite(o.QuotaPerUnit) {
			s.TotalRevenueUSD += float64(o.PaidQuota) / o.QuotaPerUnit
		} else if o.PaymentProvider == PaymentProviderEpay && positiveFinite(o.EpayUnitPrice) && o.Money > 0 {
			s.TotalRevenueUSD += o.Money / o.EpayUnitPrice
		} else if o.Money > 0 {
			s.TotalRevenueUSD += o.Money
		}
		stats[o.PlanId] = s
	}
	return stats, nil
}
