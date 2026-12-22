package service

import (
	"strings"

	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
)

func GetUserUsableGroups(userGroup string) map[string]string {
	groupsCopy := setting.GetUserUsableGroupsCopy()
	autoExplicitlyRemoved := false
	if userGroup != "" {
		specialSettings, b := ratio_setting.GetGroupRatioSetting().GroupSpecialUsableGroup.Get(userGroup)
		if b {
			// 处理特殊可用分组
			for specialGroup, desc := range specialSettings {
				if strings.HasPrefix(specialGroup, "-:") {
					// 移除分组
					groupToRemove := strings.TrimPrefix(specialGroup, "-:")
					if groupToRemove == "auto" {
						autoExplicitlyRemoved = true
					}
					delete(groupsCopy, groupToRemove)
				} else if strings.HasPrefix(specialGroup, "+:") {
					// 添加分组
					groupToAdd := strings.TrimPrefix(specialGroup, "+:")
					groupsCopy[groupToAdd] = desc
				} else {
					// 直接添加分组
					groupsCopy[specialGroup] = desc
				}
			}
		}
		// 如果userGroup本身也是模型/渠道分组且不在UserUsableGroups中，返回UserUsableGroups + userGroup
		// 纯用户角色（未在GroupRatio中定义）不作为模型路由分组暴露
		if _, ok := groupsCopy[userGroup]; !ok && ratio_setting.ContainsGroupRatio(userGroup) {
			groupsCopy[userGroup] = "用户分组"
		}
	}
	// 开启默认使用自动分组且自动分组顺序非空时，系统内置自动提供 auto 分组，无需管理员手动创建
	if setting.DefaultUseAutoGroup && len(setting.GetAutoGroups()) > 0 && !autoExplicitlyRemoved {
		if _, exists := groupsCopy["auto"]; !exists {
			groupsCopy["auto"] = "自动分组"
		}
	}
	return groupsCopy
}

// ResolveDefaultUsingGroup picks the default model/channel routing group for a token
// without an explicit group when the user's group is a pure user role (not in GroupRatio).
func ResolveDefaultUsingGroup(userGroup string) string {
	if ratio_setting.ContainsGroupRatio(userGroup) {
		return userGroup
	}
	usable := GetUserUsableGroups(userGroup)
	if _, hasAuto := usable["auto"]; hasAuto && len(GetUserAutoGroup(userGroup)) > 0 {
		return "auto"
	}
	if _, hasDefault := usable["default"]; hasDefault && ratio_setting.ContainsGroupRatio("default") {
		return "default"
	}
	if ratio_setting.ContainsGroupRatio("default") {
		return "default"
	}
	for groupName := range usable {
		if groupName != "auto" && ratio_setting.ContainsGroupRatio(groupName) {
			return groupName
		}
	}
	return userGroup
}

func GroupInUserUsableGroups(userGroup, groupName string) bool {
	_, ok := GetUserUsableGroups(userGroup)[groupName]
	return ok
}

// GetUserUsableGroupsForUser merges base user-group usable groups with any groups
// granted by the user's currently active subscriptions (GrantGroupAccess=true).
func GetUserUsableGroupsForUser(userId int, userGroup string) map[string]string {
	groups := GetUserUsableGroups(userGroup)
	if userId <= 0 {
		return groups
	}
	granted, err := model.GetUserSubscriptionGrantedGroups(userId)
	if err != nil || len(granted) == 0 {
		return groups
	}
	for _, g := range granted {
		if g == "" || !ratio_setting.ContainsGroupRatio(g) {
			continue
		}
		if _, exists := groups[g]; exists {
			continue
		}
		desc := setting.GetUsableGroupDescription(g)
		if desc == "" {
			desc = "订阅专享分组"
		}
		groups[g] = desc
	}
	return groups
}

func GroupInUserUsableGroupsForUser(userId int, userGroup, groupName string) bool {
	_, ok := GetUserUsableGroupsForUser(userId, userGroup)[groupName]
	return ok
}

func GetUserAutoGroupForUser(userId int, userGroup string) []string {
	groups := GetUserUsableGroupsForUser(userId, userGroup)
	autoGroups := make([]string, 0)
	for _, group := range setting.GetAutoGroups() {
		if _, ok := groups[group]; ok {
			autoGroups = append(autoGroups, group)
		}
	}
	return autoGroups
}

// GetUserAutoGroup 根据用户分组获取自动分组设置
func GetUserAutoGroup(userGroup string) []string {
	groups := GetUserUsableGroups(userGroup)
	autoGroups := make([]string, 0)
	for _, group := range setting.GetAutoGroups() {
		if _, ok := groups[group]; ok {
			autoGroups = append(autoGroups, group)
		}
	}
	return autoGroups
}

// GetUserGroupRatio 获取用户使用某个分组的倍率
// userGroup 用户分组
// group 需要获取倍率的分组
func GetUserGroupRatio(userGroup, group string) float64 {
	ratio, ok := ratio_setting.GetGroupGroupRatio(userGroup, group)
	if ok {
		return ratio
	}
	return ratio_setting.GetGroupRatio(group)
}
