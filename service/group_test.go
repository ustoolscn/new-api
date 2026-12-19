package service

import (
	"testing"

	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
)

func TestPureUserRoleGroupIsolationAndRatioOverride(t *testing.T) {
	origGroupRatio := ratio_setting.GroupRatio2JSONString()
	origGroupGroupRatio := ratio_setting.GroupGroupRatio2JSONString()
	origUsableGroups := setting.UserUsableGroups2JSONString()
	origSpecial := ratio_setting.GetGroupRatioSetting().GroupSpecialUsableGroup.MarshalJSONString()
	t.Cleanup(func() {
		_ = ratio_setting.UpdateGroupRatioByJSONString(origGroupRatio)
		_ = ratio_setting.UpdateGroupGroupRatioByJSONString(origGroupGroupRatio)
		_ = setting.UpdateUserUsableGroupsByJSONString(origUsableGroups)
		_ = ratio_setting.GetGroupRatioSetting().GroupSpecialUsableGroup.UnmarshalJSON([]byte(origSpecial))
	})

	if err := ratio_setting.UpdateGroupRatioByJSONString(`{"default":1,"model-a":1,"model-pro":1.5}`); err != nil {
		t.Fatalf("update group ratio: %v", err)
	}
	if err := setting.UpdateUserUsableGroupsByJSONString(`{"default":"默认","model-a":"模型分组A"}`); err != nil {
		t.Fatalf("update usable groups: %v", err)
	}
	if err := ratio_setting.UpdateGroupGroupRatioByJSONString(`{"role-a":{"model-a":0.8}}`); err != nil {
		t.Fatalf("update group-group ratio: %v", err)
	}
	if err := ratio_setting.GetGroupRatioSetting().GroupSpecialUsableGroup.UnmarshalJSON([]byte(`{"role-a":{"+:model-pro":"VIP专属"}}`)); err != nil {
		t.Fatalf("update special usable group: %v", err)
	}

	usable := GetUserUsableGroups("role-a")
	if _, exists := usable["role-a"]; exists {
		t.Fatalf("pure user role should not be injected into usable model groups: %v", usable)
	}
	if _, exists := usable["model-pro"]; !exists {
		t.Fatalf("expected special granted model group model-pro in usable groups: %v", usable)
	}

	if got := GetUserGroupRatio("role-a", "model-a"); got != 0.8 {
		t.Fatalf("expected role-a override ratio 0.8 for model-a, got %v", got)
	}
	if got := GetUserGroupRatio("default", "model-a"); got != 1.0 {
		t.Fatalf("expected default base ratio 1.0 for model-a, got %v", got)
	}
	if got := ResolveDefaultUsingGroup("role-a"); got != "default" {
		t.Fatalf("expected pure user role fallback usingGroup to default, got %q", got)
	}
	if got := ResolveDefaultUsingGroup("model-a"); got != "model-a" {
		t.Fatalf("expected real model group to resolve to itself, got %q", got)
	}
}

func TestAutoGroupBuiltInWhenDefaultEnabled(t *testing.T) {
	origDefaultAuto := setting.DefaultUseAutoGroup
	origAutoGroups := setting.AutoGroups2JsonString()
	origUsableGroups := setting.UserUsableGroups2JSONString()
	origSpecial := ratio_setting.GetGroupRatioSetting().GroupSpecialUsableGroup.MarshalJSONString()
	t.Cleanup(func() {
		setting.DefaultUseAutoGroup = origDefaultAuto
		_ = setting.UpdateAutoGroupsByJsonString(origAutoGroups)
		_ = setting.UpdateUserUsableGroupsByJSONString(origUsableGroups)
		_ = ratio_setting.GetGroupRatioSetting().GroupSpecialUsableGroup.UnmarshalJSON([]byte(origSpecial))
	})

	_ = setting.UpdateUserUsableGroupsByJSONString(`{"default":"默认"}`)
	_ = setting.UpdateAutoGroupsByJsonString(`["default"]`)
	_ = ratio_setting.GetGroupRatioSetting().GroupSpecialUsableGroup.UnmarshalJSON([]byte(`{"blocked":{"-:auto":"disable"}}`))

	setting.DefaultUseAutoGroup = false
	if _, ok := GetUserUsableGroups("default")["auto"]; ok {
		t.Fatalf("auto group should not be auto-injected when DefaultUseAutoGroup is false")
	}

	setting.DefaultUseAutoGroup = true
	usable := GetUserUsableGroups("default")
	if desc, ok := usable["auto"]; !ok || desc == "" {
		t.Fatalf("expected built-in auto group when DefaultUseAutoGroup is true, got %v", usable)
	}
	if _, ok := GetUserUsableGroups("blocked")["auto"]; ok {
		t.Fatalf("explicit -:auto special rule should still hide built-in auto group")
	}
}
