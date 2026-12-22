package model

import (
	"strings"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

// UpdateOpenRouterMetadata never writes prices, identity, status or sync settings.
// Recheck empty fields under lock because the preview can predate a manual edit.
func UpdateOpenRouterMetadata(patch Model, overwrite bool) (bool, error) {
	changed := false
	err := DB.Transaction(func(tx *gorm.DB) error {
		var current Model
		if err := lockForUpdate(tx).Where("id = ? AND model_name = ?", patch.Id, patch.ModelName).First(&current).Error; err != nil {
			return err
		}
		updates := map[string]any{}
		text := func(column, old, value string) {
			if strings.TrimSpace(value) != "" && value != old && (overwrite || strings.TrimSpace(old) == "") {
				updates[column] = value
			}
		}
		number := func(column string, old, value int) {
			if value > 0 && value != old && (overwrite || old == 0) {
				updates[column] = value
			}
		}
		text("description", current.Description, patch.Description)
		text("icon", current.Icon, patch.Icon)
		number("vendor_id", current.VendorID, patch.VendorID)
		text("tags", current.Tags, patch.Tags)
		text("endpoints", current.Endpoints, patch.Endpoints)
		text("model_type", current.ModelType, NormalizeModelType(patch.ModelType))
		text("input_modalities", current.InputModalities, patch.InputModalities)
		text("output_modalities", current.OutputModalities, patch.OutputModalities)
		number("context_length", current.ContextLength, patch.ContextLength)
		number("max_output_tokens", current.MaxOutputTokens, patch.MaxOutputTokens)
		if len(updates) == 0 {
			return nil
		}
		updates["updated_time"] = common.GetTimestamp()
		result := tx.Model(&current).Updates(updates)
		changed = result.RowsAffected > 0
		return result.Error
	})
	return changed, err
}
