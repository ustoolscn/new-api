package controller

import (
	"net/http"
	"sort"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"

	"github.com/gin-gonic/gin"
)

func GetGroups(c *gin.Context) {
	scope := c.Query("scope")
	groupSet := make(map[string]struct{})
	if scope == "user" {
		// Membership/user groups only: never mix model/channel routing groups into user membership options.
		groupSet["default"] = struct{}{}
		for groupName := range common.GetTopupGroupRatioCopy() {
			if groupName != "" {
				groupSet[groupName] = struct{}{}
			}
		}
		groupRatioSetting := ratio_setting.GetGroupRatioSetting()
		if groupRatioSetting != nil {
			if groupRatioSetting.GroupGroupRatio != nil {
				for groupName := range groupRatioSetting.GroupGroupRatio.ReadAll() {
					if groupName != "" {
						groupSet[groupName] = struct{}{}
					}
				}
			}
			if groupRatioSetting.GroupSpecialUsableGroup != nil {
				for groupName := range groupRatioSetting.GroupSpecialUsableGroup.ReadAll() {
					if groupName != "" {
						groupSet[groupName] = struct{}{}
					}
				}
			}
		}
		for _, groupName := range model.GetDistinctUserGroups() {
			if groupName != "" {
				groupSet[groupName] = struct{}{}
			}
		}
	} else {
		for groupName := range ratio_setting.GetGroupRatioCopy() {
			if groupName != "" {
				groupSet[groupName] = struct{}{}
			}
		}
	}
	groupNames := make([]string, 0, len(groupSet))
	for groupName := range groupSet {
		groupNames = append(groupNames, groupName)
	}
	sort.Slice(groupNames, func(i, j int) bool {
		if groupNames[i] == "default" {
			return true
		}
		if groupNames[j] == "default" {
			return false
		}
		return groupNames[i] < groupNames[j]
	})
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    groupNames,
	})
}

func GetUserGroups(c *gin.Context) {
	userGroup := ""
	userId := c.GetInt("id")
	userGroup, _ = model.GetUserGroup(userId, false)
	resp := buildUserGroupsResponseForUser(userId, userGroup)
	c.JSON(http.StatusOK, service.TranslateAPIResponse(c, "user_groups", resp, userGroupsTranslationPaths))
}

func buildUserGroupsResponse(userGroup string) gin.H {
	return buildUserGroupsResponseForUser(0, userGroup)
}

func buildUserGroupsResponseForUser(userId int, userGroup string) gin.H {
	usableGroups := make(map[string]map[string]interface{})
	userUsableGroups := service.GetUserUsableGroupsForUser(userId, userGroup)
	for groupName := range ratio_setting.GetGroupRatioCopy() {
		// UserUsableGroups contains the groups that the user can use.
		if desc, ok := userUsableGroups[groupName]; ok {
			usableGroups[groupName] = map[string]interface{}{
				"key":   groupName,
				"ratio": service.GetUserGroupRatio(userGroup, groupName),
				"desc":  desc,
			}
		}
	}
	if autoDesc, ok := userUsableGroups["auto"]; ok {
		desc := setting.GetUsableGroupDescription("auto")
		if desc == "" {
			desc = autoDesc
		}
		if desc == "" {
			desc = "自动分组"
		}
		usableGroups["auto"] = map[string]interface{}{
			"key":   "auto",
			"ratio": "自动",
			"desc":  desc,
		}
	}
	resp := gin.H{
		"success": true,
		"message": "",
		"data":    usableGroups,
	}
	return resp
}
