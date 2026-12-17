package model

import (
	"gorm.io/gorm/clause"
)

const RouteBalanceInterval int64 = 300

type RouteBalance struct {
	ChannelID int    `gorm:"primaryKey;autoIncrement:false"`
	Source    string `gorm:"primaryKey;size:32"`
	NextCheck int64
	CheckedAt int64
	Available bool
	Amount    float64
	Unit      string `gorm:"size:24"`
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

func StoreRouteBalance(id int, source string, started int64, amount float64, unit string, available bool) error {
	values := map[string]any{"checked_at": started, "available": available}
	if available {
		values["amount"] = amount
		values["unit"] = unit
	}
	return DB.Model(&RouteBalance{}).Where("channel_id = ? AND source = ? AND next_check = ?", id, source, started+RouteBalanceInterval).Updates(values).Error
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
		h := s.Health[id]
		h.BalanceAt = b.CheckedAt
		if b.Available && now-b.CheckedAt <= RouteBalanceInterval*2 {
			h.Balance = &b.Amount
			h.BalanceUnit = b.Unit
		}
		if b.Unit != "" {
			h.BalanceLow = b.Unit != "unlimited" && (b.Amount <= 0 || b.Amount < s.Rules[id].BalanceFloor)
			h.Bad = h.Bad || h.BalanceLow
		}
		h.Ready = h.Ready && h.Balance != nil && !h.BalanceLow
		s.Health[id] = h
	}
	return nil
}
