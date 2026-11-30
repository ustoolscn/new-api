package controller

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestGetChannelUsageHandler(t *testing.T) {
	db := setupModelListControllerTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.QuotaData{}))

	model.CacheQuotaDataLock.Lock()
	oldCache := model.CacheQuotaData
	model.CacheQuotaData = make(map[string]*model.QuotaData)
	model.CacheQuotaDataLock.Unlock()
	t.Cleanup(func() {
		model.CacheQuotaDataLock.Lock()
		model.CacheQuotaData = oldCache
		model.CacheQuotaDataLock.Unlock()
	})

	tag := "team-a"
	require.NoError(t, db.Create(&[]model.Channel{
		{Id: 501, Name: "openai-main", Key: "sk-1", UsedQuota: 1200, Tag: &tag},
		{Id: 502, Name: "openai-backup", Key: "sk-2", UsedQuota: 800, Tag: &tag},
	}).Error)
	require.NoError(t, db.Create(&[]model.QuotaData{
		{UserID: 1, ModelName: "gpt-4o", CreatedAt: 3600, ChannelID: 501, Quota: 300, Count: 2, TokenUsed: 1000},
		{UserID: 1, ModelName: "gpt-4o-mini", CreatedAt: 7200, ChannelID: 502, Quota: 200, Count: 1, TokenUsed: 500},
	}).Error)

	t.Run("channel usage success and validation", func(t *testing.T) {
		for _, tc := range []struct {
			name      string
			channelID string
			query     string
			success   bool
			quota     int64
		}{
			{"valid", "501", "start_timestamp=3600&end_timestamp=10800", true, 300},
			{"missing channel", "999", "start_timestamp=3600&end_timestamp=10800", false, 0},
			{"invalid id", "abc", "start_timestamp=3600&end_timestamp=10800", false, 0},
			{"zero id", "0", "start_timestamp=3600&end_timestamp=10800", false, 0},
			{"missing start", "501", "end_timestamp=10800", false, 0},
			{"missing end", "501", "start_timestamp=3600", false, 0},
			{"invalid range", "501", "start_timestamp=10800&end_timestamp=3600", false, 0},
			{"range too large", "501", "start_timestamp=3600&end_timestamp=99999999", false, 0},
		} {
			t.Run(tc.name, func(t *testing.T) {
				recorder := httptest.NewRecorder()
				ctx, _ := gin.CreateTestContext(recorder)
				ctx.Params = gin.Params{{Key: "id", Value: tc.channelID}}
				ctx.Request = httptest.NewRequest(http.MethodGet, "/?"+tc.query, nil)

				GetChannelUsage(ctx)

				var payload struct {
					Success bool                      `json:"success"`
					Message string                    `json:"message"`
					Data    *model.ChannelUsageReport `json:"data"`
				}
				require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &payload))
				require.Equal(t, tc.success, payload.Success, recorder.Body.String())
				if tc.success {
					require.NotNil(t, payload.Data)
					assert.Equal(t, tc.quota, payload.Data.TotalQuota)
					assert.Equal(t, model.ChannelUsageScopeChannel, payload.Data.Scope)
				} else {
					assert.Nil(t, payload.Data)
				}
			})
		}
	})

	t.Run("tag usage success and validation", func(t *testing.T) {
		for _, tc := range []struct {
			name         string
			query        string
			success      bool
			quota        int64
			channelCount int
		}{
			{"valid tag", "tag=team-a&start_timestamp=3600&end_timestamp=10800", true, 500, 2},
			{"unknown tag empty", "tag=unknown&start_timestamp=3600&end_timestamp=10800", true, 0, 0},
			{"missing tag", "start_timestamp=3600&end_timestamp=10800", false, 0, 0},
			{"invalid range", "tag=team-a&start_timestamp=10800&end_timestamp=3600", false, 0, 0},
		} {
			t.Run(tc.name, func(t *testing.T) {
				recorder := httptest.NewRecorder()
				ctx, _ := gin.CreateTestContext(recorder)
				ctx.Request = httptest.NewRequest(http.MethodGet, "/?"+tc.query, nil)

				GetTagChannelUsage(ctx)

				var payload struct {
					Success bool                      `json:"success"`
					Message string                    `json:"message"`
					Data    *model.ChannelUsageReport `json:"data"`
				}
				require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &payload))
				require.Equal(t, tc.success, payload.Success, recorder.Body.String())
				if tc.success {
					require.NotNil(t, payload.Data)
					assert.Equal(t, tc.quota, payload.Data.TotalQuota)
					assert.Equal(t, tc.channelCount, payload.Data.ChannelCount)
					assert.Equal(t, model.ChannelUsageScopeTag, payload.Data.Scope)
				} else {
					assert.Nil(t, payload.Data)
				}
			})
		}
	})
}
