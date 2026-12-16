// In HTML, an SVG script is parsed as foreign content. A comparison like
// i<count starts a tag and can swallow the rest of the animation. Escape
// raw '<' as text only there. HTML scripts and CDATA already use raw text.
// Work on strings so the host document never parses untrusted artwork.
export function escapeSvgScriptText(html: string): string {
  const contexts: string[] = []
  // Consume each script as a unit so strings containing "<svg>" cannot
  // change the context. Stop at EOF for an unterminated block.
  const tokens =
    /<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[[\s\S]*?(?:\]\]>|$)|(<(script|style|textarea|title)\b[^>]*>)([\s\S]*?)(<\/\2\s*>|$)|<(\/?)(svg|foreignObject)\b[^>]*>/gi

  return html.replaceAll(
    tokens,
    (token, open, name, text: string, end, closing, context) => {
      if (context) {
        if (closing) contexts.pop()
        else if (!token.endsWith('/>')) contexts.push(context.toLowerCase())
        return token
      }
      if (name?.toLowerCase() !== 'script' || contexts.at(-1) !== 'svg') {
        return token
      }
      const escaped = text.replaceAll(
        /<!\[CDATA\[[\s\S]*?(?:\]\]>|$)|<(?=[a-zA-Z/!?])/g,
        (part) => (part === '<' ? '&lt;' : part)
      )
      return open + escaped + end
    }
  )
}
