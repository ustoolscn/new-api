package model

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/billing_setting"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestApplyModelPrices(t *testing.T) {
	db := modelGroupDB(t)
	modes, err := common.Marshal(billing_setting.GetBillingModeCopy())
	require.NoError(t, err)
	exprs, err := common.Marshal(billing_setting.GetBillingExprCopy())
	require.NoError(t, err)
	t.Cleanup(func() {
		assert.NoError(t, updateOptionMap(priceModeKey, string(modes)))
		assert.NoError(t, updateOptionMap(priceExprKey, string(exprs)))
	})
	const first = `tier("base", p * 2 + c * 6)`
	const second = `tier("base", p * 3 + c * 8)`
	apply := func(fill bool, items ...ModelPriceChange) int {
		t.Helper()
		n, err := ApplyModelPrices(items, fill)
		require.NoError(t, err)
		return n
	}
	common.OptionMap["ModelPrice"] = `{"free":0}`
	assert.Equal(t, 1, apply(true, ModelPriceChange{ModelName: "a", BillingExpr: first}))
	// Simulate a second node with a stale local option snapshot.
	common.OptionMap[priceExprKey] = "{}"
	common.OptionMap[priceModeKey] = "{}"
	assert.Equal(t, 1, apply(true, ModelPriceChange{ModelName: "a", BillingExpr: second}, ModelPriceChange{ModelName: "free", BillingExpr: second}, ModelPriceChange{ModelName: "b", BillingExpr: second}))
	assert.Equal(t, map[string]string{"a": first, "b": second}, billing_setting.GetBillingExprCopy())
	assert.Equal(t, "tiered_expr", billing_setting.GetBillingMode("a"))
	assert.Equal(t, 1, apply(false, ModelPriceChange{ModelName: "a", BillingExpr: second}))
	assert.Equal(t, map[string]string{"a": second, "b": second}, billing_setting.GetBillingExprCopy())
	_, err = ApplyModelPrices([]ModelPriceChange{{ModelName: "a"}}, false)
	require.Error(t, err)
	assert.Equal(t, 1, apply(false, ModelPriceChange{ModelName: "b", Unset: true}))
	assert.Equal(t, map[string]string{"a": second}, billing_setting.GetBillingExprCopy())
	require.NoError(t, db.Exec("CREATE TRIGGER reject_mode BEFORE UPDATE ON options WHEN NEW.key = 'billing_setting.billing_mode' BEGIN SELECT RAISE(ABORT, 'failed'); END").Error)
	_, err = ApplyModelPrices([]ModelPriceChange{{ModelName: "c", BillingExpr: first}}, false)
	require.Error(t, err)
	var row Option
	require.NoError(t, db.First(&row, Option{Key: priceExprKey}).Error)
	assert.JSONEq(t, common.OptionMap[priceExprKey], row.Value)
	assert.Equal(t, map[string]string{"a": second}, billing_setting.GetBillingExprCopy())
}
