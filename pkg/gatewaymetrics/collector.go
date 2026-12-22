package gatewaymetrics

import (
	"errors"
	"fmt"
	"sync"
	"sync/atomic"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
)

const (
	minuteSeconds int64 = 60
	retention           = 24 * 60 * minuteSeconds
	flushEvery          = 15 * time.Second
)

type minute struct {
	Since     int64        `json:"since"`
	Updated   int64        `json:"updated"`
	Active    int64        `json:"active"`
	Classes   classes      `json:"classes"`
	Resources ResourcePeak `json:"resources,omitzero"`
}

type collector struct {
	bootID   string
	since    int64
	inFlight atomic.Int64
	mu       sync.Mutex
	hot      map[int64]*minute
	persist  sync.Mutex
	prunedAt int64
}

func newCollector(id string, now int64) *collector {
	return &collector{bootID: id, since: now, hot: make(map[int64]*minute)}
}

var current = newCollector(common.GetUUID(), time.Now().Unix())

func StartRequest() { current.inFlight.Add(1) }
func FinishRequest(s Sample) {
	current.inFlight.Add(-1)
	current.record(0, s)
}

func minuteStart(now int64) int64 { return now - now%minuteSeconds }

func (c *collector) record(now int64, s Sample) {
	if s.Kind < 0 || s.Kind >= kindCount {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	// Choose the production timestamp under the same lock used to retire
	// saved minutes. A request queued at the boundary must never recreate
	// an old bucket and overwrite its persisted totals. Tests supply a clock.
	if now == 0 {
		now = time.Now().Unix()
	}
	m := c.minuteLocked(now)
	m.Classes[s.Kind].record(s)
	m.Updated = now
}

func (c *collector) minuteLocked(now int64) *minute {
	bucket := minuteStart(now)
	m := c.hot[bucket]
	if m == nil {
		m = &minute{Since: max(bucket, c.since)}
		c.hot[bucket] = m
	}
	return m
}

// Copy the live maps under the lock. Encoding and all DB work happen after
// releasing it. A local read replaces our saved minute instead of adding it.
func (c *collector) snapshots(now, from int64) map[int64]minute {
	c.mu.Lock()
	defer c.mu.Unlock()
	this := minuteStart(now)
	out := make(map[int64]minute)
	for at, m := range c.hot {
		if at < from || at > this {
			continue
		}
		copy := minute{Since: m.Since, Updated: m.Updated, Active: m.Active, Resources: m.Resources}
		copy.Classes.merge(m.Classes)
		out[at] = copy
	}
	m := out[this]
	m.Since = max(this, c.since)
	m.Updated = now
	m.Active = c.inFlight.Load()
	out[this] = m
	return out
}

func (c *collector) flush(now int64) error {
	c.persist.Lock()
	defer c.persist.Unlock()
	from := minuteStart(now) - retention
	snapshots := c.snapshots(now, from)
	rows := make([]model.GatewayMetricMinute, 0, len(snapshots))
	for at, m := range snapshots {
		payload, err := common.Marshal(m)
		if err != nil {
			return err
		}
		rows = append(rows, model.GatewayMetricMinute{Bucket: at, BootID: c.bootID, Payload: payload})
	}
	err := model.SaveGatewayMetricMinutes(rows)
	c.mu.Lock()
	for at, m := range c.hot {
		snapshot, saved := snapshots[at]
		// A late writer may have arrived between snapshot and commit.
		if at < from || (err == nil && saved && at < minuteStart(now) && m.sameCount(snapshot)) {
			delete(c.hot, at)
		}
	}
	c.mu.Unlock()
	if err != nil {
		return err
	}
	if common.IsMasterNode && now-c.prunedAt >= 600 {
		if err := model.PruneGatewayMetricMinutes(from); err != nil {
			return err
		}
		c.prunedAt = now
	}
	return nil
}

func (m *minute) sameCount(snapshot minute) bool {
	if m.Resources != snapshot.Resources {
		return false
	}
	for kind := range m.Classes {
		if m.Classes[kind].Requests != snapshot.Classes[kind].Requests {
			return false
		}
	}
	return true
}

// Start returns a shutdown function which commits the final, partial minute.
func Start() func() {
	stop, done := make(chan struct{}), make(chan struct{})
	go func() {
		defer close(done)
		ticker := time.NewTicker(flushEvery)
		defer ticker.Stop()
		for {
			select {
			case <-stop:
				return
			case <-ticker.C:
				if err := current.flush(time.Now().Unix()); err != nil {
					common.SysError("gateway metrics flush: " + err.Error())
				}
			}
		}
	}()
	return func() {
		close(stop)
		<-done
		if err := current.flush(time.Now().Unix()); err != nil {
			common.SysError("gateway metrics final flush: " + err.Error())
		}
	}
}

type Report struct {
	AsOf    int64   `json:"as_of"`
	Window  int     `json:"window"`
	Nodes   int     `json:"nodes"`
	Active  int64   `json:"active"`
	Summary Point   `json:"summary"`
	Trend   []Point `json:"trend"`
}

func (c *collector) report(now int64, minutes int) (*Report, error) {
	step := int64(1)
	switch minutes {
	case 15, 60:
	case 360:
		step = 5
	case 1440:
		step = 30
	default:
		return nil, errors.New("invalid monitor window")
	}
	until := minuteStart(now)
	from := until - int64(minutes-1)*minuteSeconds
	width := step * minuteSeconds
	periods := make([]classes, int64(minutes)/step)
	peaks := make([]ResourcePeak, len(periods))
	var highest ResourcePeak
	var total classes
	type latest struct{ at, active int64 }
	live := make(map[string]latest)
	first := now
	add := func(at int64, id string, m minute) {
		if at < from || at > until {
			return
		}
		first = min(first, max(at, m.Since))
		index := (at - from) / width
		periods[index].merge(m.Classes)
		peaks[index].merge(m.Resources)
		highest.merge(m.Resources)
		total.merge(m.Classes)
		if m.Updated >= now-45 && m.Updated > live[id].at {
			live[id] = latest{m.Updated, m.Active}
		}
	}
	local := c.snapshots(now, from)
	err := model.VisitGatewayMetricMinutes(from, until, func(row model.GatewayMetricMinute) error {
		if row.BootID == c.bootID {
			if _, replaced := local[row.Bucket]; replaced {
				return nil
			}
		}
		var m minute
		if err := common.Unmarshal(row.Payload, &m); err != nil {
			return fmt.Errorf("invalid monitor snapshot: %w", err)
		}
		add(row.Bucket, row.BootID, m)
		return nil
	})
	if err != nil {
		return nil, err
	}
	for at, m := range local {
		add(at, c.bootID, m)
	}
	result := &Report{AsOf: now, Window: minutes, Nodes: len(live), Summary: total.point(first, now-first+1)}
	result.Summary.Resources = highest
	for _, node := range live {
		result.Active += node.active
	}
	for i := range periods {
		start := from + int64(i)*width
		end := min(now+1, start+width)
		if end <= first {
			continue
		}
		point := periods[i].point(start, end-max(first, start))
		point.Resources = peaks[i]
		result.Trend = append(result.Trend, point)
	}
	return result, nil
}

// Cache only anonymous aggregates, for less than one UI refresh interval.
// Serialize concurrent dashboard refreshes to bound DB work.
var reports = struct {
	sync.Mutex
	entries map[int]*Report
}{entries: map[int]*Report{}}

func Read(minutes int) (*Report, error) {
	reports.Lock()
	defer reports.Unlock()
	now := time.Now().Unix()
	if hit := reports.entries[minutes]; hit != nil && now >= hit.AsOf && now-hit.AsOf < 5 {
		return hit, nil
	}
	report, err := current.report(now, minutes)
	if err == nil {
		reports.entries[minutes] = report
	}
	return report, err
}
