package service

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/require"
)

func TestPelicanHTMLPreservesCompleteDocument(t *testing.T) {
	raw := `<!doctype html><html><head><style>@keyframes spin { to { transform:rotate(1turn) } }</style></head>
<body><svg><path d="M0 0L1 1"><animate attributeName="d" values="M0 0L1 1;M0 0L5 5" dur="2s"/></path></svg>
<canvas></canvas><script>requestAnimationFrame(() => document.querySelector("canvas").getContext("2d"))</script></body></html>`
	content, err := common.Marshal(raw)
	require.NoError(t, err)
	for _, response := range []string{
		`{"choices":[{"message":{"reasoning_content":"not public","content":` + string(content) + `}}]}`,
		`{"output":[{"type":"message","content":[{"type":"output_text","text":` + string(content) + `}]}]}`,
		"data: " + `{"type":"response.output_text.delta","delta":` + string(content) + `}` + "\n\ndata: [DONE]\n",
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
