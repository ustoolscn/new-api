package model

import (
	"math"

	"gorm.io/gorm/clause"
)

const RouteBalanceInterval int64 = 300

// Keep the upstream number in the shared poll. Each group interprets it
// exactly once, including for already cached polls after a currency edit.
func (r RouteRule) BalanceUSD(amount float64) float64 {
	if r.BalanceCurrency == "CNY" {
		return amount / 7
	}
	return amount
}

type RouteBalance struct {
	RemainingSeconds *float64
	NextTimeAlert    int64  `gorm:"default:0"`
	ChannelID        int    `gorm:"primaryKey;autoIncrement:false"`
	Source           string `gorm:"primaryKey;size:32"`
	NextCheck        int64
	CheckedAt        int64
	Available        bool
	Amount           float64
	Unit             string `gorm:"size:24"`
}

func validBalanceSource(source string) bool {
	switch source {
	case "", "newapi", "sub2api", "apikeyfan", "change2pro", "billing":
		return true
	}
	return false
}

// A channel shared by several groups needs only one lookup per provider.
func ClaimRouteBalance(id int, source string, now int64) (bool, error) {
	row := RouteBalance{ChannelID: id, Source: source}
	if err := DB.Clauses(clause.OnConflict{DoNothing: true}).Create(&row).Error; err != nil {
		return false, err
	}
	result := DB.Model(&RouteBalance{}).Where("channel_id = ? AND source = ? AND next_check <= ?", id, source, now).Update("next_check", now+RouteBalanceInterval)
	return result.RowsAffected == 1, result.Error
}

// Compare the same upstream unit across consecutive successful polls. A refill,
// missing observation or unchanged amount provides no usable burn rate.
func balanceLifetime(prev RouteBalance, started int64, amount float64, unit string) *float64 {
	elapsed := started - prev.CheckedAt
	if unit == "" || unit == "unlimited" {
		return nil
	}
	if amount <= 0 {
		zero := 0.0
		return &zero
	}
	if !prev.Available || prev.Unit != unit || elapsed < RouteBalanceInterval || elapsed > 2*RouteBalanceInterval || prev.Amount <= amount {
		return nil
	}
	seconds := amount * float64(elapsed) / (prev.Amount - amount)
	if math.IsNaN(seconds) || math.IsInf(seconds, 0) {
		return nil
	}
	return &seconds
}

func StoreRouteBalance(id int, source string, started int64, amount float64, unit string, available bool) error {
	_, err := StoreBalanceEstimate(id, source, started, amount, unit, available)
	return err
}

// Return an alert only to the node committing this poll. The cooldown is per
// channel/source, independent of the group's absolute low balance warning.
func StoreBalanceEstimate(id int, source string, started int64, amount float64, unit string, available bool) (*float64, error) {
	var prev RouteBalance
	if err := DB.Where("channel_id = ? AND source = ?", id, source).Take(&prev).Error; err != nil {
		return nil, err
	}
	values := map[string]any{"checked_at": started, "available": available, "remaining_seconds": nil}
	var alert *float64
	if available {
		values["amount"], values["unit"] = amount, unit
		lifetime := balanceLifetime(prev, started, amount, unit)
		values["remaining_seconds"] = lifetime
		if lifetime != nil && *lifetime < 1800 && started >= prev.NextTimeAlert && started > prev.CheckedAt {
			alert = lifetime
			values["next_time_alert"] = started + 1800
		} else if amount > prev.Amount || (lifetime != nil && *lifetime >= 1800) {
			values["next_time_alert"] = 0
		}
	}
	res := DB.Model(&RouteBalance{}).Where("channel_id = ? AND source = ? AND next_check = ? AND checked_at = ? AND checked_at <= ?", id, source, started+RouteBalanceInterval, prev.CheckedAt, started).Updates(values)
	if res.RowsAffected != 1 {
		return nil, res.Error
	}
	return alert, res.Error
}

func (s *RouteState) applyBalances(now int64) error {
	var ids []int
	for id, r := range s.Rules {
		if r.BalanceSource != "" {
			ids = append(ids, id)
		}
	}
	if len(ids) == 0 {
		return nil
	}
	var rows []RouteBalance
	if err := DB.Where("channel_id IN ?", ids).Find(&rows).Error; err != nil {
		return err
	}
	byID := map[int]RouteBalance{}
	for _, b := range rows {
		if s.Rules[b.ChannelID].BalanceSource == b.Source {
			byID[b.ChannelID] = b
		}
	}
	for _, id := range ids {
		b := byID[id]
		rule := s.Rules[id]
		amount := rule.BalanceUSD(b.Amount)
		h := s.Health[id]
		h.BalanceAt = b.CheckedAt
		if b.Available && now-b.CheckedAt <= RouteBalanceInterval*2 {
			h.BalanceRaw = &b.Amount
			h.Balance = &amount
			h.BalanceUnit = "USD"
			if b.Unit == "unlimited" {
				h.BalanceUnit = b.Unit
			}
			h.BalanceSeconds = b.RemainingSeconds
		}
		if b.Unit != "" {
			h.BalanceLow = b.Unit != "unlimited" && (amount <= 0 || amount < rule.BalanceFloor)
			h.Bad = h.Bad || h.BalanceLow
		}
		h.Ready = h.Ready && h.Balance != nil && !h.BalanceLow
		s.Health[id] = h
	}
	return nil
}
