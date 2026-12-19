package controller

import (
	"testing"
)

func TestEvaluateUserEndpointsGatingAndMasking(t *testing.T) {
	raw := []map[string]interface{}{
		{
			"id":               float64(1),
			"route":            "Global Standard",
			"description":      "Open to all users",
			"color":            "blue",
			"url":              "https://api.example.com",
			"unlock_type":      "none",
			"unlock_threshold": float64(0),
		},
		{
			"id":               float64(2),
			"route":            "CN2 GIA Dedicated",
			"description":      "Low latency China route",
			"color":            "amber",
			"url":              "https://cn2.secret.example.com",
			"unlock_type":      "recharge",
			"unlock_threshold": float64(50),
		},
		{
			"id":               float64(3),
			"route":            "Enterprise High-QPS",
			"description":      "Unlocked by cumulative spend",
			"color":            "purple",
			"url":              "https://ent.secret.example.com",
			"unlock_type":      "consume",
			"unlock_threshold": float64(100),
		},
	}

	// User has recharged $20 and consumed $120:
	// - #1 unlocked (none)
	// - #2 locked (20 < 50) -> URL MUST be empty string
	// - #3 unlocked (120 >= 100) -> URL visible
	got := evaluateUserEndpoints(raw, true, "https://fallback.example.com", 20, 120)
	if len(got) != 3 {
		t.Fatalf("expected 3 endpoints, got %d", len(got))
	}
	if !got[0].Unlocked || got[0].Url != "https://api.example.com" {
		t.Fatalf("endpoint #1 should be unlocked with real URL, got %+v", got[0])
	}
	if got[1].Unlocked || got[1].Url != "" || got[1].CurrentValue != 20 || got[1].UnlockThreshold != 50 {
		t.Fatalf("endpoint #2 should be locked with masked URL, got %+v", got[1])
	}
	if !got[2].Unlocked || got[2].Url != "https://ent.secret.example.com" || got[2].CurrentValue != 120 {
		t.Fatalf("endpoint #3 should be unlocked by consume spend, got %+v", got[2])
	}
}
