package model

import (
	"math"
	"sync/atomic"

	"github.com/QuantumNous/new-api/dto"
)

// Immutable lookup refreshed alongside the route table, even for manual groups.
type channelCostTable map[string]map[int]float64

var channelCosts atomic.Pointer[channelCostTable]

// Margin is measured in quota units, with fractional upstream cost retained
// until display. CostedCount distinguishes unknown cost from a configured zero.
type ChannelMargin struct {
	CostedCount int64   `json:"costed_count" gorm:"default:0"`
	CostedQuota int64   `json:"costed_quota" gorm:"default:0"`
	CostQuota   float64 `json:"cost_quota" gorm:"default:0"`
}

func (m *ChannelMargin) add(row ChannelMargin) {
	m.CostedCount += row.CostedCount
	m.CostedQuota += row.CostedQuota
	m.CostQuota += row.CostQuota
}

func channelMargin(group string, id, quota int, other map[string]any, test bool) ChannelMargin {
	costs := channelCosts.Load()
	if costs == nil || quota < 0 {
		return ChannelMargin{}
	}
	cost, ok := (*costs)[group][id]
	if !ok {
		return ChannelMargin{}
	}
	ratio, ok := other["group_ratio"].(float64)
	if !ok || ratio <= 0 {
		return ChannelMargin{}
	}
	basis := quota
	if admin, ok := other["admin_info"].(map[string]any); ok {
		if audit, ok := admin["usage_adjustment"].(*dto.UsageAdjustmentAudit); ok && audit != nil && audit.OriginalQuota != nil {
			basis = *audit.OriginalQuota
		}
	}
	amount := float64(basis) / ratio * cost
	if math.IsInf(amount, 0) || math.IsNaN(amount) || amount < 0 {
		return ChannelMargin{}
	}
	if test {
		quota = 0
	}
	return ChannelMargin{CostedCount: 1, CostedQuota: int64(quota), CostQuota: amount}
}
