package helper

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/pkg/billingexpr"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/billing_setting"
	"github.com/QuantumNous/new-api/setting/config"
	"github.com/QuantumNous/new-api/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestModelPriceHelperResolutionPerCallFormula(t *testing.T) {
	gin.SetMode(gin.TestMode)

	origQuota := common.QuotaPerUnit
	common.QuotaPerUnit = 500000
	t.Cleanup(func() { common.QuotaPerUnit = origQuota })

	saved := map[string]string{}
	require.NoError(t, config.GlobalConfig.SaveToDB(func(key, value string) error {
		saved[key] = value
		return nil
	}))
	t.Cleanup(func() {
		require.NoError(t, config.GlobalConfig.LoadFromDB(saved))
	})

	modelName := "test-res-image-model"
	expr := `res == "480p" ? tier("480p", flat(0.02)) : res == "720p" ? tier("720p", flat(0.04)) : res == "1080p" ? tier("1080p", flat(0.08)) : tier("default", flat(0.04))`
	require.NoError(t, billing_setting.SmokeTestExpr(expr))

	require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
		"billing_setting.billing_mode":    `{"test-res-image-model":"tiered_expr"}`,
		"billing_setting.billing_expr":    mustJSON(t, map[string]string{modelName: expr}),
		"group_ratio_setting.group_ratio": `{"default":1}`,
	}))

	cases := []struct {
		name     string
		body     string
		wantTier string
		wantUSD  float64
	}{
		{
			name:     "480P explicit resolution string",
			body:     `{"model":"test-res-image-model","prompt":"sunset","resolution":"480P"}`,
			wantTier: "480p",
			wantUSD:  0.02,
		},
		{
			name:     "1280x720 size normalizes to 720p",
			body:     `{"model":"test-res-image-model","prompt":"sunset","size":"1280x720"}`,
			wantTier: "720p",
			wantUSD:  0.04,
		},
		{
			name:     "1920x1080 size normalizes to 1080p",
			body:     `{"model":"test-res-image-model","prompt":"sunset","size":"1920x1080"}`,
			wantTier: "1080p",
			wantUSD:  0.08,
		},
		{
			name:     "missing resolution falls back to default tier",
			body:     `{"model":"test-res-image-model","prompt":"sunset"}`,
			wantTier: "default",
			wantUSD:  0.04,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			w := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(w)
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", bytes.NewBufferString(tc.body))
			c.Request.Header.Set("Content-Type", "application/json")
			c.Set("group", "default")

			info := &relaycommon.RelayInfo{
				OriginModelName: modelName,
				UserGroup:       "default",
				UsingGroup:      "default",
			}
			priceData, err := ModelPriceHelper(c, info, 1, &types.TokenCountMeta{})
			require.NoError(t, err)
			expectedQuota := int(tc.wantUSD * common.QuotaPerUnit)
			assert.Equal(t, expectedQuota, priceData.QuotaToPreConsume)
			require.NotNil(t, info.TieredBillingSnapshot)
			assert.Equal(t, tc.wantTier, info.TieredBillingSnapshot.EstimatedTier)

			// Settlement reuses frozen RequestRes so final charge matches pre-consume.
			ok, settledQuota, res := service.TryTieredSettle(info, billingexpr.TokenParams{P: 1, C: 0, Len: 1})
			require.True(t, ok)
			require.NotNil(t, res)
			assert.Equal(t, expectedQuota, settledQuota)
			assert.Equal(t, tc.wantTier, res.MatchedTier)
		})
	}
}
