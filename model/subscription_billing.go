package model

import (
	"errors"
	"fmt"
	"math"
	"sort"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

// SubscriptionAllocation captures one subscription's contribution inside a request's billing lifecycle.
type SubscriptionAllocation struct {
	subscription       *UserSubscription
	ReferralAdjustment int64                        `json:"-"`
	BillingUnit        string                       `json:"billing_unit"`
	CoveredQuota       int64                        `json:"covered_quota"`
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
	charge             SubscriptionCharge
	tokensUsed         int64
	Allocations        []SubscriptionAllocation
	TotalPreConsumed   int64
	RemainingForWallet int64
	FallbackReason     string // "" / "no_active" / "scope_mismatch" / "window_exhausted"
	MatchedAnyPlan     bool
	MatchedSubs        []UserSubscription
	contributors       []UserSubscription // Only subscriptions with a positive allocation.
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
		// Carry the original group across contiguous renewals, including the
		// case where activation runs before expiry of the previous term.
		if upgradeGroup := strings.TrimSpace(sub.UpgradeGroup); upgradeGroup != "" {
			currentGroup, err := getUserGroupByIdTx(tx, userId)
			if err != nil {
				return activated, err
			}
			var previous UserSubscription
			if err := tx.Select("id", "prev_user_group", "downgrade_group").
				Where("user_id = ? AND plan_id = ? AND upgrade_group = ? AND end_time = ? AND status IN ?",
					userId, sub.PlanId, upgradeGroup, sub.StartTime, []string{SubscriptionStatusActive, SubscriptionStatusExpired}).
				Order("id desc").Limit(1).Find(&previous).Error; err != nil {
				return activated, err
			}
			prev := previous.PrevUserGroup
			if prev == "" {
				prev = sub.PrevUserGroup
			}
			if currentGroup != upgradeGroup {
				if previous.Id != 0 && currentGroup != prev && currentGroup != previous.DowngradeGroup {
					continue // an administrator changed the group during the previous term
				}
				prev = currentGroup
				if err := tx.Model(&User{}).Where("id = ?", userId).Update("group", upgradeGroup).Error; err != nil {
					return activated, err
				}
			}
			if prev != "" {
				if err := tx.Model(sub).Update("prev_user_group", prev).Error; err != nil {
					return activated, err
				}
			}
		}
	}
	return activated, nil
}

// FindMatchingActiveSubscriptions returns active subscriptions for a user that match the given scope,
// ordered by unit, specificity DESC, plan sort_order DESC, end_time ASC and id ASC.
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
		if a, b := subscriptionUnitRank(ranked[i].sub.BillingUnit), subscriptionUnitRank(ranked[j].sub.BillingUnit); a != b {
			return a < b
		}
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
			BillingUnit:        sub.BillingUnit,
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

// SubscriptionAdmission runs before commit with the actual contributors.
// A denial rolls back both usage and request records, so the request can retry.
type SubscriptionAdmission func([]UserSubscription) error

var ErrSubscriptionWalletInsufficient = errors.New("用户钱包余额不足")

// RebindSubscriptionCascade is the monetary-only entry point for older callers.
func RebindSubscriptionCascade(requestID string, userID int, group, name, modelType string, amount, walletPaid int, admit SubscriptionAdmission) (*SubscriptionCascadePreConsumeResult, error) {
	return ReconcileSubscriptionCharge(requestID, userID, group, name, modelType, SubscriptionCharge{Quota: int64(amount)}, walletPaid, true, admit)
}

// ReconcileSubscriptionCharge keeps reservations in their original cycles
// unless a group retry requires matching again. Only move the wallet delta.
func ReconcileSubscriptionCharge(requestID string, userID int, group, name, modelType string, charge SubscriptionCharge, walletPaid int, groupChanged bool, admit SubscriptionAdmission) (*SubscriptionCascadePreConsumeResult, error) {
	if requestID == "" || userID <= 0 || walletPaid < 0 || walletPaid > common.MaxQuota {
		return nil, errors.New("invalid subscription rebind")
	}
	if err := charge.validate(); err != nil {
		return nil, err
	}
	result := &SubscriptionCascadePreConsumeResult{charge: charge, RemainingForWallet: charge.Quota}
	err := DB.Transaction(func(tx *gorm.DB) error {
		var user User
		if err := lockForUpdate(tx).Select("id", "quota").First(&user, userID).Error; err != nil {
			return err
		}
		var records []SubscriptionPreConsumeRecord
		if err := lockForUpdate(tx).Where("group_request_id = ? OR request_id = ?", requestID, requestID).
			Order("seq asc, id asc").Find(&records).Error; err != nil {
			return err
		}
		now := GetDBTimestampTx(tx)
		used := make(map[int]struct{}, len(records))
		seq := 0
		for i := range records {
			rec := &records[i]
			if rec.UserId != userID || (rec.Status != "reserved" && rec.Status != "refunded") {
				return errors.New("subscription pre-consume unavailable")
			}
			seq = max(seq, rec.Seq+1)
			if rec.Status == "refunded" {
				continue
			}
			if groupChanged {
				if err := refundCascadeRecordTx(tx, rec); err != nil {
					return err
				}
				continue
			}
			used[rec.UserSubscriptionId] = struct{}{}
			if err := reconcileReservationTx(tx, rec, now, admit == nil, result); err != nil {
				return err
			}
		}
		if !groupChanged && len(used) == 0 {
			return errors.New("subscription reservation unavailable")
		}
		if err := drainMatchingSubscriptionsTx(tx, userID, group, name, modelType, now, used, result); err != nil {
			return err
		}
		delta := int(result.RemainingForWallet) - walletPaid
		// Check funds before dispatch. At settlement the work is already delivered.
		status := "settled"
		if admit != nil {
			status = "reserved"
			if delta > 0 && user.Quota < delta {
				return ErrSubscriptionWalletInsufficient
			}
		}
		if err := adjustSubscriptionWalletTx(tx, userID, delta); err != nil {
			return err
		}
		return recordCascadeTx(tx, requestID, userID, seq, status, result, admit)
	})
	if err != nil {
		return nil, err
	}
	if result.RemainingForWallet != int64(walletPaid) {
		_ = invalidateUserCache(userID)
	}
	return result, nil
}

func refundCascadeRecordTx(tx *gorm.DB, rec *SubscriptionPreConsumeRecord) error {
	if rec.PreConsumed > 0 {
		var sub UserSubscription
		if err := lockForUpdate(tx).Where("user_id = ?", rec.UserId).First(&sub, rec.UserSubscriptionId).Error; err != nil {
			return err
		}
		if err := applySubscriptionRecordDeltaTx(tx, &sub, rec, -rec.PreConsumed, -1); err != nil {
			return err
		}
	}
	rec.Status = "refunded"
	return tx.Save(rec).Error
}

// PreConsumeUserSubscriptionsCascade drains all matching active subscriptions in priority order
// (partial drain allowed down to 0 across all multi-window constraints) and returns any remainder
// that must be covered by wallet balance.
func PreConsumeUserSubscriptionsCascade(requestId string, userId int, usingGroup, modelName, modelType string, amount int64) (*SubscriptionCascadePreConsumeResult, error) {
	return PreConsumeSubscriptionsWithAdmission(requestId, userId, usingGroup, modelName, modelType, amount, nil)
}

func PreConsumeSubscriptionsWithAdmission(requestId string, userId int, usingGroup, modelName, modelType string, amount int64, admit SubscriptionAdmission) (*SubscriptionCascadePreConsumeResult, error) {
	return PreConsumeSubscriptionCharge(requestId, userId, usingGroup, modelName, modelType, SubscriptionCharge{Quota: amount}, admit)
}

func PreConsumeSubscriptionCharge(requestId string, userId int, usingGroup, modelName, modelType string, charge SubscriptionCharge, admit SubscriptionAdmission) (*SubscriptionCascadePreConsumeResult, error) {
	if userId <= 0 {
		return nil, errors.New("invalid userId")
	}
	if strings.TrimSpace(requestId) == "" {
		return nil, errors.New("requestId is empty")
	}
	if err := charge.validate(); err != nil {
		return nil, err
	}
	if charge.Quota == 0 && !charge.Request && charge.Tokens == 0 {
		return &SubscriptionCascadePreConsumeResult{RemainingForWallet: 0}, nil
	}
	now := GetDBTimestamp()
	result := &SubscriptionCascadePreConsumeResult{
		charge:             charge,
		RemainingForWallet: charge.Quota,
	}
	activatedScheduled := false

	err := DB.Transaction(func(tx *gorm.DB) error {
		// 1. Idempotency check
		if existing, found, err := loadExistingCascadeAllocationsTx(tx, requestId, userId); err != nil {
			return err
		} else if found {
			for _, a := range existing {
				if err := result.allocate(a); err != nil {
					return err
				}
			}
			result.MatchedAnyPlan = true
			return nil
		}

		// 2. Activate any scheduled subscriptions whose start_time <= now
		var actErr error
		activatedScheduled, actErr = activateDueScheduledForUserTx(tx, userId, now)
		if actErr != nil {
			return actErr
		}

		if err := drainMatchingSubscriptionsTx(tx, userId, usingGroup, modelName, modelType, now, nil, result); err != nil {
			return err
		}
		return recordCascadeTx(tx, requestId, userId, 0, "reserved", result, admit)
	})
	if err != nil {
		return nil, err
	}
	if activatedScheduled {
		refreshActivatedGroup(userId)
	}
	return result, nil
}

func refreshActivatedGroup(userId int) {
	InvalidateUserSubscriptionGroupCache(userId)
	if group, err := getUserGroupByIdTx(nil, userId); err == nil && group != "" {
		_ = UpdateUserGroupCache(userId, group)
	}
}

// Drain newly participating subscriptions in priority order. Existing contributors
// are adjusted separately against their original cycles, without a second request.
func drainMatchingSubscriptionsTx(tx *gorm.DB, userId int, usingGroup, modelName, modelType string, now int64, excluded map[int]struct{}, result *SubscriptionCascadePreConsumeResult) error {
	if result.RemainingForWallet <= 0 && result.need(SubscriptionUnitRequests) == 0 && result.need(SubscriptionUnitTokens) == 0 {
		return nil
	}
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

	matched := filterAndSortMatchingSubscriptions(tx, subs, usingGroup, modelName, modelType)
	if len(matched) == 0 {
		result.FallbackReason = "scope_mismatch"
		return nil
	}
	result.MatchedAnyPlan = true
	result.MatchedSubs = matched

	for i := range matched {
		sub := matched[i]
		need := result.need(sub.BillingUnit)
		if need <= 0 {
			continue
		}
		if _, skip := excluded[sub.Id]; skip || sub.refundLocked() {
			continue
		}
		plan, err := getSubscriptionPlanByIdTx(tx, sub.PlanId)
		if err != nil {
			return err
		}

		prevLifetime := max(sub.AmountUsed, sub.LifetimeUsed)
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
				sub.LifetimeUsed = prevLifetime
				if err := tx.Save(&sub).Error; err != nil {
					return err
				}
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
			if prevLifetime > math.MaxInt64-take {
				return errors.New("subscription usage overflow")
			}
			sub.LifetimeUsed = max(sub.AmountUsed, prevLifetime+take)
		} else {
			if err := sub.adjustUsage(take, sub.UsageCycle); err != nil {
				return err
			}
		}
		if err := tx.Save(&sub).Error; err != nil {
			return err
		}

		if sub.MaxConcurrency > 0 || sub.RpmLimit > 0 {
			result.contributors = append(result.contributors, sub)
		}
		planTitle := ""
		if plan != nil {
			planTitle = plan.Title
		}
		if err := result.allocate(SubscriptionAllocation{
			subscription:       &sub,
			BillingUnit:        sub.BillingUnit,
			UserSubscriptionId: sub.Id,
			PlanId:             sub.PlanId,
			PlanTitle:          planTitle,
			UsageCycle:         sub.UsageCycle,
			PreConsumed:        take,
			Consumed:           take,
			AmountTotal:        sub.AmountTotal,
			AmountUsedAfter:    sub.AmountUsed,
			WindowCycles:       windowCycles,
		}); err != nil {
			return err
		}
	}

	if len(result.Allocations) == 0 && result.MatchedAnyPlan {
		result.FallbackReason = "window_exhausted"
	}
	return nil
}

func recordCascadeTx(tx *gorm.DB, requestId string, userId, seq int, status string, result *SubscriptionCascadePreConsumeResult, admit SubscriptionAdmission) error {
	for i := range result.Allocations {
		a := &result.Allocations[i]
		if status == "settled" && a.subscription != nil {
			adjustment, err := a.subscription.referralUsageTx(tx, a.Consumed, a.CoveredQuota)
			if err != nil {
				return err
			}
			a.ReferralAdjustment = adjustment
		}
		a.subscription = nil
		if a.RecordRequestId != "" {
			continue // Existing reservation already updated in its original cycle.
		}
		a.RecordRequestId = cascadeRecordRequestID(requestId, seq)
		record := SubscriptionPreConsumeRecord{
			RequestId: a.RecordRequestId, GroupRequestId: requestId, Seq: seq, UserId: userId,
			UserSubscriptionId: a.UserSubscriptionId, PreConsumed: a.Consumed, Status: status,
			UsageCycle: a.UsageCycle, WindowCyclesJSON: MarshalWindowCycleRefs(a.WindowCycles),
		}
		if err := tx.Create(&record).Error; err != nil {
			return err
		}
		seq++
	}
	if admit != nil && len(result.contributors) > 0 {
		return admit(result.contributors)
	}
	return nil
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
	if delta > 0 && prevLifetime > math.MaxInt64-delta {
		return errors.New("subscription usage overflow")
	}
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
	var added SubscriptionCascadePreConsumeResult

	err := DB.Transaction(func(tx *gorm.DB) error {
		// Match the user → reservation → subscription order used for mixed billing.
		if err := lockForUpdate(tx).Select("id").First(&User{}, userId).Error; err != nil {
			return err
		}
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
			if rec.UserId != userId {
				return errors.New("subscription reservation owner mismatch")
			}
			if rec.Status == "refunded" {
				continue
			}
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
			if rec.Status != "settled" && rec.Status != "refunded" {
				allSettled = false
				break
			}
		}
		if allSettled {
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
				if rec.Status != "reserved" {
					continue
				}
				usedSubIds[rec.UserSubscriptionId] = struct{}{}
				sub := subsById[rec.UserSubscriptionId]
				take, err := increaseSubscriptionRecordTx(tx, sub, rec, need, now)
				if err != nil {
					return err
				}
				rec.PreConsumed += take
				applied += take
				need -= take
				rec.Status = "settled"
				if err := tx.Save(rec).Error; err != nil {
					return err
				}
			}

			added.RemainingForWallet = need
			if err := drainMatchingSubscriptionsTx(tx, userId, usingGroup, modelName, modelType, now, usedSubIds, &added); err != nil {
				return err
			}
			if err := recordCascadeTx(tx, requestId, userId, maxSeq+1, "settled", &added, nil); err != nil {
				return err
			}
			applied += added.TotalPreConsumed
		}

		// Build final allocations snapshot
		finalAllocs = make([]SubscriptionAllocation, 0, len(records))
		for _, rec := range records {
			if rec.Status != "settled" || rec.PreConsumed <= 0 {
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
				adjustment, err := sub.referralUsageTx(tx, alloc.Consumed, rec.PreConsumed)
				if err != nil {
					return err
				}
				alloc.ReferralAdjustment = adjustment
				alloc.BillingUnit = sub.BillingUnit
				alloc.CoveredQuota = rec.PreConsumed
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
	return applied, append(finalAllocs, added.Allocations...), nil
}

// An existing contributor has already spent one request. Any increase is
// constrained by every original window and cannot spill into a new cycle.
func increaseSubscriptionRecordTx(tx *gorm.DB, sub *UserSubscription, rec *SubscriptionPreConsumeRecord, need, now int64) (int64, error) {
	if need <= 0 || sub.Status != SubscriptionStatusActive || sub.EndTime <= now {
		return 0, nil
	}
	avail, err := availableQuotaForRecordTx(tx, sub, rec, need, now)
	if err != nil || avail == 0 {
		return 0, err
	}
	take := min(need, avail)
	if err := applySubscriptionRecordDeltaTx(tx, sub, rec, take, 0); err != nil {
		return 0, err
	}
	return take, nil
}

func availableQuotaForRecordTx(tx *gorm.DB, sub *UserSubscription, rec *SubscriptionPreConsumeRecord, need, now int64) (int64, error) {
	windowCycles := ParseWindowCycleRefs(rec.WindowCyclesJSON)
	if len(windowCycles) == 0 {
		if rec.UsageCycle != sub.UsageCycle {
			return 0, nil
		}
		if sub.AmountTotal <= 0 {
			return need, nil
		}
		return max(int64(0), sub.AmountTotal-sub.AmountUsed), nil
	}
	cycleMap := make(map[string]int64, len(windowCycles))
	for _, ref := range windowCycles {
		cycleMap[ref.WindowKey] = ref.UsageCycle
	}
	var windows []UserSubscriptionWindow
	if err := lockForUpdate(tx).Where("user_subscription_id = ?", sub.Id).Order("sort_order asc, id asc").Find(&windows).Error; err != nil {
		return 0, err
	}
	if len(windows) != len(cycleMap) {
		return 0, nil
	}
	avail := need
	for i := range windows {
		w := &windows[i]
		expectedCycle, ok := cycleMap[w.WindowKey]
		if !ok {
			return 0, nil
		}
		// Never charge a later reset cycle for an old reservation's post-settlement overflow.
		if expectedCycle != w.UsageCycle || (w.WindowEnd > 0 && w.WindowEnd <= now) {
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
	return ReserveAdditionalSubscriptionsWithAdmission(requestId, userId, usingGroup, modelName, modelType, extra, nil)
}

func ReserveAdditionalSubscriptionsWithAdmission(requestId string, userId int, usingGroup, modelName, modelType string, extra int64, admit SubscriptionAdmission) (int64, error) {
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
			if rec.UserId != userId {
				return errors.New("subscription reservation owner mismatch")
			}
			if rec.Status != "reserved" || need <= 0 {
				continue
			}
			usedSubIds[rec.UserSubscriptionId] = struct{}{}
			var sub UserSubscription
			if err := lockForUpdate(tx).First(&sub, rec.UserSubscriptionId).Error; err != nil {
				return err
			}
			take, err := increaseSubscriptionRecordTx(tx, &sub, rec, need, now)
			if err != nil {
				return err
			}
			if take == 0 {
				continue
			}
			rec.PreConsumed += take
			if err := tx.Save(rec).Error; err != nil {
				return err
			}
			reserved += take
			need -= take
		}

		added := &SubscriptionCascadePreConsumeResult{RemainingForWallet: need}
		if err := drainMatchingSubscriptionsTx(tx, userId, usingGroup, modelName, modelType, now, usedSubIds, added); err != nil {
			return err
		}
		reserved += added.TotalPreConsumed
		return recordCascadeTx(tx, requestId, userId, maxSeq+1, "reserved", added, admit)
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
			if err := refundCascadeRecordTx(tx, rec); err != nil {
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
			if rec.PreConsumed == 0 {
				rec.Status = "refunded"
			}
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
			refreshActivatedGroup(row.UserId)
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
	active := DB.Model(&UserSubscription{}).Select("id").Where("status = ? AND end_time > ?", SubscriptionStatusActive, now)
	if err := DB.Where("window_end > 0 AND window_end <= ? AND mode <> ?", now, SubscriptionWindowModeLifetime).
		Where("user_subscription_id IN (?)", active).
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
				if errors.Is(err, gorm.ErrRecordNotFound) {
					return nil
				}
				return err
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
