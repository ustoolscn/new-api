package service

import (
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestPelicanHTMLPreservesCompleteDocument(t *testing.T) {
	raw := `<!doctype html><html><head><style>@keyframes spin { to { transform:rotate(1turn) } }</style></head>
<body><svg><path d="M0 0L1 1"><animate attributeName="d" values="M0 0L1 1;M0 0L5 5" dur="2s"/></path></svg>
<canvas></canvas><script>requestAnimationFrame(() => document.querySelector("canvas").getContext("2d"))</script></body></html>`
	content, err := common.Marshal(raw)
	require.NoError(t, err)
	completed := "data: " + `{"type":"response.completed","response":{"status":"completed","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":` + string(content) + `}]}]}}` + "\n\n"
	for _, response := range []string{
		`{"choices":[{"message":{"reasoning_content":"not public","content":` + string(content) + `}}]}`,
		`{"output":[{"type":"message","content":[{"type":"output_text","text":` + string(content) + `}]}]}`,
		"data: " + `{"type":"response.output_text.delta","delta":` + string(content) + `}` + "\n\ndata: [DONE]\n",
		completed,
		"data: " + `{"type":"response.output_text.delta","delta":"<!doctype html><html>"}` + "\n\n" + completed,
	} {
		doc, err := PelicanHTML([]byte(response))
		require.NoError(t, err)
		require.Equal(t, raw, doc)
	}
}

func TestPelicanHTMLMarkdownAndMissingOutput(t *testing.T) {
	content, err := common.Marshal("```html\n<canvas></canvas>\n```")
	require.NoError(t, err)
	doc, err := PelicanHTML([]byte(`{"choices":[{"message":{"content":` + string(content) + `}}]}`))
	require.NoError(t, err)
	require.Equal(t, "<canvas></canvas>\n", doc)
	for _, raw := range []string{`{}`, `{"choices":[{"message":{"content":"No drawing"}}]}`, `{"output":[{"type":"reasoning","text":"<svg/>"}]}`} {
		_, err = PelicanHTML([]byte(raw))
		require.Error(t, err)
	}
}

func TestPelicanHTMLRejectsUnfinishedResults(t *testing.T) {
	for name, response := range map[string]string{
		"path attribute":     `{"choices":[{"message":{"content":"<!doctype html><html><body><svg><path d=\"M416 242Q431 253"}}]}`,
		"unclosed SVG":       `{"choices":[{"message":{"content":"<svg><g><circle/></g>"}}]}`,
		"missing script end": "data: " + `{"choices":[{"delta":{"content":"<svg></svg><script>function animate(ms){const t="},"finish_reason":"stop"}]}` + "\n\ndata: [DONE]\n",
		"chat limit":         `{"choices":[{"message":{"content":"<svg/>"},"finish_reason":"length"}]}`,
		"stream limit": "data: " + `{"choices":[{"delta":{"content":"<svg/>"}}]}` + "\n\n" +
			"data: " + `{"choices":[{"delta":{},"finish_reason":"length"}]}` + "\n\ndata: [DONE]\n",
		"responses limit": `{"status":"incomplete","output":[{"type":"message","content":[{"type":"output_text","text":"<svg/>"}]}]}`,
		"responses stream limit": "data: " + `{"type":"response.output_text.delta","delta":"<svg/>"}` + "\n\n" +
			"data: " + `{"type":"response.incomplete","response":{"incomplete_details":{"reason":"max_output_tokens"}}}` + "\n\n",
		"cancelled": "data: " + `{"type":"response.output_text.delta","delta":"<svg/>"}` + "\n\n" +
			"data: " + `{"type":"response.done","response":{"status":"cancelled"}}` + "\n\n",
	} {
		t.Run(name, func(t *testing.T) {
			doc, err := PelicanHTML([]byte(response))
			require.Error(t, err)
			assert.Empty(t, doc)
		})
	}
}

func TestKeywordProbeCanGradeVisiblePartialText(t *testing.T) {
	response := "data: " + `{"choices":[{"delta":{"reasoning_content":"private","content":"answer"}}]}` + "\n\n" +
		"data: " + `{"choices":[{"delta":{},"finish_reason":"length"}]}` + "\n\ndata: [DONE]\n"
	assert.Equal(t, "answer", VisibleTestText([]byte(response)))
}

func TestPelicanHTMLPreservesLongStreamAndScriptSource(t *testing.T) {
	parts := []string{
		" <!DOCTYPE html>\r\n<html><head><style>svg{display:block}</style></head><body>",
		`<!-- <svg> --><svg viewBox="0 0 960 540"><svg/>` + strings.Repeat(`<path d="M0 0L1 1"/>`, 1100),
		`<script><![CDATA[for(let i=0;i<count;i++) draw(i)]]></script></svg><scr`,
		`ipt>const tag="<svg>"; requestAnimationFrame(tick)</script></body></html>` + "\n",
	}
	var response strings.Builder
	for _, part := range parts {
		encoded, err := common.Marshal(part)
		require.NoError(t, err)
		response.WriteString("data: " + `{"choices":[{"delta":{"content":` + string(encoded) + `}}]}` + "\n\n")
	}
	response.WriteString("data: " + `{"choices":[{"delta":{},"finish_reason":"stop"}]}` + "\n\ndata: [DONE]\n")
	got, err := PelicanHTML([]byte(response.String()))
	require.NoError(t, err)
	assert.Equal(t, strings.Join(parts, ""), got)
}
