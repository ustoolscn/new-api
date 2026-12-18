package model

import (
	"errors"

	"github.com/QuantumNous/new-api/common"
)

// Shared strategies are templates. An applied group holds a local snapshot,
// so neither editing nor deleting a template changes live routing.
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
	result := DB.Model(&RouteStrategy{}).Where("id = ? AND revision = ?", item.ID, expected).
		Select("name", "config", "revision").Updates(&item)
	if result.Error != nil {
		return item, result.Error
	}
	if result.RowsAffected != 1 {
		return item, ErrStrategyChanged
	}
	return item, nil
}

func DeleteRouteStrategy(id int, revision string) error {
	if id < 1 || revision == "" {
		return ErrStrategyChanged
	}
	result := DB.Where("id = ? AND revision = ?", id, revision).Delete(&RouteStrategy{})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return ErrStrategyChanged
	}
	return nil
}
