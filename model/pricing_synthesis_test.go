package model

import (
	"testing"

	"github.com/QuantumNous/new-api/setting/billing_setting"
	"github.com/stretchr/testify/assert"
)

func TestSynthesizeUnifiedBillingExpr(t *testing.T) {
	t.Run("preserves explicit billing_expr", func(t *testing.T) {
		p := Pricing{
			ModelName:   "gpt-image-1",
			BillingMode: billing_setting.BillingModeTieredExpr,
			BillingExpr: `res == "480p" ? tier("480p", flat(0.02)) : tier("default", flat(0.04))`,
		}
		assert.Equal(t, p.BillingExpr, SynthesizeUnifiedBillingExpr(p))
	})

	t.Run("synthesizes token-based ratio formula with cache", func(t *testing.T) {
		cache := 0.1
		p := Pricing{
			ModelName:       "gpt-5",
			QuotaType:       0,
			ModelRatio:      0.625,
			CompletionRatio: 8,
			CacheRatio:      &cache,
		}
		assert.Equal(t, "p * 1.25 + c * 10 + cr * 0.125", SynthesizeUnifiedBillingExpr(p))
	})

	t.Run("synthesizes per-call flat formula", func(t *testing.T) {
		p := Pricing{
			ModelName:  "dall-e-3",
			QuotaType:  1,
			ModelPrice: 0.04,
		}
		assert.Equal(t, "flat(0.04)", SynthesizeUnifiedBillingExpr(p))
	})

	t.Run("synthesizes video_seconds formula", func(t *testing.T) {
		p := Pricing{
			ModelName:   "sora-2",
			BillingMode: billing_setting.BillingModeVideoSeconds,
			VideoPrice: &billing_setting.VideoPriceConfig{
				Prices: map[string]float64{"720p": 0.1, "1080p": 0.2},
			},
		}
		assert.Equal(
			t,
			`res == "1080p" ? tier("1080p", usd(sec * 0.2)) : res == "720p" ? tier("720p", usd(sec * 0.1)) : tier("default", usd(sec * 0.2))`,
			SynthesizeUnifiedBillingExpr(p),
		)
	})
}
