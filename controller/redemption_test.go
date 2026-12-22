package controller

import (
	"net/http"
	"strconv"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupRedemptionControllerTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	oldDB, oldLogDB := model.DB, model.LOG_DB
	oldMainType, oldLogType := common.MainDatabaseType(), common.LogDatabaseType()
	oldRedis := common.RedisEnabled
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	t.Cleanup(func() {
		model.DB, model.LOG_DB = oldDB, oldLogDB
		common.SetDatabaseTypes(oldMainType, oldLogType)
		common.RedisEnabled = oldRedis
		require.NoError(t, sqlDB.Close())
	})
	common.SetDatabaseTypes(common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
	common.RedisEnabled = false
	model.DB, model.LOG_DB = db, db
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.Log{}, &model.Redemption{}, &model.RedemptionClaim{}))
	require.NoError(t, db.Create(&[]model.User{
		{Id: 1, Username: "operator", AffCode: "op"},
		{Id: 2, Username: "recipient", AffCode: "user"},
	}).Error)
	return db
}

func TestRedemptionSharedCreateRedeemAndHistory(t *testing.T) {
	db := setupRedemptionControllerTestDB(t)
	c, w := newAuthenticatedContext(t, http.MethodPost, "/api/redemption/", gin.H{
		"name": "Lucky", "shared": true, "claim_limit": 1, "quota": 100, "max_quota": 200, "expired_time": common.GetTimestamp() + 3600,
		"status": 3, "claim_count": 50, "claimed_quota": 5000, "used_user_id": 99, "user_id": 99,
	}, 1)
	AddRedemption(c)
	result := decodeAPIResponse(t, w)
	require.True(t, result.Success, result.Message)
	var keys []string
	require.NoError(t, common.Unmarshal(result.Data, &keys))
	require.Len(t, keys, 1)
	var code model.Redemption
	require.NoError(t, db.First(&code).Error)
	assert.Equal(t, keys[0], code.Key)
	assert.True(t, code.Shared)
	assert.Equal(t, int64(1), code.ClaimLimit)
	assert.Equal(t, 1, code.UserId)
	assert.Equal(t, 200, code.MaxQuota)
	assert.Zero(t, code.ClaimCount)
	assert.Zero(t, code.ClaimedQuota)
	assert.Zero(t, code.UsedUserId)

	c, w = newAuthenticatedContext(t, http.MethodPost, "/api/user/topup", gin.H{"key": keys[0], "user_id": 1, "quota": 999}, 2)
	TopUp(c)
	result = decodeAPIResponse(t, w)
	require.True(t, result.Success, result.Message)
	var awarded int
	require.NoError(t, common.Unmarshal(result.Data, &awarded))
	assert.GreaterOrEqual(t, awarded, 100)
	assert.LessOrEqual(t, awarded, 200)

	c, w = newAuthenticatedContext(t, http.MethodPut, "/api/redemption/", gin.H{
		"id": code.Id, "name": "Fixed", "shared": true, "quota": 40, "max_quota": 0, "claim_limit": 500,
	}, 1)
	UpdateRedemption(c)
	require.True(t, decodeAPIResponse(t, w).Success)
	c, w = newAuthenticatedContext(t, http.MethodPost, "/api/user/topup", gin.H{"key": keys[0]}, 2)
	TopUp(c)
	result = decodeAPIResponse(t, w)
	assert.False(t, result.Success)
	assert.Equal(t, common.TranslateMessage(c, i18n.MsgRedemptionAlreadyClaimed), result.Message)
	c, w = newAuthenticatedContext(t, http.MethodPost, "/api/user/topup", gin.H{"key": keys[0]}, 1)
	TopUp(c)
	result = decodeAPIResponse(t, w)
	assert.False(t, result.Success)
	assert.Equal(t, common.TranslateMessage(c, i18n.MsgRedemptionExhausted), result.Message)

	c, w = newAuthenticatedContext(t, http.MethodPost, "/api/redemption/1/restock", gin.H{"count": 1}, 1)
	c.Params = gin.Params{{Key: "id", Value: strconv.Itoa(code.Id)}}
	RestockRedemption(c)
	result = decodeAPIResponse(t, w)
	require.True(t, result.Success, result.Message)
	var restocked model.Redemption
	require.NoError(t, common.Unmarshal(result.Data, &restocked))
	assert.Equal(t, keys[0], restocked.Key)
	assert.Equal(t, int64(2), restocked.ClaimLimit)
	assert.Equal(t, int64(1), restocked.ClaimCount)
	second, err := model.Redeem(keys[0], 1)
	require.NoError(t, err)
	assert.Equal(t, 40, second)

	c, w = newAuthenticatedContext(t, http.MethodGet, "/api/redemption/1/claims?p=2&page_size=1", nil, 1)
	c.Params = gin.Params{{Key: "id", Value: strconv.Itoa(code.Id)}}
	GetRedemptionClaims(c)
	result = decodeAPIResponse(t, w)
	require.True(t, result.Success, result.Message)
	var page struct {
		Items        []model.RedemptionClaim `json:"items"`
		Total        int                     `json:"total"`
		ClaimedQuota int                     `json:"claimed_quota"`
	}
	require.NoError(t, common.Unmarshal(result.Data, &page))
	assert.Equal(t, 2, page.Total)
	assert.Equal(t, awarded+40, page.ClaimedQuota)
	require.Len(t, page.Items, 1)
	assert.Equal(t, 2, page.Items[0].UserId)
	assert.Equal(t, awarded, page.Items[0].Quota)
	assert.NotContains(t, string(result.Data), keys[0])
}

func TestRedemptionValidatesScopeAwardsAndExpiry(t *testing.T) {
	db := setupRedemptionControllerTestDB(t)
	for _, tc := range []struct {
		name   string
		fields gin.H
	}{
		{"zero", gin.H{"quota": 0}},
		{"negative", gin.H{"quota": -1}},
		{"overflow", gin.H{"quota": int64(common.MaxQuota) + 1}},
		{"negative maximum", gin.H{"max_quota": -1}},
		{"inverted range", gin.H{"max_quota": 99}},
		{"empty range", gin.H{"max_quota": 100}},
		{"overflow maximum", gin.H{"max_quota": int64(common.MaxQuota) + 1}},
		{"single-use random", gin.H{"shared": false, "max_quota": 200, "claim_limit": 0}},
		{"shared batch", gin.H{"count": 2}},
		{"custom batch", gin.H{"shared": false, "claim_limit": 0, "key": "SALE", "count": 2}},
		{"internal whitespace", gin.H{"key": "New Year"}},
		{"invisible character", gin.H{"key": "New\u200bYear"}},
		{"custom code too long", gin.H{"key": strings.Repeat("奖", 33)}},
		{"zero stock", gin.H{"claim_limit": 0}},
		{"negative stock", gin.H{"claim_limit": -1}},
		{"excess stock", gin.H{"claim_limit": int64(model.MaxRedemptionClaims) + 1}},
		{"fractional stock", gin.H{"claim_limit": 1.5}},
		{"single-use with stock", gin.H{"shared": false}},
		{"expired", gin.H{"expired_time": common.GetTimestamp() - 1}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			input := gin.H{"shared": true, "name": "promo", "quota": 100, "count": 1, "claim_limit": 2}
			for k, v := range tc.fields {
				input[k] = v
			}
			c, w := newAuthenticatedContext(t, http.MethodPost, "/api/redemption/", input, 1)
			AddRedemption(c)
			assert.False(t, decodeAPIResponse(t, w).Success)
		})
	}
	var n int64
	require.NoError(t, db.Model(&model.Redemption{}).Count(&n).Error)
	assert.Zero(t, n)

	c, w := newAuthenticatedContext(t, http.MethodPost, "/api/redemption/", gin.H{"name": "legacy", "quota": 100, "count": 2}, 1)
	AddRedemption(c)
	result := decodeAPIResponse(t, w)
	require.True(t, result.Success)
	var keys []string
	require.NoError(t, common.Unmarshal(result.Data, &keys))
	require.Len(t, keys, 2)
	var code model.Redemption
	require.NoError(t, db.Where(&model.Redemption{Key: keys[0]}).First(&code).Error)
	assert.False(t, code.Shared)
	c, w = newAuthenticatedContext(t, http.MethodPut, "/api/redemption/", gin.H{"id": code.Id, "shared": true, "name": code.Name, "quota": 100}, 1)
	UpdateRedemption(c)
	assert.False(t, decodeAPIResponse(t, w).Success)
	_, err := model.Redeem(code.Key, 1)
	require.NoError(t, err)
	c, w = newAuthenticatedContext(t, http.MethodPut, "/api/redemption/?status_only=true", gin.H{"id": code.Id, "status": common.RedemptionCodeStatusEnabled}, 1)
	UpdateRedemption(c)
	assert.False(t, decodeAPIResponse(t, w).Success)
	_, err = model.Redeem(code.Key, 2)
	assert.ErrorIs(t, err, model.ErrRedeemFailed)
}

func TestRedemptionCustomKeyIncludesAllHistoricalCodes(t *testing.T) {
	db := setupRedemptionControllerTestDB(t)
	check := func(key string, available bool) {
		t.Helper()
		c, w := newAuthenticatedContext(t, http.MethodPost, "/api/redemption/check-key", gin.H{"key": key}, 1)
		CheckRedemptionKey(c)
		result := decodeAPIResponse(t, w)
		require.True(t, result.Success, result.Message)
		assert.JSONEq(t, `{"available":`+strconv.FormatBool(available)+`}`, string(result.Data))
	}
	add := func(key string, shared bool, success bool) {
		t.Helper()
		body := gin.H{"name": "Promo", "key": key, "quota": 120, "shared": shared}
		if shared {
			body["claim_limit"] = 3
		}
		c, w := newAuthenticatedContext(t, http.MethodPost, "/api/redemption/", body, 1)
		AddRedemption(c)
		result := decodeAPIResponse(t, w)
		require.Equal(t, success, result.Success, result.Message)
		if !success {
			assert.Equal(t, common.TranslateMessage(c, i18n.MsgRedemptionKeyTaken), result.Message)
			return
		}
		var codes []string
		require.NoError(t, common.Unmarshal(result.Data, &codes))
		assert.Equal(t, []string{strings.TrimSpace(key)}, codes)
	}

	check("春节_Gift-88", true)
	add("  春节_Gift-88  ", true, true)
	check(" 春节_gIFT-88 ", false)
	add("春节_gift-88", false, false)
	var code model.Redemption
	require.NoError(t, db.First(&code).Error)
	assert.Equal(t, "春节_Gift-88", code.Key)
	amount, err := model.Redeem("  春节_GIFT-88  ", 2)
	require.NoError(t, err)
	assert.Equal(t, 120, amount)
	_, err = model.Redeem(code.Key, 2)
	assert.ErrorIs(t, err, model.ErrRedemptionAlreadyClaimed)
	require.NoError(t, code.Delete())
	check("春节_Gift-88", false)
	add("春节_Gift-88", true, false)

	add("OnlyOne", false, true)
	_, err = model.Redeem("onlyone", 1)
	require.NoError(t, err)
	check("ONLYONE", false)
	add("OnlyOne", true, false)
	// Include pre-migration generated keys, even when expired.
	legacy := common.GetUUID()
	require.NoError(t, db.Create(&model.Redemption{Key: legacy, ExpiredTime: 1}).Error)
	check(strings.ToUpper(legacy), false)
	add(strings.ToUpper(legacy), false, false)
	add(strings.Repeat("福", 32), true, true)
}
