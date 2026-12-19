package billingexpr

import (
	"math"
	"testing"
)

func TestUnifiedFormulaPerCallPerSecondAndHybrid(t *testing.T) {
	t.Run("flat per-call formula", func(t *testing.T) {
		raw, trace, err := RunExpr(`tier("per_call", flat(0.05))`, TokenParams{})
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if trace.MatchedTier != "per_call" {
			t.Fatalf("expected tier per_call, got %q", trace.MatchedTier)
		}
		usd := raw / 1_000_000
		if math.Abs(usd-0.05) > 1e-9 {
			t.Fatalf("expected $0.05, got $%.8f", usd)
		}
	})

	t.Run("video per-second with resolution and fps", func(t *testing.T) {
		expr := `res == "1080p" ? tier("1080p", usd(sec * 0.15 * (fps / 24) + in_sec * 0.05)) : tier("720p", usd(sec * 0.08 + in_sec * 0.03))`
		raw, trace, err := RunExpr(expr, TokenParams{
			Res:   "1080p",
			Sec:   6,
			InSec: 4,
			FPS:   48,
		})
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if trace.MatchedTier != "1080p" {
			t.Fatalf("expected tier 1080p, got %q", trace.MatchedTier)
		}
		// 6 * 0.15 * (48/24) + 4 * 0.05 = 1.80 + 0.20 = 2.00 USD
		usd := raw / 1_000_000
		if math.Abs(usd-2.00) > 1e-9 {
			t.Fatalf("expected $2.00, got $%.8f", usd)
		}
	})

	t.Run("hybrid flat base fee plus token rate", func(t *testing.T) {
		raw, _, err := RunExpr(`tier("hybrid", flat(0.01) + p * 2 + c * 8)`, TokenParams{
			P: 10_000,
			C: 5_000,
		})
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		// $0.01 + 0.01M*$2 + 0.005M*$8 = $0.01 + $0.02 + $0.04 = $0.07
		usd := raw / 1_000_000
		if math.Abs(usd-0.07) > 1e-9 {
			t.Fatalf("expected $0.07, got $%.8f", usd)
		}
	})
}
