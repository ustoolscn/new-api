package service

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/require"
)

func TestPelicanHTMLRetainsWheelMotionWithoutActiveContent(t *testing.T) {
	doc, err := PelicanHTML([]byte(`{"choices":[{"message":{"content":"<svg><g><circle r='10'/><animateTransform attributeName='transform' type='rotate' dur='1.5s' from='0 5 5' to='360 5 5' repeatCount='indefinite' onbegin='private()' href='https://private'/><animate attributeName='href' to='private'/></g></svg>"}}]}`))
	require.NoError(t, err)
	require.Contains(t, doc, `<animateTransform attributeName="transform" type="rotate"`)
	require.Contains(t, doc, `repeatCount="indefinite"`)
	require.NotContains(t, doc, "private")
	require.NotContains(t, doc, "href")
}

func TestPelicanHTMLPublishesOnlyDrawing(t *testing.T) {
	raw := `<script>secret()</script><svg viewBox="0 0 500 400" onload="secret()"><g><path d="M0 0L1 1" fill="url(#sun)"/><circle r="8" fill="url(https://private)"/></g><foreignObject><a href="private">secret</a></foreignObject><image href="private"/><script>secret()</script></svg>`
	content, err := common.Marshal(raw)
	require.NoError(t, err)
	for _, response := range []string{
		`{"choices":[{"message":{"content":` + string(content) + `}}]}`,
		`{"output":[{"type":"message","content":[{"type":"output_text","text":` + string(content) + `}]}]}`,
		"data: " + `{"type":"response.output_text.delta","delta":` + string(content) + `}` + "\n\ndata: [DONE]\n",
	} {
		doc, err := PelicanHTML([]byte(response))
		require.NoError(t, err)
		require.Contains(t, doc, "<path")
		require.Contains(t, doc, "url(#sun)")
		require.Contains(t, doc, "viewBox")
		require.NotContains(t, doc, "secret")
		require.NotContains(t, doc, "private")
		require.NotContains(t, doc, "onload")
	}
	_, err = PelicanHTML([]byte(`{"choices":[{"message":{"content":"<script>only()</script>"}}]}`))
	require.Error(t, err)
}

func TestPelicanCSSAndDeclarativeAnimation(t *testing.T) {
	raw := `<html><head><style>
 body {margin:0}
 .wheel { transform-box:fill-box; transform-origin:center; animation:spin 1.5s linear infinite; background:url(https://private); }
 @keyframes spin { from { transform:rotate(0deg) } to {transform:rotate(360deg)} }
 </style></head><body><svg viewBox="0 0 200 100">
 <defs><g id="unit"><rect width="30" height="10"/></g></defs>
 <use class="wheel" href="#unit" style="fill:orange;stroke:url(https://private)" />
 <use href="https://private"/>
 <circle r="4"><animate attributeName="opacity" dur="500ms" values="1;0;1" repeatCount="indefinite"/>
 <animateMotion dur="2s" repeatCount="indefinite" path="M0 0 L 90 0 Z"/>
 <animateTransform attributeName="transform" type="scale" values="1;1.2;1" dur=".8s" repeatCount="indefinite" additive="sum"/>
 <animate attributeName="href" to="https://private" dur="1s"/>
 </circle></svg></body></html>`
	data, err := common.Marshal(map[string]any{"choices": []any{map[string]any{"message": map[string]string{"content": raw}}}})
	require.NoError(t, err)
	doc, err := PelicanHTML(data)
	require.NoError(t, err)
	for _, part := range []string{`class="wheel"`, `href="#unit"`, `animation:spin 1.5s linear infinite`, `@keyframes spin`, `rotate(360deg)`, `style="fill:orange;"`, `<animate attributeName="opacity"`, `<animateMotion`, `type="scale"`, `additive="sum"`} {
		require.Contains(t, doc, part)
	}
	require.NotContains(t, doc, "private")
	require.NotContains(t, doc, "attributeName=\"href\"")
	require.NotContains(t, doc, "body {")
}
