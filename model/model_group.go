package model

import (
	"errors"
	"maps"
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"gorm.io/gorm"
)

var (
	ErrInvalidModelGroup  = errors.New("invalid or protected model group")
	ErrModelGroupNotFound = errors.New("model group does not exist")
)

// DeleteModelGroup is an explicit administrative action. Editing a ratio,
// hiding a group or changing a membership tier must never disable channels.
func DeleteModelGroup(name string) error {
	if name == "" || name != strings.TrimSpace(name) || name == "default" || name == "auto" || strings.Contains(name, ",") {
		return ErrInvalidModelGroup
	}

	optionSyncMutex.Lock()
	defer optionSyncMutex.Unlock()

	var changes []Option
	err := DB.Transaction(func(tx *gorm.DB) error {
		// Older ability rows can contain spaces from a channel's CSV. MySQL's
		// default collation may also match unrelated names by case or accent.
		routeName, abilityGroup := "name", "TRIM("+commonGroupCol+")"
		if common.UsingMainDatabase(common.DatabaseTypeMySQL) {
			routeName, abilityGroup = "BINARY name", "BINARY "+abilityGroup
		}
		var err error
		changes, err = removeModelGroupOptions(tx, name, abilityGroup)
		if err != nil {
			return err
		}
		if err := tx.Where(routeName+" = ?", name).Delete(&GroupRoute{}).Error; err != nil {
			return err
		}
		if err := detachModelGroupChannels(tx, name); err != nil {
			return err
		}
		// Include orphaned abilities, even if a channel was removed previously.
		return tx.Where(abilityGroup+" = ?", name).Delete(&Ability{}).Error
	})
	if err != nil {
		return err
	}
	for _, option := range changes {
		if err := updateOptionMap(option.Key, option.Value); err != nil {
			return err
		}
	}
	// Serialize with refresh, which may have read the old policy before commit.
	refreshMu.Lock()
	if current := routes.Load(); current != nil && (*current)[name] != nil {
		next := maps.Clone(*current)
		delete(next, name)
		routes.Store(&next)
	}
	refreshMu.Unlock()
	InitChannelCache()
	return nil
}

// Read the latest persisted options under lock. Only use the built-in settings
// for rows that have never been saved on this installation.
func removeModelGroupOptions(tx *gorm.DB, name, abilityGroup string) ([]Option, error) {
	keys := []string{"GroupRatio", "UserUsableGroups", "AutoGroups"}
	var rows []Option
	if err := lockForUpdate(tx).Where(commonKeyCol+" IN ?", keys).Order(commonKeyCol).Find(&rows).Error; err != nil {
		return nil, err
	}
	values := map[string]string{
		"GroupRatio":       ratio_setting.GroupRatio2JSONString(),
		"UserUsableGroups": setting.UserUsableGroups2JSONString(),
		"AutoGroups":       setting.AutoGroups2JsonString(),
	}
	for _, row := range rows {
		values[row.Key] = row.Value
	}
	var ratios map[string]float64
	var usable map[string]string
	var auto []string
	if err := common.UnmarshalJsonStr(values["GroupRatio"], &ratios); err != nil {
		return nil, err
	}
	if err := common.UnmarshalJsonStr(values["UserUsableGroups"], &usable); err != nil {
		return nil, err
	}
	if err := common.UnmarshalJsonStr(values["AutoGroups"], &auto); err != nil {
		return nil, err
	}
	_, priced := ratios[name]
	_, selectable := usable[name]
	if !priced && !selectable {
		// The overview also lists groups left behind by the old delete flow.
		var binding Ability
		result := tx.Select("channel_id").Where(abilityGroup+" = ?", name).Limit(1).Find(&binding)
		if result.Error != nil {
			return nil, result.Error
		}
		if result.RowsAffected == 0 {
			return nil, ErrModelGroupNotFound
		}
	}
	updates := make(map[string]any, len(keys))
	if priced {
		delete(ratios, name)
		updates["GroupRatio"] = ratios
	}
	if selectable {
		delete(usable, name)
		updates["UserUsableGroups"] = usable
	}
	remaining := slices.DeleteFunc(auto, func(g string) bool { return g == name })
	if len(remaining) < len(auto) {
		updates["AutoGroups"] = remaining
	}
	changes := make([]Option, 0, len(updates))
	for _, key := range keys {
		value, changed := updates[key]
		if !changed {
			continue
		}
		raw, err := common.Marshal(value)
		if err != nil {
			return nil, err
		}
		row := Option{Key: key, Value: string(raw)}
		if err := tx.Save(&row).Error; err != nil {
			return nil, err
		}
		changes = append(changes, row)
	}
	return changes, nil
}

func detachModelGroupChannels(tx *gorm.DB, name string) error {
	// CSV membership must match a complete, trimmed name. This also covers
	// channels without models, which have no entry in the abilities table.
	var channels []Channel
	pattern := "%" + channelGroupLikeEscaper.Replace(name) + "%"
	if err := lockForUpdate(tx).Select("id", "group").
		Where(commonGroupCol+" LIKE ? ESCAPE '!'", pattern).
		Order("id").Find(&channels).Error; err != nil {
		return err
	}
	for _, channel := range channels {
		groups := channel.GetGroups()
		if !slices.Contains(groups, name) {
			continue
		}
		groups = slices.DeleteFunc(groups, func(g string) bool { return g == name })
		updates := map[string]any{"group": strings.Join(groups, ",")}
		if len(groups) == 0 {
			updates["status"] = common.ChannelStatusManuallyDisabled
			if err := tx.Where("channel_id = ?", channel.Id).Delete(&Ability{}).Error; err != nil {
				return err
			}
		}
		if err := tx.Model(&Channel{}).Where("id = ?", channel.Id).Updates(updates).Error; err != nil {
			return err
		}
	}
	return nil
}
