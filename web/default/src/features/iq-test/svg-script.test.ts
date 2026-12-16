import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { escapeSvgScriptText } from './svg-script'

describe('IQ test SVG previews', () => {
  test('keeps loop comparisons and the rest of the animation in the SVG script', () => {
    const html =
      '<svg><g id="wheel"/><script>for(let i=0;i<count;i++) spoke(i); animate()</script></svg>'
    const preview = escapeSvgScriptText(html)
    assert.equal(preview, html.replace('i<count', 'i&lt;count'))
    assert.equal(escapeSvgScriptText(preview), preview)
  })

  test('preserves CDATA, encoded comparisons and HTML scripts', () => {
    const html =
      '<!-- <svg> --><script>if (i<n) draw("<svg>")</script>' +
      '<svg><script><![CDATA[if (i<n) draw()]]></script>' +
      '<script>if (i&lt;n) draw()</script>' +
      '<foreignObject><script>if (i<n) draw()</script></foreignObject></svg>' +
      '<script>if (i<n) draw()</script>'
    assert.equal(escapeSvgScriptText(html), html)
  })

  test('keeps SVG scope across nested artwork and multiple scripts', () => {
    const html =
      '<svg><svg></svg><script>if (a<b) start()</script>' +
      '<script type="text/javascript">if (x<limit) tick()</script></svg>' +
      '<script>if (x<limit) tick()</script>'
    assert.equal(
      escapeSvgScriptText(html),
      html.replace('a<b', 'a&lt;b').replace('x<limit', 'x&lt;limit')
    )
  })
})
