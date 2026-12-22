package model

import (
	"maps"
	"slices"
	"strings"
)

const (
	routeHistorySize = 30
	// Keep the retention limit and dashboard lookback in sync.
	RouteIQRetentionSeconds = RouteSampleRetentionSeconds
)

// For windows shorter than 30 minutes, only the dashboard reads the missing
// minutes. The first older bucket ends at the policy's exclusive lower bound.
func earlierRouteHistory(groups routeScopes, window int, now int64) (map[routeKey][]RouteCheck, error) {
	if window <= 0 || window >= routeHistorySize || len(groups) == 0 {
		return nil, nil
	}
	var rows []struct {
		Revision, ProbeModel             string
		Probes                           int64
		ChannelID                        int
		Image                            bool
		RouteSlot, LastAt, Total, Passed int64
	}
	err := DB.Model(&RouteDelta{}).
		Select(`revision, probe_model, SUM(probes) AS probes, channel_id, image, (? - stamp) - ((? - stamp) % 60) AS route_slot,
			MAX(stamp) AS last_at, SUM(requests + probes) AS total, SUM(passed) AS passed`, now, now).
		Where("channel_id IN ? AND stamp > ? AND stamp <= ?", groups.ids(), now-routeHistorySize*60, now-int64(window)*60).
		Group("revision, probe_model, channel_id, image, route_slot").Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	history := make(map[routeKey][]RouteCheck)
	for _, row := range rows {
		for _, scope := range groups[row.ChannelID] {
			if !scope.includes(row.Revision, row.ProbeModel, row.Probes, row.Image) {
				continue
			}
			k := routeKey{revision: scope.group, id: row.ChannelID, image: row.Image}
			if history[k] == nil {
				history[k] = make([]RouteCheck, routeHistorySize)
			}
			slot := &history[k][row.RouteSlot/60]
			slot.Until = now - row.RouteSlot
			slot.From = slot.Until - 60
			slot.At = max(slot.At, row.LastAt)
			slot.Total += row.Total
			slot.Passed += row.Passed
		}
	}
	return history, nil
}

// Only earlier is owned by this read. Recent bars can belong to a published
// RouteState, which selectors and other readers continue using concurrently.
func mergeRouteHistory(recent, earlier []RouteCheck, window int) []RouteCheck {
	if earlier == nil {
		return recent
	}
	copy(earlier[:window], recent)
	return earlier
}

// DisplayHealth extends only the two strips of a snapshot. Old measurements
// never affect eligibility, latest verdict, recovery, traffic or alerts.
func (s *RouteState) DisplayHealth() (map[int]RouteHealth, error) {
	groups := policyScopes(s.GroupRoute, s.Policy.Rules)
	earlier, err := earlierRouteHistory(groups, s.Policy.Window, s.refreshed)
	if err != nil {
		return nil, err
	}
	health := maps.Clone(s.Health)
	for id, h := range health {
		key := routeKey{revision: s.Name, id: id, image: s.Rules[id].Image}
		h.History = mergeRouteHistory(h.History, earlier[key], s.Policy.Window)
		h.HistoryMinutes = max(routeHistorySize, s.Policy.Window)
		health[id] = h
	}
	return health, s.extendIQHistory(health)
}

func (s *RouteState) extendIQHistory(health map[int]RouteHealth) error {
	var queries []any
	for id, h := range health {
		// Any append must allocate its own backing array, even if the
		// in-window slice happens to have spare capacity.
		h.IQHistory = slices.Clip(h.IQHistory)
		health[id] = h
		iqKey := s.iqKey(id)
		if iqKey == "" || h.IQWindow == 0 || h.IQWindow*60 >= RouteIQRetentionSeconds || len(h.IQHistory) >= routeHistorySize {
			continue
		}
		// Limit each channel independently, including irregular schedules and
		// gaps. A busy channel must not displace the last checks of an idle one.
		query := DB.Model(&RouteDelta{}).
			Select("id, channel_id, stamp, iq_at, iq_verdict, sample_data").
			Where("channel_id = ? AND iq_key = ?", id, iqKey).
			Where(gradedIQFilter).
			Where("stamp > ? AND stamp <= ?", s.refreshed-RouteIQRetentionSeconds, s.refreshed-int64(h.IQWindow)*60).
			Order("stamp DESC, id DESC").Limit(routeHistorySize - len(h.IQHistory))
		queries = append(queries, query)
	}
	// Batch the limited reads without window functions (MySQL 5.7). The
	// derived tables keep ORDER BY/LIMIT local to each branch on SQLite too.
	for batch := range slices.Chunk(queries, 64) {
		sql := strings.Repeat("SELECT * FROM (?) AS iq_rows UNION ALL ", len(batch))
		var rows []RouteDelta
		if err := DB.Raw(strings.TrimSuffix(sql, " UNION ALL ")+" ORDER BY stamp DESC, id DESC", batch...).Scan(&rows).Error; err != nil {
			return err
		}
		for _, row := range rows {
			h := health[row.ChannelID]
			h.IQHistory = append(h.IQHistory, row.iqCheck())
			health[row.ChannelID] = h
		}
	}
	return nil
}
