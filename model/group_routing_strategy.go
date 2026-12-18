package model

import (
	"errors"
	"fmt"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// Groups keep a materialized policy so request selection needs no library lookup.
type RouteStrategy struct {
	ID       int         `json:"id" gorm:"primaryKey"`
	Name     string      `json:"name" gorm:"size:160;uniqueIndex"`
	Revision string      `json:"revision" gorm:"size:40"`
	Config   string      `json:"-" gorm:"type:text"`
	Settings RoutePolicy `json:"settings" gorm:"-"`
}

type RouteStrategySource struct {
	Group string `json:"group"`
	RoutePreset
}

type RouteStrategyLibrary struct {
	Items   []RouteStrategy       `json:"items"`
	Sources []RouteStrategySource `json:"sources,omitempty"`
}

func LoadRouteStrategies(includeSources bool) (RouteStrategyLibrary, error) {
	var library RouteStrategyLibrary
	if err := DB.Order("id").Find(&library.Items).Error; err != nil {
		return library, err
	}
	for i := range library.Items {
		item := &library.Items[i]
		if err := common.UnmarshalJsonStr(item.Config, &item.Settings); err != nil {
			return library, err
		}
		item.Settings.syncRankOrder()
	}
	if !includeSources {
		return library, nil
	}
	// Import existing settings on demand. Never export a group's switches,
	// channel models, costs, priorities or balance credentials.
	var groups []GroupRoute
	if err := DB.Select("name", "config").Where("config <> ''").Order("name").Find(&groups).Error; err != nil {
		return library, err
	}
	for _, group := range groups {
		var p RoutePolicy
		if err := common.UnmarshalJsonStr(group.Config, &p); err != nil {
			return library, err
		}
		p.syncRankOrder()
		markLegacyLinks(&p, library.Items)
		presets := p.Presets
		p.Enabled, p.Auto, p.Email = false, false, false
		p.ActivePreset, p.Presets, p.Rules = "", nil, nil
		library.Sources = append(library.Sources, RouteStrategySource{Group: group.Name, RoutePreset: RoutePreset{Settings: p}})
		for _, preset := range presets {
			preset.Settings.syncRankOrder()
			library.Sources = append(library.Sources, RouteStrategySource{Group: group.Name, RoutePreset: preset})
		}
	}
	return library, nil
}

var ErrStrategyChanged = errors.New("strategy changed or deleted, reload before saving")
var ErrStrategyNameTaken = errors.New("strategy name already exists")

func SaveRouteStrategy(item RouteStrategy) (RouteStrategy, error) {
	item.Settings.syncRankOrder()
	if item.ID < 0 || (item.ID == 0) != (item.Revision == "") {
		return item, ErrStrategyChanged
	}
	if err := validateRoutePreset(item.Name, item.Settings); err != nil {
		return item, err
	}
	var count int64
	if err := DB.Model(&RouteStrategy{}).Where("name = ? AND id <> ?", item.Name, item.ID).Count(&count).Error; err != nil {
		return item, err
	}
	if count > 0 {
		return item, ErrStrategyNameTaken
	}
	raw, err := common.Marshal(item.Settings)
	if err != nil {
		return item, err
	}
	expected := item.Revision
	item.Config, item.Revision = string(raw), common.GetUUID()
	if item.ID == 0 {
		err = DB.Create(&item).Error
		return item, err
	}
	err = changeRouteStrategy(item.ID, expected, &item)
	return item, err
}

func DeleteRouteStrategy(id int, revision string) error {
	if id < 1 || revision == "" {
		return ErrStrategyChanged
	}
	return changeRouteStrategy(id, revision, nil)
}

// Surface pre-link snapshots to editors without rewriting any data on read.
func MarkRouteStrategyLinks(p *RoutePolicy) error {
	if !slices.ContainsFunc(p.Presets, func(r RoutePreset) bool { return r.StrategyID == 0 && !r.Local }) {
		return nil
	}
	lib, err := LoadRouteStrategies(false)
	if err != nil {
		return err
	}
	markLegacyLinks(p, lib.Items)
	return nil
}

func markLegacyLinks(p *RoutePolicy, items []RouteStrategy) {
	for i := range p.Presets {
		r := &p.Presets[i]
		for _, item := range items {
			if legacyStrategyLink(*r, item) {
				r.StrategyID, r.StrategyRevision = item.ID, item.Revision
				break
			}
		}
	}
}

// Always apply the server copy. Lock in ID order when committing a group edit.
func checkStrategyLinks(db *gorm.DB, p *RoutePolicy, lock bool) error {
	var ids []int
	for _, r := range p.Presets {
		if r.StrategyID != 0 {
			ids = append(ids, r.StrategyID)
		}
	}
	if len(ids) == 0 {
		return nil
	}
	q := db.Where("id IN ?", ids).Order("id")
	if lock {
		q = q.Clauses(clause.Locking{Strength: "UPDATE"})
	}
	var items []RouteStrategy
	if err := q.Find(&items).Error; err != nil {
		return err
	}
	byID := map[int]RouteStrategy{}
	for _, item := range items {
		byID[item.ID] = item
	}
	for i := range p.Presets {
		r := &p.Presets[i]
		if r.StrategyID == 0 {
			continue
		}
		item, ok := byID[r.StrategyID]
		if !ok || item.Revision != r.StrategyRevision || r.Local {
			return ErrStrategyChanged
		}
		if !lock {
			var settings RoutePolicy
			if err := common.UnmarshalJsonStr(item.Config, &settings); err != nil {
				return err
			}
			r.Settings = settings
		}
	}
	return nil
}

func changeRouteStrategy(id int, revision string, next *RouteStrategy) error {
	return DB.Transaction(func(tx *gorm.DB) error {
		var old RouteStrategy
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ? AND revision = ?", id, revision).Take(&old).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrStrategyChanged
			}
			return err
		}
		if err := common.UnmarshalJsonStr(old.Config, &old.Settings); err != nil {
			return err
		}
		old.Settings.syncRankOrder()
		q := tx.Model(&RouteStrategy{}).Where("id = ? AND revision = ?", id, revision)
		var result *gorm.DB
		if next == nil {
			result = q.Delete(&RouteStrategy{})
		} else {
			result = q.Select("name", "config", "revision").Updates(next)
		}
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrStrategyChanged
		}
		var groups []GroupRoute
		if err := tx.Where("config <> ''").Order("name").Find(&groups).Error; err != nil {
			return err
		}
		for _, group := range groups {
			if err := syncStrategyGroup(tx, group, old, next); err != nil {
				return fmt.Errorf("%s: %w", group.Name, err)
			}
		}
		return nil
	})
}

func presetAlias(base string, n int) string {
	if n == 1 {
		return base
	}
	suffix := " (" + strconv.Itoa(n) + ")"
	runes := []rune(base)
	return string(runes[:min(len(runes), 40-len(suffix))]) + suffix
}

// Legacy copies have no ID. Only infer a link for an exact settings match
// with the old library name or the collision suffix generated by groupCopy.
func legacyStrategyLink(r RoutePreset, old RouteStrategy) bool {
	if r.Local || r.StrategyID != 0 {
		return false
	}
	if r.Name != old.Name {
		i := strings.LastIndex(r.Name, " (")
		if i < 0 {
			return false
		}
		n, err := strconv.Atoi(strings.TrimSuffix(r.Name[i+2:], ")"))
		if err != nil || n < 2 || r.Name != presetAlias(old.Name, n) {
			return false
		}
	}
	r.Settings.syncRankOrder()
	return reflect.DeepEqual(r.Settings, old.Settings)
}

func syncStrategyGroup(tx *gorm.DB, g GroupRoute, old RouteStrategy, next *RouteStrategy) error {
	var p RoutePolicy
	if err := common.UnmarshalJsonStr(g.Config, &p); err != nil {
		return err
	}
	before := p
	changed, active := false, false
	for i := range p.Presets {
		r := &p.Presets[i]
		if r.StrategyID != old.ID && !legacyStrategyLink(*r, old) {
			continue
		}
		changed = true
		if next == nil {
			r.StrategyID, r.StrategyRevision, r.Local = 0, "", true
			continue
		}
		selected := p.ActivePreset == r.Name
		r.StrategyID, r.StrategyRevision, r.Settings = next.ID, next.Revision, next.Settings
		if old.Name != next.Name {
			for n := 1; ; n++ {
				name := presetAlias(next.Name, n)
				if name == r.Name || !slices.ContainsFunc(p.Presets, func(other RoutePreset) bool { return other.Name == name }) {
					r.Name = name
					break
				}
			}
		}
		if selected {
			p.ActivePreset = r.Name
			active = true
		}
	}
	if !changed {
		return nil
	}
	cols := []string{"config", "revision", "sample_revision"}
	if active {
		if err := p.resolvePreset(); err != nil {
			return err
		}
		if p.IQ && !slices.ContainsFunc(p.Rules, func(r RouteRule) bool { return !r.Image && r.Model != "" }) {
			return errors.New("IQ checks require a text probe model")
		}
		if before.Interval != p.Interval {
			g.NextProbe = 0
			if p.Enabled {
				g.NextProbe = time.Now().Unix() + int64(p.Interval)*60
			}
			cols = append(cols, "next_probe")
		}
		if before.IQ != p.IQ || before.IQInterval != p.IQInterval || before.Question != p.Question || before.Keywords != p.Keywords {
			g.NextIQ = 0
			cols = append(cols, "next_iq")
		}
	}
	raw, err := common.Marshal(p)
	if err != nil {
		return err
	}
	if len(raw) > 65535 {
		return errors.New("group policy exceeds 65535 bytes")
	}
	prior := g.Revision
	if g.SampleRevision == "" {
		g.SampleRevision = prior
	}
	g.Config, g.Revision = string(raw), common.GetUUID()
	res := tx.Model(&GroupRoute{}).Where("name = ? AND revision = ?", g.Name, prior).Select(cols).Updates(&g)
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected != 1 {
		return ErrRouteChanged
	}
	return nil
}
