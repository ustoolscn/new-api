package model

import (
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/billing_setting"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const (
	priceModeKey  = "billing_setting.billing_mode"
	priceExprKey  = "billing_setting.billing_expr"
	videoPriceKey = "billing_setting.video_price"
)

var pricingKeys = []string{priceExprKey, priceModeKey, videoPriceKey, "ModelPrice", "ModelRatio", "CompletionRatio", "CacheRatio", "CreateCacheRatio"}

func isPricingOption(key string) bool {
	return slices.Contains(pricingKeys, key)
}

type ModelPriceChange struct {
	ModelName   string `json:"modelName"`
	BillingExpr string `json:"billingExpr"`
	Unset       bool   `json:"unset"`
}

// ApplyModelPrices merges only the selected models. The browser's preview may
// predate another import, especially after description translation.
func ApplyModelPrices(items []ModelPriceChange, fillEmpty bool) (int, error) {
	for i := range items {
		item := &items[i]
		item.ModelName = strings.TrimSpace(item.ModelName)
		item.BillingExpr = strings.TrimSpace(item.BillingExpr)
		if item.ModelName == "" || item.Unset != (item.BillingExpr == "") || (fillEmpty && item.Unset) {
			return 0, errors.New("invalid model pricing change")
		}
		if !item.Unset {
			if err := billing_setting.SmokeTestExpr(item.BillingExpr); err != nil {
				return 0, fmt.Errorf("%s: %w", item.ModelName, err)
			}
		}
	}
	if len(items) == 0 {
		return 0, nil
	}
	optionSyncMutex.Lock()
	defer optionSyncMutex.Unlock()

	var changes []Option
	count := 0
	err := DB.Transaction(func(tx *gorm.DB) error {
		// Provide a shared row to lock even for concurrent first imports on different nodes.
		anchor := Option{Key: priceModeKey, Value: "{}"}
		if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&anchor).Error; err != nil {
			return err
		}
		var rows []Option
		if err := lockForUpdate(tx).Where(commonKeyCol+" IN ?", pricingKeys).Order(commonKeyCol).Find(&rows).Error; err != nil {
			return err
		}
		common.OptionMapRWMutex.RLock()
		values := make(map[string]string)
		for _, key := range pricingKeys {
			values[key] = common.OptionMap[key]
		}
		common.OptionMapRWMutex.RUnlock()
		for _, row := range rows {
			values[row.Key] = row.Value
		}
		prices := make(map[string]map[string]json.RawMessage)
		for _, key := range pricingKeys {
			entries := make(map[string]json.RawMessage)
			if raw := strings.TrimSpace(values[key]); raw != "" {
				if err := common.UnmarshalJsonStr(raw, &entries); err != nil || entries == nil {
					return fmt.Errorf("invalid pricing option %s", key)
				}
			}
			prices[key] = entries
		}
		dirty := make(map[string]bool)
		for _, item := range items {
			name := item.ModelName
			if fillEmpty && (prices[priceExprKey][name] != nil || prices[videoPriceKey][name] != nil ||
				prices["ModelPrice"][name] != nil || prices["ModelRatio"][name] != nil) {
				continue
			}
			for _, key := range pricingKeys {
				if prices[key][name] != nil {
					delete(prices[key], name)
					dirty[key] = true
				}
			}
			if !item.Unset {
				expr, err := common.Marshal(item.BillingExpr)
				if err != nil {
					return err
				}
				prices[priceExprKey][name] = expr
				prices[priceModeKey][name] = json.RawMessage(`"tiered_expr"`)
				dirty[priceExprKey], dirty[priceModeKey] = true, true
			}
			count++
		}
		for _, key := range pricingKeys {
			if !dirty[key] {
				continue
			}
			raw, err := common.Marshal(prices[key])
			if err != nil {
				return err
			}
			option := Option{Key: key, Value: string(raw)}
			if err := tx.Clauses(clause.OnConflict{UpdateAll: true}).Create(&option).Error; err != nil {
				return err
			}
			changes = append(changes, option)
		}
		return nil
	})
	if err != nil {
		return 0, err
	}
	for _, option := range changes {
		if err := updateOptionMap(option.Key, option.Value); err != nil {
			return 0, err
		}
	}
	return count, nil
}
