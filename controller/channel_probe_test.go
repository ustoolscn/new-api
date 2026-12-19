package controller

import "testing"

func TestEvaluateIQKeywords(t *testing.T) {
	passed, verdict, matchedKw, matched, missing, all := EvaluateIQKeywords(
		"经过逐步计算，17 × 24 = 408，因此最终答案为 408。",
		"408, 四百零八",
	)
	if !passed || verdict != "pass" || matchedKw != "408" {
		t.Fatalf("expected pass with 408, got passed=%v verdict=%q kw=%q", passed, verdict, matchedKw)
	}
	if len(matched) != 1 || len(missing) != 1 || len(all) != 2 {
		t.Fatalf("unexpected breakdown matched=%v missing=%v all=%v", matched, missing, all)
	}

	passed, verdict, _, _, missing, _ = EvaluateIQKeywords("答案是 409", "408，ANSWER:408")
	if passed || verdict != "fail" || len(missing) != 2 {
		t.Fatalf("expected fail with 2 missing keywords, got passed=%v verdict=%q missing=%v", passed, verdict, missing)
	}

	passed, verdict, _, _, _, _ = EvaluateIQKeywords("   ", "408")
	if passed || verdict != "empty" {
		t.Fatalf("expected empty verdict for blank reply, got passed=%v verdict=%q", passed, verdict)
	}
}
