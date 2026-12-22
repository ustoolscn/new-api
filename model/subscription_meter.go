package model

import (
	"errors"
	"math"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/shopspring/decimal"
	"gorm.io/gorm"
)

// Serialize the first purchase with a concurrent plan edit.
func lockSubscriptionPlanUnit(tx *gorm.DB, id int) (string, error) {
	var plan SubscriptionPlan
	if err := lockForUpdate(tx).Select("id", "billing_unit").First(&plan, id).Error; err != nil {
		return "", err
	}
	return plan.BillingUnit, nil
}

func (p *SubscriptionPlan) verifyPurchaseUnit(tx *gorm.DB) error {
	unit, err := lockSubscriptionPlanUnit(tx, p.Id)
	if err != nil {
		return err
	}
	if unit != p.BillingUnit {
		return errors.New("套餐计费方式已变更，请刷新后重试")
	}
	return nil
}

// A sold plan's statistics and pending payments must retain an unambiguous unit.
func CheckSubscriptionUnitChange(tx *gorm.DB, id int, unit string) error {
	current, err := lockSubscriptionPlanUnit(tx, id)
	if err != nil {
		return err
	}
	if current == unit {
		return nil
	}
	for _, table := range []any{&UserSubscription{}, &SubscriptionOrder{}} {
		var row struct{ Id int }
		q := tx.Model(table).Select("id").Where("plan_id = ?", id).Limit(1).Find(&row)
		if q.Error != nil {
			return q.Error
		}
		if q.RowsAffected > 0 {
			return errors.New("已有订阅或订单，请新建套餐以使用其他计费方式")
		}
	}
	return nil
}

// SubscriptionCharge keeps the normal price (also used by API key budgets)
// separate from the units of work. Zero tokens means this route has no token meter.
type SubscriptionCharge struct {
	Quota   int64
	Tokens  int64
	Request bool
}

func (c SubscriptionCharge) validate() error {
	if c.Quota < 0 || c.Quota > common.MaxQuota || c.Tokens < 0 || c.Tokens > common.MaxQuota {
		return errors.New("invalid subscription charge")
	}
	return nil
}

// A fixed total is the purchased pack. Other windows are pacing limits.
// Without a fixed total, use the tightest full-term capacity, counting each
// period intersecting [start,end) once, including the last partial period.
func purchasedSubscriptionUnits(rules []SubscriptionQuotaWindowRule, start, end int64) (int64, error) {
	if start <= 0 || end <= start {
		return 0, errors.New("无效的订阅有效期")
	}
	const maxUnits int64 = 1<<53 - 1
	total := maxUnits + 1
	for _, rule := range rules {
		if rule.Mode == SubscriptionWindowModeLifetime && rule.QuotaLimit > 0 {
			total = min(total, rule.QuotaLimit)
		}
	}
	if total <= maxUnits {
		return total, nil
	}
	for _, rule := range rules {
		var periods int64
		switch rule.Mode {
		case SubscriptionWindowModeFixedInterval, SubscriptionWindowModeRollingOnUse:
			if rule.DurationSeconds > 0 {
				periods = 1 + (end-1-start)/rule.DurationSeconds
			}
		case SubscriptionWindowModeCalendar:
			first, _ := calcCalendarBounds(rule.Period, time.Unix(start, 0), end)
			last, _ := calcCalendarBounds(rule.Period, time.Unix(end-1, 0), end)
			a, b := time.Unix(first, 0), time.Unix(last, 0)
			switch rule.Period {
			case SubscriptionWindowPeriodMonth:
				periods = 1 + int64(b.Year()-a.Year())*12 + int64(b.Month()-a.Month())
			case SubscriptionWindowPeriodDay, SubscriptionWindowPeriodWeek:
				// Count local dates without treating DST transitions as extra days.
				left := time.Date(a.Year(), a.Month(), a.Day(), 0, 0, 0, 0, time.UTC)
				right := time.Date(b.Year(), b.Month(), b.Day(), 0, 0, 0, 0, time.UTC)
				days := (right.Unix() - left.Unix()) / 86400
				if rule.Period == SubscriptionWindowPeriodWeek {
					days /= 7
				}
				periods = days + 1
			}
		}
		if periods > 0 && rule.QuotaLimit > 0 && rule.QuotaLimit <= maxUnits/periods {
			total = min(total, rule.QuotaLimit*periods)
		}
	}
	if total > maxUnits {
		return 0, errors.New("无法确定套餐总量，请设置有效的总量上限")
	}
	return total, nil
}

// Use one whole request before splitting a charge across token and money
// buckets. Within each unit preserve scope, plan priority and expiry order.
func subscriptionUnitRank(unit string) int {
	switch unit {
	case SubscriptionUnitRequests:
		return 0
	case SubscriptionUnitTokens:
		return 1
	default:
		return 2
	}
}

// The value of all settled units equals the payment less its unused share.
// Difference cumulative values so arbitrarily small token calls do not each
// round to one wallet unit. Refunds and concurrent reservations stay separate.
func (s *UserSubscription) settledValue(units int64) int64 {
	if units >= s.PurchasedUnits {
		return int64(s.PaidQuota)
	}
	return int64(s.PaidQuota) - unusedSubscriptionShare(int64(s.PaidQuota), s.PurchasedUnits, units)
}

// Multiply before division and round down once. The intermediate product
// can exceed int64 for large packs, even though the result is at most paid.
func unusedSubscriptionShare(paid, purchased, used int64) int64 {
	unused, _ := decimal.NewFromInt(purchased-used).Mul(decimal.NewFromInt(paid)).
		QuoRem(decimal.NewFromInt(purchased), 0)
	return unused.IntPart()
}

// Track the difference from normal model pricing for referral reports only.
// A wallet top-up and its commission stay valued at checkout. Keep the
// original model price for API key budgets, channel costs and general logs.
func (s *UserSubscription) referralUsageTx(tx *gorm.DB, units, reported int64) (int64, error) {
	if s.PurchasedUnits <= 0 || (s.PaidQuota == 0 && s.BillingUnit == SubscriptionUnitQuota) {
		return 0, nil
	}
	if s.PaidQuota < 0 || s.PaidQuota > common.MaxQuota || (units > 0 && s.SettledUnits > math.MaxInt64-units) || s.SettledUnits+units < 0 {
		return 0, errors.New("invalid subscription settlement")
	}
	next := s.SettledUnits + units
	delta := s.settledValue(next) - s.settledValue(s.SettledUnits) - reported
	if units != 0 {
		if err := tx.Model(s).UpdateColumn("settled_units", next).Error; err != nil {
			return 0, err
		}
		s.SettledUnits = next
	}
	if delta != 0 {
		if err := tx.Model(&User{}).Where("id = ?", s.UserId).
			UpdateColumn("referral_adjustment", gorm.Expr("referral_adjustment + ?", delta)).Error; err != nil {
			return 0, err
		}
	}
	return delta, nil
}

func (r *SubscriptionCascadePreConsumeResult) need(unit string) int64 {
	switch unit {
	case SubscriptionUnitRequests:
		if r.charge.Request && len(r.Allocations) == 0 {
			return 1
		}
	case SubscriptionUnitTokens:
		if len(r.Allocations) == 0 || r.Allocations[len(r.Allocations)-1].BillingUnit == SubscriptionUnitTokens {
			return r.charge.Tokens - r.tokensUsed
		}
	case SubscriptionUnitQuota:
		return r.RemainingForWallet
	}
	return 0
}

// Reserve native units, crediting only their share of the ordinary price.
// Round once across all token contributors. Both factors are bounded int32,
// so the product fits in int64 and no fractional charge becomes a credit.
func (r *SubscriptionCascadePreConsumeResult) allocate(a SubscriptionAllocation) error {
	if a.Consumed <= 0 || a.Consumed > r.need(a.BillingUnit) {
		return errors.New("invalid subscription allocation")
	}
	switch a.BillingUnit {
	case SubscriptionUnitRequests:
		a.CoveredQuota = r.RemainingForWallet
	case SubscriptionUnitTokens:
		r.tokensUsed += a.Consumed
		a.CoveredQuota = r.charge.Quota*r.tokensUsed/r.charge.Tokens - r.TotalPreConsumed
	default:
		a.CoveredQuota = a.Consumed
	}
	r.TotalPreConsumed += a.CoveredQuota
	r.RemainingForWallet -= a.CoveredQuota
	r.Allocations = append(r.Allocations, a)
	return nil
}

// Re-price an existing contributor without releasing its seat, counting the
// request twice, or spending a new period's allowance after a reset.
func reconcileReservationTx(tx *gorm.DB, rec *SubscriptionPreConsumeRecord, now int64, final bool, result *SubscriptionCascadePreConsumeResult) error {
	var sub UserSubscription
	if err := lockForUpdate(tx).Where("user_id = ?", rec.UserId).First(&sub, rec.UserSubscriptionId).Error; err != nil {
		return err
	}
	need := result.need(sub.BillingUnit)
	before := rec.PreConsumed
	if need < before {
		requestDelta := int64(0)
		if need == 0 {
			requestDelta = -1
		}
		if err := applySubscriptionRecordDeltaTx(tx, &sub, rec, need-before, requestDelta); err != nil {
			return err
		}
		rec.PreConsumed = need
	} else if need > before {
		add, err := increaseSubscriptionRecordTx(tx, &sub, rec, need-before, now)
		if err != nil {
			return err
		}
		rec.PreConsumed += add
	}
	if final {
		rec.Status = "settled"
	} else if rec.PreConsumed == 0 {
		rec.Status = "refunded"
	}
	if err := tx.Save(rec).Error; err != nil {
		return err
	}
	if rec.PreConsumed == 0 {
		return nil
	}
	title := ""
	if plan, err := getSubscriptionPlanByIdTx(tx, sub.PlanId); err == nil && plan != nil {
		title = plan.Title
	}
	return result.allocate(SubscriptionAllocation{
		subscription:    &sub,
		RecordRequestId: rec.RequestId, UserSubscriptionId: sub.Id, BillingUnit: sub.BillingUnit,
		PlanId: sub.PlanId, PlanTitle: title, UsageCycle: rec.UsageCycle,
		PreConsumed: before, Consumed: rec.PreConsumed,
		AmountTotal: sub.AmountTotal, AmountUsedAfter: sub.AmountUsed,
		WindowCycles: ParseWindowCycleRefs(rec.WindowCyclesJSON),
	})
}
