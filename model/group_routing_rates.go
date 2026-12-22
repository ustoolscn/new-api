package model

import (
	"errors"
	"sync"

	"github.com/QuantumNous/new-api/pkg/availability"
	"gorm.io/gorm"
)

const (
	RouteSampleRetentionDays    = 7
	RouteSampleRetentionSeconds = RouteSampleRetentionDays * 86400
)

func (p *RoutePolicy) defaultChannelRates() {
	// Legacy per-model thresholds do not override either channel-wide default.
	if p.ShortSuccess == 0 {
		p.ShortSuccess = 70
	}
	if p.LongSuccess == 0 {
		p.LongSuccess = 90
	}
	if p.LongDays == 0 {
		p.LongDays = RouteSampleRetentionDays
	}
	if p.ShortMinimum == 0 {
		p.ShortMinimum = 10
	}
	if p.LongMinimum == 0 {
		p.LongMinimum = 100
	}
}

func (p RoutePolicy) validateChannelRates() error {
	p.defaultChannelRates()
	if p.ShortMinimum < 1 || p.ShortMinimum > 100000 || p.LongMinimum < 1 || p.LongMinimum > 100000 ||
		p.LongDays < 1 || p.LongDays > RouteSampleRetentionDays ||
		!(p.ShortSuccess >= 0.01 && p.ShortSuccess <= p.LongSuccess && p.LongSuccess <= 100) {
		return errors.New("invalid short-term or long-term channel success thresholds")
	}
	return nil
}

// Routing rates count each completed upstream attempt once, before any
// per-group or per-model ranking. Probe counts are a subset of the totals.
type routeRateCounts struct {
	Total, Passed, Probes, ProbePassed int64
}

func (r *routeRateCounts) add(other routeRateCounts) {
	r.Total += other.Total
	r.Passed += other.Passed
	r.Probes += other.Probes
	r.ProbePassed += other.ProbePassed
}

type routeChannelRates struct {
	Short, Long routeRateCounts
}

func (d *routeTotals) windowCounts() routeRateCounts {
	c := routeRateCounts{
		Total: d.Requests + d.Probes, Passed: d.Passed,
		Probes: d.Probes, ProbePassed: d.probePassed,
	}
	c.add(d.otherProbeRates)
	return c
}

func (d *routeTotals) applyChannelRates(h *RouteHealth, p RoutePolicy) {
	// Passive views have only the requested display interval.
	short := d.windowCounts()
	if r := d.rates; r != nil {
		short = r.Short
		h.LongPassed, h.LongTotal = r.Long.Passed, r.Long.Total
		h.LongProbePassed, h.LongProbes = r.Long.ProbePassed, r.Long.Probes
		h.LongDays, h.LongLimit, h.LongMinimum = p.LongDays, p.LongSuccess, p.LongMinimum
	}
	h.RatePassed, h.RateTotal = short.Passed, short.Total
	h.RateProbePassed, h.RateProbes = short.ProbePassed, short.Probes
	h.RateWindow, h.SuccessLimit, h.RateMinimum = p.Window, p.ShortSuccess, p.ShortMinimum
	if rate := availability.Percentage(h.RateTotal, h.RatePassed); rate != nil {
		h.Rate = *rate
		h.ShortBad = h.RateTotal >= int64(p.ShortMinimum) && belowRouteRate(h.RatePassed, h.RateTotal, p.ShortSuccess)
	}
	if rate := availability.Percentage(h.LongTotal, h.LongPassed); rate != nil {
		h.LongRate = *rate
		h.LongBad = h.LongTotal >= int64(p.LongMinimum) && belowRouteRate(h.LongPassed, h.LongTotal, p.LongSuccess)
	}
	h.RateBad = h.ShortBad || h.LongBad
}

// Compare the fraction before rounding it for display. Equality is healthy.
func belowRouteRate(passed, total int64, limit float64) bool {
	return 100*float64(passed)/float64(total) < limit
}

// Use a snapshot of the closed middle of the week, plus exact rolling edges.
// The cache contains counts only. Every ten minutes it is rebuilt from the
// same channel records, so a delayed flush or a restart cannot lose history.
const rateBlock = int64(600)

type rateBlockKey struct {
	id, days int
}

type routeRateCache struct {
	mu     sync.Mutex
	db     *gorm.DB
	end    int64
	counts map[rateBlockKey]routeRateCounts
}

var closedRouteRates routeRateCache

func (c *routeRateCache) middle(db *gorm.DB, ids []int, days int, start, end int64) (map[int]routeRateCounts, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.db != db || c.end != end {
		c.db, c.end, c.counts = db, end, make(map[rateBlockKey]routeRateCounts)
	}
	out := make(map[int]routeRateCounts, len(ids))
	var missing []int
	for _, id := range ids {
		if v, found := c.counts[rateBlockKey{id, days}]; found {
			out[id] = v
		} else {
			missing = append(missing, id)
		}
	}
	if len(missing) == 0 {
		return out, nil
	}
	if err := readRouteRateCounts(db, missing, start, end, out); err != nil {
		return nil, err
	}
	for _, id := range missing {
		c.counts[rateBlockKey{id, days}] = out[id]
	}
	return out, nil
}

// Both the cached middle and rolling edges count channel observations using
// the same predicate. Each ordinary or IQ probe has a single availability
// outcome. The IQ verdict is evaluated separately and is never another call.
func readRouteRateCounts(db *gorm.DB, ids []int, start, end int64, out map[int]routeRateCounts) error {
	var rows []struct {
		ChannelID                          int
		Total, Passed, Probes, ProbePassed int64
	}
	err := db.Model(&RouteDelta{}).
		Select(`channel_id, COALESCE(SUM(requests), 0) + COALESCE(SUM(probes), 0) AS total,
			SUM(passed) AS passed, SUM(probes) AS probes,
			SUM(CASE WHEN probes > 0 THEN passed ELSE 0 END) AS probe_passed`).
		Where("channel_id IN ? AND stamp > ? AND stamp <= ? AND (requests > 0 OR probes > 0)", ids, start, end).
		Group("channel_id").Scan(&rows).Error
	if err != nil {
		return err
	}
	for _, row := range rows {
		r := out[row.ChannelID]
		r.add(routeRateCounts{Total: row.Total, Passed: row.Passed, Probes: row.Probes, ProbePassed: row.ProbePassed})
		out[row.ChannelID] = r
	}
	return nil
}

// The long window needs only counters. Never load payloads, IQ answers or
// request identifiers to compute it, even immediately after a restart.
func loadLongRouteRates(db *gorm.DB, ids []int, p RoutePolicy, now int64) (map[int]routeRateCounts, error) {
	if len(ids) == 0 {
		return map[int]routeRateCounts{}, nil
	}
	p.defaultChannelRates()
	span := int64(p.LongDays) * 86400
	end := now - now%rateBlock - rateBlock
	start := end - span + 2*rateBlock
	out, err := closedRouteRates.middle(db, ids, p.LongDays, start, end)
	if err != nil {
		return nil, err
	}
	for _, bounds := range [][2]int64{{now - span, start}, {end, now}} {
		if err := readRouteRateCounts(db, ids, bounds[0], bounds[1], out); err != nil {
			return nil, err
		}
	}
	return out, nil
}
