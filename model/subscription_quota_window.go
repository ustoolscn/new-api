package model

import (
	"errors"
	"math"
	"time"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

func calcCalendarBounds(period string, ref time.Time, subEnd int64) (int64, int64) {
	var start, end time.Time
	switch NormalizeSubscriptionWindowPeriod(period) {
	case SubscriptionWindowPeriodDay:
		start = time.Date(ref.Year(), ref.Month(), ref.Day(), 0, 0, 0, 0, ref.Location())
		end = start.AddDate(0, 0, 1)
	case SubscriptionWindowPeriodWeek:
		weekday := int(ref.Weekday())
		if weekday == 0 {
			weekday = 7
		}
		start = time.Date(ref.Year(), ref.Month(), ref.Day(), 0, 0, 0, 0, ref.Location()).AddDate(0, 0, -(weekday - 1))
		end = start.AddDate(0, 0, 7)
	case SubscriptionWindowPeriodMonth:
		start = time.Date(ref.Year(), ref.Month(), 1, 0, 0, 0, 0, ref.Location())
		end = start.AddDate(0, 1, 0)
	default:
		return 0, subEnd
	}
	endUnix := end.Unix()
	if subEnd > 0 && endUnix > subEnd {
		endUnix = subEnd
	}
	return start.Unix(), endUnix
}

func calcFixedIntervalBounds(subStart, duration, now, subEnd int64) (int64, int64) {
	if duration <= 0 {
		return subStart, subEnd
	}
	base := subStart
	if base <= 0 {
		base = now
	}
	var k int64
	if now >= base {
		k = (now - base) / duration
	}
	start := base + k*duration
	end := start + duration
	if subEnd > 0 && end > subEnd {
		end = subEnd
	}
	return start, end
}

// InitWindowBounds initializes window start/end timestamps when a subscription becomes active.
func InitWindowBounds(rule SubscriptionQuotaWindowRule, subStart, subEnd, now int64) (int64, int64) {
	ref := now
	if subStart > 0 && subStart > ref {
		ref = subStart
	}
	switch NormalizeSubscriptionWindowMode(rule.Mode) {
	case SubscriptionWindowModeRollingOnUse:
		// Idle until first matching request arrives.
		return 0, 0
	case SubscriptionWindowModeFixedInterval:
		dur := rule.DurationSeconds
		if dur <= 0 {
			dur = CalcWindowDurationSeconds(rule.Period, rule.PeriodValue, 0)
		}
		return calcFixedIntervalBounds(subStart, dur, ref, subEnd)
	case SubscriptionWindowModeCalendar:
		return calcCalendarBounds(rule.Period, time.Unix(ref, 0), subEnd)
	default: // lifetime
		return subStart, subEnd
	}
}

// AdvanceWindowIfDue refreshes a window when its current interval has elapsed.
// When activateRolling is true, an idle rolling_on_use window is started at `now`.
func AdvanceWindowIfDue(w *UserSubscriptionWindow, subStart, subEnd, now int64, activateRolling bool) bool {
	if w == nil {
		return false
	}
	mode := NormalizeSubscriptionWindowMode(w.Mode)
	changed := false

	switch mode {
	case SubscriptionWindowModeRollingOnUse:
		if w.WindowEnd > 0 && now >= w.WindowEnd {
			// Window expired: reset usage and enter idle state.
			w.QuotaUsed = 0
			w.RequestUsed = 0
			w.WindowStart = 0
			w.WindowEnd = 0
			w.UsageCycle++
			changed = true
		}
		if activateRolling && w.WindowStart == 0 {
			dur := w.DurationSeconds
			if dur <= 0 {
				dur = CalcWindowDurationSeconds(w.Period, w.PeriodValue, 0)
			}
			end := now + dur
			if subEnd > 0 && end > subEnd {
				end = subEnd
			}
			w.WindowStart = now
			w.WindowEnd = end
			changed = true
		}
	case SubscriptionWindowModeFixedInterval:
		dur := w.DurationSeconds
		if dur <= 0 {
			dur = CalcWindowDurationSeconds(w.Period, w.PeriodValue, 0)
		}
		if dur <= 0 {
			return false
		}
		if w.WindowEnd <= 0 {
			start, end := calcFixedIntervalBounds(subStart, dur, now, subEnd)
			w.WindowStart = start
			w.WindowEnd = end
			changed = true
		} else if now >= w.WindowEnd && (subEnd <= 0 || now < subEnd) {
			// A manual reset may have moved the anchor away from subStart.
			start, end := calcFixedIntervalBounds(w.WindowEnd, dur, now, subEnd)
			if start >= w.WindowEnd {
				w.QuotaUsed = 0
				w.RequestUsed = 0
				w.WindowStart = start
				w.WindowEnd = end
				w.UsageCycle++
				changed = true
			}
		}
	case SubscriptionWindowModeCalendar:
		if w.WindowEnd <= 0 {
			start, end := calcCalendarBounds(w.Period, time.Unix(now, 0), subEnd)
			w.WindowStart = start
			w.WindowEnd = end
			changed = true
		} else if now >= w.WindowEnd {
			start, end := calcCalendarBounds(w.Period, time.Unix(now, 0), subEnd)
			if start >= w.WindowEnd {
				w.QuotaUsed = 0
				w.RequestUsed = 0
				w.WindowStart = start
				w.WindowEnd = end
				w.UsageCycle++
				changed = true
			}
		}
	case SubscriptionWindowModeLifetime:
		if w.WindowStart == 0 && subStart > 0 {
			w.WindowStart = subStart
			w.WindowEnd = subEnd
			changed = true
		}
	}
	return changed
}

// ProjectWindowForDisplay returns a non-mutating display copy of a window evaluated at `now`.
func ProjectWindowForDisplay(w UserSubscriptionWindow, subStart, subEnd, now int64) UserSubscriptionWindow {
	copyWin := w
	_ = AdvanceWindowIfDue(&copyWin, subStart, subEnd, now, false)
	return copyWin
}

// InitSubscriptionWindowsTx creates window state rows for a newly created/activated subscription.
func InitSubscriptionWindowsTx(tx *gorm.DB, sub *UserSubscription, plan *SubscriptionPlan, now int64) ([]UserSubscriptionWindow, error) {
	if tx == nil || sub == nil || plan == nil {
		return nil, errors.New("invalid init windows args")
	}
	rules := plan.EffectiveQuotaWindows()
	if len(rules) == 0 {
		return nil, nil
	}
	if err := tx.Where("user_subscription_id = ?", sub.Id).Delete(&UserSubscriptionWindow{}).Error; err != nil {
		return nil, err
	}
	ts := common.GetTimestamp()
	windows := make([]UserSubscriptionWindow, 0, len(rules))
	for i, rule := range rules {
		start, end := InitWindowBounds(rule, sub.StartTime, sub.EndTime, now)
		dur := rule.DurationSeconds
		if dur <= 0 && (rule.Mode == SubscriptionWindowModeRollingOnUse || rule.Mode == SubscriptionWindowModeFixedInterval) {
			dur = CalcWindowDurationSeconds(rule.Period, rule.PeriodValue, 0)
		}
		w := UserSubscriptionWindow{
			UserSubscriptionId: sub.Id,
			WindowKey:          rule.Key,
			Label:              rule.Label,
			Mode:               NormalizeSubscriptionWindowMode(rule.Mode),
			Period:             NormalizeSubscriptionWindowPeriod(rule.Period),
			PeriodValue:        rule.PeriodValue,
			DurationSeconds:    dur,
			QuotaLimit:         rule.QuotaLimit,
			QuotaUsed:          0,
			RequestLimit:       rule.RequestLimit,
			RequestUsed:        0,
			WindowStart:        start,
			WindowEnd:          end,
			UsageCycle:         sub.UsageCycle,
			SortOrder:          i,
			CreatedAt:          ts,
			UpdatedAt:          ts,
		}
		if err := tx.Create(&w).Error; err != nil {
			return nil, err
		}
		windows = append(windows, w)
	}
	return windows, nil
}

// EnsureSubscriptionWindowsTx loads existing window rows (locked for update when lock=true).
// For legacy subscriptions created before multi-window support, it seamlessly materializes
// a single equivalent window preserving current AmountTotal/AmountUsed/UsageCycle/NextResetTime.
func EnsureSubscriptionWindowsTx(tx *gorm.DB, sub *UserSubscription, plan *SubscriptionPlan, now int64, lock bool) ([]UserSubscriptionWindow, error) {
	if tx == nil || sub == nil {
		return nil, errors.New("invalid ensure windows args")
	}
	query := tx
	if lock {
		query = lockForUpdate(tx)
	}
	var windows []UserSubscriptionWindow
	if err := query.Where("user_subscription_id = ?", sub.Id).
		Order("sort_order asc, id asc").
		Find(&windows).Error; err != nil {
		return nil, err
	}
	if len(windows) > 0 {
		return windows, nil
	}
	// Legacy compatibility: if plan has explicit multi-window rules and subscription has zero usage,
	// initialize from plan; otherwise materialize legacy single-bucket state without losing usage.
	if plan != nil && plan.BillingUnit == sub.BillingUnit && len(plan.QuotaWindows) > 0 && sub.AmountUsed == 0 && sub.LifetimeUsed == 0 {
		return InitSubscriptionWindowsTx(tx, sub, plan, now)
	}
	if sub.AmountTotal <= 0 {
		return nil, nil
	}
	// Synthesize single legacy window matching the old reset period & current usage.
	mode := SubscriptionWindowModeLifetime
	period := SubscriptionWindowPeriodLifetime
	var dur int64
	if plan != nil {
		switch NormalizeResetPeriod(plan.QuotaResetPeriod) {
		case SubscriptionResetDaily:
			mode = SubscriptionWindowModeCalendar
			period = SubscriptionWindowPeriodDay
		case SubscriptionResetWeekly:
			mode = SubscriptionWindowModeCalendar
			period = SubscriptionWindowPeriodWeek
		case SubscriptionResetMonthly:
			mode = SubscriptionWindowModeCalendar
			period = SubscriptionWindowPeriodMonth
		case SubscriptionResetCustom:
			if plan.QuotaResetCustomSeconds > 0 {
				mode = SubscriptionWindowModeFixedInterval
				period = SubscriptionWindowPeriodCustom
				dur = plan.QuotaResetCustomSeconds
			}
		}
	}
	wStart := sub.LastResetTime
	if wStart <= 0 {
		wStart = sub.StartTime
	}
	wEnd := sub.NextResetTime
	if wEnd <= 0 {
		wEnd = sub.EndTime
	}
	ts := common.GetTimestamp()
	legacy := UserSubscriptionWindow{
		UserSubscriptionId: sub.Id,
		WindowKey:          "legacy",
		Label:              "",
		Mode:               mode,
		Period:             period,
		PeriodValue:        1,
		DurationSeconds:    dur,
		QuotaLimit:         sub.AmountTotal,
		QuotaUsed:          sub.AmountUsed,
		RequestLimit:       0,
		RequestUsed:        0,
		WindowStart:        wStart,
		WindowEnd:          wEnd,
		UsageCycle:         sub.UsageCycle,
		SortOrder:          0,
		CreatedAt:          ts,
		UpdatedAt:          ts,
	}
	if err := tx.Create(&legacy).Error; err != nil {
		return nil, err
	}
	return []UserSubscriptionWindow{legacy}, nil
}

// ComputeSubscriptionAvailableQuota returns the maximum quota that can be consumed
// right now across all windows (minimum remaining across all active rules), capped at `need`.
// If windows is empty (unlimited plan), returns `need`.
func ComputeSubscriptionAvailableQuota(windows []UserSubscriptionWindow, need int64) (int64, *UserSubscriptionWindow) {
	if need <= 0 {
		return 0, nil
	}
	if len(windows) == 0 {
		return need, nil
	}
	avail := need
	var limiting *UserSubscriptionWindow
	for i := range windows {
		w := &windows[i]
		if w.RequestLimit > 0 && w.RequestUsed >= w.RequestLimit {
			return 0, w
		}
		if w.QuotaLimit > 0 {
			remain := w.QuotaLimit - w.QuotaUsed
			if remain <= 0 {
				return 0, w
			}
			if remain < avail {
				avail = remain
				limiting = w
			}
		}
	}
	return avail, limiting
}

// SyncSubscriptionLegacyMirror updates legacy summary fields on UserSubscription from its windows.
func SyncSubscriptionLegacyMirror(sub *UserSubscription, windows []UserSubscriptionWindow) {
	if sub == nil || len(windows) == 0 {
		return
	}
	// Pick the primary display window: prefer the window with the largest QuotaLimit (or first window).
	primary := windows[0]
	var earliestReset int64
	for _, w := range windows {
		if w.QuotaLimit > primary.QuotaLimit {
			primary = w
		}
		if w.WindowEnd > 0 && (sub.EndTime <= 0 || w.WindowEnd < sub.EndTime) {
			if earliestReset == 0 || w.WindowEnd < earliestReset {
				earliestReset = w.WindowEnd
			}
		}
	}
	sub.AmountTotal = primary.QuotaLimit
	sub.AmountUsed = primary.QuotaUsed
	sub.NextResetTime = earliestReset
}

// AdjustWindowUsage safely applies a quota and request delta to a window when cycles match.
func AdjustWindowUsage(w *UserSubscriptionWindow, quotaDelta int64, requestDelta int64, expectedCycle int64) error {
	if w == nil {
		return nil
	}
	if expectedCycle >= 0 && expectedCycle != w.UsageCycle {
		// Window already moved to a newer cycle; skip mutating the new cycle.
		return nil
	}
	if quotaDelta > 0 && w.QuotaUsed > math.MaxInt64-quotaDelta {
		return errors.New("subscription window quota overflow")
	}
	nextQuota := max(int64(0), w.QuotaUsed+quotaDelta)
	if w.QuotaLimit > 0 && quotaDelta > 0 && nextQuota > w.QuotaLimit {
		return errors.New("subscription window quota exceeded")
	}
	w.QuotaUsed = nextQuota
	if requestDelta != 0 {
		if requestDelta > 0 && w.RequestUsed > math.MaxInt64-requestDelta {
			return errors.New("subscription request count overflow")
		}
		nextReq := max(int64(0), w.RequestUsed+requestDelta)
		w.RequestUsed = nextReq
	}
	w.UpdatedAt = common.GetTimestamp()
	return nil
}

// ResetSubscriptionWindowsTx resets all windows on a subscription (admin manual reset).
func ResetSubscriptionWindowsTx(tx *gorm.DB, sub *UserSubscription, plan *SubscriptionPlan, now int64, advanceResetTime bool) error {
	if tx == nil || sub == nil {
		return errors.New("invalid reset windows args")
	}
	var windows []UserSubscriptionWindow
	if err := lockForUpdate(tx).Where("user_subscription_id = ?", sub.Id).Order("sort_order asc, id asc").Find(&windows).Error; err != nil {
		return err
	}
	ts := common.GetTimestamp()
	for i := range windows {
		w := &windows[i]
		w.QuotaUsed = 0
		w.RequestUsed = 0
		w.UsageCycle++
		if advanceResetTime {
			switch NormalizeSubscriptionWindowMode(w.Mode) {
			case SubscriptionWindowModeRollingOnUse:
				w.WindowStart = 0
				w.WindowEnd = 0
			case SubscriptionWindowModeFixedInterval:
				dur := w.DurationSeconds
				if dur <= 0 {
					dur = CalcWindowDurationSeconds(w.Period, w.PeriodValue, 0)
				}
				if dur > 0 {
					w.WindowStart = now
					end := now + dur
					if sub.EndTime > 0 && end > sub.EndTime {
						end = sub.EndTime
					}
					w.WindowEnd = end
				}
			case SubscriptionWindowModeCalendar:
				start, end := calcCalendarBounds(w.Period, time.Unix(now, 0), sub.EndTime)
				w.WindowStart = start
				w.WindowEnd = end
			}
		}
		w.UpdatedAt = ts
		if err := tx.Save(w).Error; err != nil {
			return err
		}
	}
	if len(windows) > 0 {
		SyncSubscriptionLegacyMirror(sub, windows)
	}
	return nil
}

// LoadSubscriptionWindowsMap batch-loads and normalizes display windows for a list of subscriptions.
func LoadSubscriptionWindowsMap(subs []UserSubscription, now int64) (map[int][]UserSubscriptionWindow, error) {
	result := make(map[int][]UserSubscriptionWindow, len(subs))
	if len(subs) == 0 {
		return result, nil
	}
	ids := make([]int, 0, len(subs))
	subById := make(map[int]UserSubscription, len(subs))
	for _, s := range subs {
		ids = append(ids, s.Id)
		subById[s.Id] = s
	}
	var rows []UserSubscriptionWindow
	if err := DB.Where("user_subscription_id IN ?", ids).
		Order("user_subscription_id asc, sort_order asc, id asc").
		Find(&rows).Error; err != nil {
		return nil, err
	}
	for _, row := range rows {
		sub := subById[row.UserSubscriptionId]
		projected := ProjectWindowForDisplay(row, sub.StartTime, sub.EndTime, now)
		result[row.UserSubscriptionId] = append(result[row.UserSubscriptionId], projected)
	}
	return result, nil
}
