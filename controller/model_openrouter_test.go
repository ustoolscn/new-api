package controller

import (
	"testing"
)

func TestParseOpenRouterCatalog(t *testing.T) {
	sample := []byte(`{
		"data": [
			{
				"id": "anthropic/claude-sonnet-4.6",
				"canonical_slug": "anthropic/claude-sonnet-4-6-20260201",
				"name": "Anthropic: Claude Sonnet 4.6",
				"description": "Balanced flagship reasoning and coding model.",
				"context_length": 200000,
				"supported_parameters": ["tools", "reasoning"],
				"architecture": {
					"input_modalities": ["text", "image"],
					"output_modalities": ["text"]
				},
				"top_provider": {
					"context_length": 200000,
					"max_completion_tokens": 64000
				},
				"pricing": {
					"prompt": "0.000003",
					"completion": "0.000015",
					"input_cache_read": "0.0000003",
					"input_cache_write": "0.00000375"
				}
			},
			{
				"id": "x-ai/grok-4",
				"name": "SpaceXAI: Grok 4 (Fast)",
				"description": "Fast reasoning model.",
				"context_length": 1000000,
				"architecture": {
					"input_modalities": ["text"],
					"output_modalities": ["text"]
				},
				"pricing": {
					"prompt": "0.000002",
					"completion": "0.00001"
				}
			}
		]
	}`)

	items, err := parseOpenRouterCatalog(sample)
	if err != nil {
		t.Fatalf("parseOpenRouterCatalog failed: %v", err)
	}
	if len(items) != 2 {
		t.Fatalf("expected 2 items, got %d", len(items))
	}

	claude := items[0]
	if claude.ID != "anthropic/claude-sonnet-4.6" {
		t.Fatalf("unexpected id: %s", claude.ID)
	}
	if claude.Name != "Claude Sonnet 4.6" {
		t.Fatalf("expected vendor prefix stripped, got %q", claude.Name)
	}
	if claude.Provider != "Anthropic" || claude.Icon != "Anthropic" {
		t.Fatalf("unexpected provider/icon: %s/%s", claude.Provider, claude.Icon)
	}
	if claude.PromptPerMillion == nil || *claude.PromptPerMillion != 3 {
		t.Fatalf("expected prompt_per_million=3, got %v", claude.PromptPerMillion)
	}
	if claude.CompletionPerMillion == nil || *claude.CompletionPerMillion != 15 {
		t.Fatalf("expected completion_per_million=15, got %v", claude.CompletionPerMillion)
	}

	grok := items[1]
	if grok.Name != "Grok 4 (Fast)" {
		t.Fatalf("expected SpaceXAI prefix stripped while preserving qualifier, got %q", grok.Name)
	}
	if grok.Provider != "xAI" || grok.Icon != "XAI" {
		t.Fatalf("unexpected provider/icon for grok: %s/%s", grok.Provider, grok.Icon)
	}

	wantTags := []string{"200K", "视觉", "推理", "工具调用"}
	if len(claude.Tags) != len(wantTags) {
		t.Fatalf("expected chinese tags %v, got %v", wantTags, claude.Tags)
	}
	for i, w := range wantTags {
		if claude.Tags[i] != w {
			t.Fatalf("tag[%d] = %q, want %q", i, claude.Tags[i], w)
		}
	}
	if mapped, ok := translateTagToChinese("Vision"); !ok || mapped != "视觉" {
		t.Fatalf("translateTagToChinese(Vision) = (%q, %v), want (视觉, true)", mapped, ok)
	}
	if mapped, ok := translateTagToChinese("128K"); !ok || mapped != "128K" {
		t.Fatalf("translateTagToChinese(128K) = (%q, %v), want (128K, true)", mapped, ok)
	}
}
