package controller

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestParseDuckDuckGoHTMLResults(t *testing.T) {
	sample := `
	<div class="result">
		<a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fopenai.com%2Fnews%2F&amp;rut=1">OpenAI <b>News</b> &amp; Updates</a>
		<a class="result__snippet">Latest announcements &amp; releases from OpenAI.</a>
	</div>
	<div class="result">
		<a class="result__a" href="https://docs.anthropic.com/en/docs">Anthropic Docs</a>
		<div class="result__snippet">Build with Claude models and tool use.</div>
	</div>
	`
	items := parseDuckDuckGoHTMLResults(sample, 5)
	require.Len(t, items, 2)
	assert.Equal(t, "OpenAI News & Updates", items[0].Title)
	assert.Equal(t, "https://openai.com/news/", items[0].URL)
	assert.Equal(t, "openai.com", items[0].Domain)
	assert.Contains(t, items[0].Snippet, "Latest announcements & releases")
	assert.Equal(t, "Anthropic Docs", items[1].Title)
	assert.Equal(t, "docs.anthropic.com", items[1].Domain)
}
