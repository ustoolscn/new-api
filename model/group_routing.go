package model

import (
	"errors"
	"slices"
	"sort"
	"sync"
	"sync/atomic"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/pkg/availability"
	"gorm.io/gorm/clause"
)

type GroupRoute struct {
	Name      string `gorm:"primaryKey;size:64"`
	Revision  string `gorm:"size:40"`
	Config    string `gorm:"type:text"`
	NextProbe int64
	NextAlert int64
}

type RouteRule struct {
	ID       int    `json:"id"`
	Priority int    `json:"priority"`
	Weight   int    `json:"weight"`
	Model    string `json:"model"`
}

type RoutePolicy struct {
	Enabled  bool        `json:"enabled"`
	Auto     bool        `json:"auto"`
	Email    bool        `json:"email"`
	Interval int         `json:"interval"`
	Window   int         `json:"window"`
	Minimum  int         `json:"minimum"`
	Success  float64     `json:"success"`
	Latency  int         `json:"latency"`
	Rules    []RouteRule `json:"rules"`
}

type RouteMember struct {
	ID       int      `json:"id"`
	Name     string   `json:"name"`
	Models   []string `json:"models"`
	Enabled  bool     `json:"enabled"`
	Priority int      `json:"priority"`
	Weight   int      `json:"weight"`
}

func RouteMembers(group string) ([]RouteMember, error) {
	var abilities []Ability
	if err := DB.Where(commonGroupCol+" = ?", group).Order("channel_id, model").Find(&abilities).Error; err != nil {
		return nil, err
	}
	members := []RouteMember{}
	ids := []int{}
	for _, a := range abilities {
		if len(ids) == 0 || ids[len(ids)-1] != a.ChannelId {
			ids = append(ids, a.ChannelId)
			members = append(members, RouteMember{ID: a.ChannelId})
		}
		m := &members[len(members)-1]
		m.Models = append(m.Models, a.Model)
		m.Enabled = m.Enabled || a.Enabled
	}
	if len(ids) == 0 {
		return members, nil
	}
	var channels []Channel
	if err := DB.Select("id", "name", "priority", "weight", "status").Where("id IN ?", ids).Order("id").Find(&channels).Error; err != nil {
		return nil, err
	}
	byID := map[int]*Channel{}
	for i := range channels {
		byID[channels[i].Id] = &channels[i]
	}
	for i := range members {
		m := &members[i]
		if c := byID[m.ID]; c != nil {
			m.Name = c.Name
			m.Priority = int(c.GetPriority())
			m.Weight = c.GetWeight()
			m.Enabled = m.Enabled && c.Status == common.ChannelStatusEnabled
		} else {
			m.Enabled = false
		}
	}
	return members, nil
}

func LoadGroupPolicy(group string) (RoutePolicy, error) {
	var row GroupRoute
	var p RoutePolicy
	if err := DB.Where("name = ?", group).Find(&row).Error; err != nil {
		return p, err
	}
	if row.Config == "" {
		return RoutePolicy{Interval: 1, Window: 5, Minimum: 3, Success: 95, Latency: 3000, Rules: []RouteRule{}}, nil
	}
	err := common.UnmarshalJsonStr(row.Config, &p)
	return p, err
}

func SaveGroupPolicy(group string, p RoutePolicy) error {
	if group == "" || p.Interval < 1 || p.Interval > 60 || p.Window < p.Interval || p.Window > 120 || p.Minimum < 1 || p.Minimum > 100000 || p.Success <= 0 || p.Success > 100 || p.Latency < 1 || p.Latency > 120000 {
		return errors.New("invalid group routing thresholds")
	}
	members, err := RouteMembers(group)
	if err != nil {
		return err
	}
	models := map[int]map[string]bool{}
	for _, m := range members {
		models[m.ID] = map[string]bool{}
		for _, name := range m.Models {
			models[m.ID][name] = true
		}
	}
	for _, r := range p.Rules {
		if models[r.ID] == nil || r.Priority < -1000000 || r.Priority > 1000000 || r.Weight < 0 || r.Weight > 1000000 || (r.Model != "" && !models[r.ID][r.Model]) {
			return errors.New("invalid channel, probe model, priority or weight")
		}
		delete(models, r.ID)
	}
	if p.Enabled && (len(models) > 0 || len(p.Rules) == 0) {
		return errors.New("group membership changed, reload channels")
	}
	raw, err := common.Marshal(p)
	if err != nil {
		return err
	}
	row := GroupRoute{Name: group, Config: string(raw), Revision: common.GetUUID()}
	return DB.Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "name"}}, DoUpdates: clause.AssignmentColumns([]string{"config", "revision", "next_probe", "next_alert"})}).Create(&row).Error
}

// One delta per group/channel/TTFT bin per flush, shared by all nodes.
type RouteDelta struct {
	ID                              int64  `gorm:"primaryKey"`
	Revision                        string `gorm:"size:40;index:idx_route_window,priority:1"`
	ChannelID                       int
	Stamp                           int64 `gorm:"index;index:idx_route_window,priority:2"`
	Requests, Probes, Passed, Timed int64
	Bin                             int `gorm:"default:0"` // 0 means no timing, 1..BinCount are the status histogram bins.
	LastProbe                       int64
	ProbeOK                         bool
}

type RouteHealth struct {
	Users     int64   `json:"users"`
	Probes    int64   `json:"probes"`
	Rate      float64 `json:"rate"`
	TTFT      *int64  `json:"ttft"`
	LastProbe int64   `json:"last_probe"`
	ProbeOK   bool    `json:"probe_ok"`
	Bad       bool    `json:"bad"`
	Ready     bool    `json:"ready"`
}

func (d *RouteDelta) add(s RouteDelta) {
	d.Requests += s.Requests
	d.Probes += s.Probes
	d.Passed += s.Passed
	d.Timed += s.Timed
	if s.LastProbe > d.LastProbe {
		d.LastProbe = s.LastProbe
		d.ProbeOK = s.ProbeOK
	}
}

type routeTotals struct {
	RouteDelta
	histogram [availability.BinCount]int64
}

func (d *routeTotals) merge(row RouteDelta) {
	d.add(row)
	if row.Bin > 0 && row.Bin <= len(d.histogram) {
		d.histogram[row.Bin-1] += row.Timed
	}
}

func (d routeTotals) health(p RoutePolicy, now int64) RouteHealth {
	h := RouteHealth{Users: d.Requests, Probes: d.Probes, LastProbe: d.LastProbe, ProbeOK: d.ProbeOK}
	total := d.Requests + d.Probes
	if rate := availability.Percentage(total, d.Passed); rate != nil {
		h.Rate = *rate
	}
	h.TTFT = availability.MedianTTFT(d.histogram, d.Timed)
	enough := total >= int64(p.Minimum)
	h.Bad = enough && (h.Rate < p.Success || (h.TTFT != nil && *h.TTFT > int64(p.Latency)))
	h.Ready = enough && !h.Bad && h.TTFT != nil && h.ProbeOK && now-h.LastProbe <= int64(p.Interval*120)
	return h
}

type RouteState struct {
	GroupRoute
	Policy    RoutePolicy
	Rules     map[int]RouteRule
	Health    map[int]RouteHealth
	Overall   RouteHealth
	refreshed int64
}

type routeTable map[string]*RouteState

var routes atomic.Pointer[routeTable]

func CurrentRoute(group string) *RouteState {
	if table := routes.Load(); table != nil {
		return (*table)[group]
	}
	return nil
}

type routeKey struct {
	revision string
	id       int
	bin      int
}

var deltaMu, refreshMu sync.Mutex
var pendingRoutes = map[routeKey]RouteDelta{}

func (s *RouteState) Observe(id int, probe, ok bool, ms int64, hasTTFT bool) {
	if s == nil {
		return
	}
	if _, found := s.Rules[id]; !found {
		return
	}
	now := time.Now().Unix()
	bin := 0
	if hasTTFT && ms >= 0 {
		bin = availability.BinIndex(ms) + 1
	}
	k := routeKey{s.Revision, id, bin}
	deltaMu.Lock()
	defer deltaMu.Unlock()
	d := pendingRoutes[k]
	d.Stamp = now
	d.Revision = s.Revision
	d.ChannelID = id
	if probe {
		d.Probes++
		d.LastProbe = now
		d.ProbeOK = ok
	} else {
		d.Requests++
	}
	if ok {
		d.Passed++
	}
	d.Bin = bin
	if bin > 0 {
		d.Timed++
	}
	pendingRoutes[k] = d
}

func FlushRoutes() error {
	deltaMu.Lock()
	batch := pendingRoutes
	pendingRoutes = map[routeKey]RouteDelta{}
	deltaMu.Unlock()
	if len(batch) == 0 {
		return nil
	}
	rows := make([]RouteDelta, 0, len(batch))
	for _, d := range batch {
		rows = append(rows, d)
	}
	if err := DB.CreateInBatches(&rows, 50).Error; err != nil {
		deltaMu.Lock()
		defer deltaMu.Unlock()
		for k, d := range batch {
			if cur, ok := pendingRoutes[k]; ok {
				cur.add(d)
				d = cur
			}
			pendingRoutes[k] = d
		}
		return err
	}
	return nil
}

func RefreshRoutes() ([]*RouteState, error) {
	refreshMu.Lock()
	defer refreshMu.Unlock()
	if err := FlushRoutes(); err != nil {
		return nil, err
	}
	var rows []GroupRoute
	if err := DB.Find(&rows).Error; err != nil {
		return nil, err
	}
	table := routeTable{}
	list := []*RouteState{}
	now := time.Now().Unix()
	for _, row := range rows {
		var p RoutePolicy
		if err := common.UnmarshalJsonStr(row.Config, &p); err != nil {
			return nil, err
		}
		if !p.Enabled {
			continue
		}
		s := &RouteState{refreshed: now, GroupRoute: row, Policy: p, Rules: map[int]RouteRule{}, Health: map[int]RouteHealth{}}
		// Aggregate before transferring rows to keep reads bounded by channel count and fixed bin count.
		var deltas []struct {
			RouteDelta
			LastSuccess int64
		}
		if err := DB.Model(&RouteDelta{}).Select(`channel_id, bin, SUM(requests) AS requests,
 SUM(probes) AS probes, SUM(passed) AS passed, SUM(timed) AS timed,
 MAX(last_probe) AS last_probe,
 MAX(CASE WHEN probe_ok THEN last_probe ELSE 0 END) AS last_success`).
			Where("revision = ? AND stamp > ?", row.Revision, now-int64(p.Window*60)).
			Group("channel_id, bin").Scan(&deltas).Error; err != nil {
			return nil, err
		}
		totals := map[int]routeTotals{}
		var all routeTotals
		for _, d := range deltas {
			d.ProbeOK = d.LastProbe > 0 && d.LastSuccess == d.LastProbe
			t := totals[d.ChannelID]
			t.merge(d.RouteDelta)
			totals[d.ChannelID] = t
			all.merge(d.RouteDelta)
		}
		for _, r := range p.Rules {
			s.Rules[r.ID] = r
			s.Health[r.ID] = totals[r.ID].health(p, now)
		}
		s.Overall = all.health(p, now)
		table[row.Name] = s
		list = append(list, s)
	}
	routes.Store(&table)
	return list, nil
}

// Only promote a proven replacement when the configured first tier is impaired.
// Without a viable alternative all original priorities remain available.
func (s *RouteState) priorities(items []Ability) map[int]int {
	levels := map[int]int{}
	var top int
	for i, a := range items {
		v := 0
		if a.Priority != nil {
			v = int(*a.Priority)
		}
		if r, ok := s.Rules[a.ChannelId]; ok {
			v = r.Priority
		}
		levels[a.ChannelId] = v
		if i == 0 || v > top {
			top = v
		}
	}
	if !s.Policy.Auto || time.Now().Unix()-s.refreshed > 30 {
		return levels
	}
	impaired := false
	var healthy []int
	for id, v := range levels {
		h := s.Health[id]
		if v == top && h.Bad {
			impaired = true
		}
		if h.Ready {
			healthy = append(healthy, id)
		}
	}
	if !impaired || len(healthy) == 0 {
		return levels
	}
	// Preserve weighted sharing among healthy peers in the first tier.
	// Within backups prefer higher success, then lower latency.
	better := func(a, b int) bool {
		if levels[a] == top || levels[b] == top {
			return levels[a] == top && levels[b] != top
		}
		x, y := s.Health[a], s.Health[b]
		if x.Rate != y.Rate {
			return x.Rate > y.Rate
		}
		return *x.TTFT < *y.TTFT
	}
	sort.Slice(healthy, func(i, j int) bool { return better(healthy[i], healthy[j]) })
	rank := top + 1
	for i := len(healthy) - 1; i >= 0; i-- {
		id := healthy[i]
		nextTier := i > 0 && better(healthy[i-1], id)
		levels[id] = rank
		if nextTier {
			rank++
		}
	}
	return levels
}

func (s *RouteState) Preview(members []RouteMember, modelName string) map[int]int {
	var items []Ability
	for _, m := range members {
		if !m.Enabled || !slices.Contains(m.Models, modelName) {
			continue
		}
		priority := int64(m.Priority)
		items = append(items, Ability{ChannelId: m.ID, Priority: &priority})
	}
	return s.priorities(items)
}

func (s *RouteState) pick(items []Ability, retry int, excluded map[int]bool) int {
	levels := s.priorities(items)
	all, available := map[int]bool{}, map[int]bool{}
	for id, v := range levels {
		all[v] = true
		if !excluded[id] {
			available[v] = true
		}
	}
	tier := selectTargetPriority(sortedDescendingPriorities(all), sortedDescendingPriorities(available), retry)
	var choices []Ability
	sum := 0
	for _, a := range items {
		if excluded[a.ChannelId] || levels[a.ChannelId] != tier {
			continue
		}
		if r, ok := s.Rules[a.ChannelId]; ok {
			a.Weight = uint(r.Weight)
		}
		choices = append(choices, a)
		sum += int(a.Weight)
	}
	if len(choices) == 0 {
		return 0
	}
	if sum == 0 {
		return choices[common.GetRandomInt(len(choices))].ChannelId
	}
	n := common.GetRandomInt(sum)
	for _, a := range choices {
		n -= int(a.Weight)
		if n < 0 {
			return a.ChannelId
		}
	}
	return 0
}
