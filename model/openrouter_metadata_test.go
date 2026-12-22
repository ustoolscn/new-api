package model

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestOpenRouterBatchFieldIsolation(t *testing.T) {
	db := modelGroupDB(t)
	require.NoError(t, db.AutoMigrate(&Model{}))
	m := Model{ModelName: "custom", Status: 0, SyncOfficial: 0, NameRule: 1, Endpoints: "custom endpoints", ModelType: "image", VendorID: 42}
	require.NoError(t, m.Insert())
	const expr = `{"custom":"flat(1)"}`
	common.OptionMap[priceExprKey] = expr
	patch := Model{Id: m.Id, ModelName: m.ModelName, Description: "first", Tags: "tag"}
	changed, err := UpdateOpenRouterMetadata(patch, false)
	require.NoError(t, err)
	assert.True(t, changed)
	patch = Model{Id: m.Id, ModelName: m.ModelName, Description: "second", Status: 1, SyncOfficial: 1, Tags: "  "}
	changed, err = UpdateOpenRouterMetadata(patch, false)
	require.NoError(t, err)
	assert.False(t, changed)
	changed, err = UpdateOpenRouterMetadata(patch, true)
	require.NoError(t, err)
	assert.True(t, changed)
	var got Model
	require.NoError(t, db.First(&got, m.Id).Error)
	assert.Equal(t, "second", got.Description)
	assert.Equal(t, "tag", got.Tags)
	assert.Equal(t, "custom endpoints", got.Endpoints)
	assert.Equal(t, "image", got.ModelType)
	assert.Equal(t, 42, got.VendorID)
	assert.Equal(t, 0, got.Status)
	assert.Equal(t, 0, got.SyncOfficial)
	assert.Equal(t, 1, got.NameRule)
	assert.Equal(t, expr, common.OptionMap[priceExprKey])
}
