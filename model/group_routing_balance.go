package model

import (
	"math"
	"time"

	"gorm.io/gorm/clause"
)

const RouteBalanceInterval int64 = 300

// Store the upstream amount and apply the channel currency once at read time.
func (r RouteRule) BalanceUSD(amount float64) float64 { return r.balanceConfig().usd(amount) }

func (r RouteBalanceConfig) usd(amount float64) float64 {
	if r.BalanceCurrency == "CNY" {
		return amount / 7
	}
	return amount
}

type RouteBalance struct {
	RemainingSeconds *float64
	NextLowAlert     int64  `gorm:"default:0"`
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
// channel/source, independent of the channel's absolute low balance warning.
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

// Only one low-balance message per channel, including across scheduler nodes.
func ClaimLowBalanceAlert(id int, source string, at, now int64) (bool, error) {
	result := DB.Model(&RouteBalance{}).Where("channel_id = ? AND source = ? AND checked_at = ? AND available = ? AND next_low_alert <= ?", id, source, at, true, now).Update("next_low_alert", now+1800)
	return result.RowsAffected == 1, result.Error
}

type routeBalances map[int]RouteBalance

func loadRouteBalances(sources map[int]string) (routeBalances, error) {
	ids := make([]int, 0, len(sources))
	for id, source := range sources {
		if source != "" {
			ids = append(ids, id)
		}
	}
	if len(ids) == 0 {
		return nil, nil
	}
	var rows []RouteBalance
	if err := DB.Where("channel_id IN ?", ids).Find(&rows).Error; err != nil {
		return nil, err
	}
	result := routeBalances{}
	for _, b := range rows {
		if sources[b.ChannelID] == b.Source {
			result[b.ChannelID] = b
		}
	}
	return result, nil
}

func (settings routeSettings) balances() (routeBalances, error) {
	sources := map[int]string{}
	for id, v := range settings {
		sources[id] = v.BalanceSource
	}
	return loadRouteBalances(sources)
}

// Include newly bound channels even before the active policy has a rule.
func (s *RouteState) DisplayMemberHealth(members []RouteMember) (map[int]RouteHealth, error) {
	health, err := s.DisplayHealth()
	if err != nil {
		return nil, err
	}
	return memberBalances(health, members, time.Now().Unix())
}

func memberBalances(health map[int]RouteHealth, members []RouteMember, now int64) (map[int]RouteHealth, error) {
	sources := map[int]string{}
	for _, m := range members {
		sources[m.ID] = m.BalanceSource
	}
	balances, err := loadRouteBalances(sources)
	if err != nil {
		return nil, err
	}
	for _, m := range members {
		health[m.ID] = balances[m.ID].apply(health[m.ID], m.RouteBalanceConfig, now)
	}
	return health, nil
}

func (s *RouteState) applyBalanceSnapshot(balances routeBalances, now int64) {
	for id, r := range s.Rules {
		if r.BalanceSource != "" {
			s.Health[id] = balances[id].apply(s.Health[id], r.balanceConfig(), now)
		}
	}
}

func (b RouteBalance) apply(h RouteHealth, config RouteBalanceConfig, now int64) RouteHealth {
	if h.balanceApplied {
		h.Bad, h.Ready = h.badBeforeBalance, h.readyBeforeBalance
	} else {
		h.badBeforeBalance, h.readyBeforeBalance = h.Bad, h.Ready
		h.balanceApplied = true
	}
	h.Balance, h.BalanceRaw, h.BalanceSeconds = nil, nil, nil
	h.BalanceUnit, h.BalanceLow, h.BalanceAt = "", false, 0
	if config.BalanceSource == "" {
		return h
	}
	amount := config.usd(b.Amount)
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
		h.BalanceLow = b.Unit != "unlimited" && (amount <= 0 || amount < config.BalanceFloor)
		h.Bad = h.Bad || h.BalanceLow
	}
	h.Ready = h.Ready && h.Balance != nil && !h.BalanceLow
	return h
}
