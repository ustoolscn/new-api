package helper

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/setting/billing_setting"
	"github.com/QuantumNous/new-api/setting/config"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestModelPriceHelperPerCallUnifiedFormula(t *testing.T) {
	gin.SetMode(gin.TestMode)

	saved := map[string]string{}
	require.NoError(t, config.GlobalConfig.SaveToDB(func(key, value string) error {
		saved[key] = value
		return nil
	}))
	t.Cleanup(func() {
		require.NoError(t, config.GlobalConfig.LoadFromDB(saved))
	})

	videoExpr := `res == "1080p" ? tier("1080p", usd(sec * 0.15)) : tier("720p", usd(sec * 0.08))`
	flatExpr := `tier("per_call", flat(0.05))`
	require.NoError(t, billing_setting.SmokeTestExpr(videoExpr))
	require.NoError(t, billing_setting.SmokeTestExpr(flatExpr))

	require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
		"billing_setting.billing_mode": `{"veo-formula":"tiered_expr","img-flat":"tiered_expr"}`,
		"billing_setting.billing_expr": mustJSON(t, map[string]string{
			"veo-formula": videoExpr,
			"img-flat":    flatExpr,
		}),
		"group_ratio_setting.group_ratio": `{"default":1}`,
	}))

	t.Run("video per-second formula via ModelPriceHelperPerCall", func(t *testing.T) {
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		body := []byte(`{"model":"veo-formula","prompt":"ocean","size":"1920x1080","seconds":5}`)
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/video/generations", bytes.NewReader(body))
		c.Request.Header.Set("Content-Type", "application/json")
		c.Set("group", "default")
		c.Set("task_request", relaycommon.TaskSubmitReq{Seconds: "5", Size: "1920x1080"})

		info := &relaycommon.RelayInfo{
			OriginModelName: "veo-formula",
			UserGroup:       "default",
			UsingGroup:      "default",
		}
		priceData, err := ModelPriceHelperPerCall(c, info)
		require.NoError(t, err)
		// 5s * $0.15 = $0.75
		require.InDelta(t, 0.75, priceData.ModelPrice, 1e-6)
		require.Equal(t, int(0.75*common.QuotaPerUnit), priceData.Quota)
		require.NotNil(t, info.TieredBillingSnapshot)
		require.Equal(t, "1080p", info.TieredBillingSnapshot.EstimatedTier)
	})

	t.Run("flat per-call formula via ModelPriceHelperPerCall", func(t *testing.T) {
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", bytes.NewReader([]byte(`{"model":"img-flat","prompt":"cat"}`)))
		c.Request.Header.Set("Content-Type", "application/json")
		c.Set("group", "default")

		info := &relaycommon.RelayInfo{
			OriginModelName: "img-flat",
			UserGroup:       "default",
			UsingGroup:      "default",
		}
		priceData, err := ModelPriceHelperPerCall(c, info)
		require.NoError(t, err)
		require.InDelta(t, 0.05, priceData.ModelPrice, 1e-6)
		require.Equal(t, int(0.05*common.QuotaPerUnit), priceData.Quota)
	})
}

func mustJSON(t *testing.T, v any) string {
	t.Helper()
	b, err := common.Marshal(v)
	require.NoError(t, err)
	return string(b)
}
