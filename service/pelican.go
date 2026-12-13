package service

import (
	"bytes"
	"errors"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/tidwall/gjson"
)

const PelicanPrompt = "Animate a pelican riding a bicycle. Return a single self-contained inline SVG in HTML."

// Keep the administrator's test question intact. Explain the rendering environment separately.
const IllustrationInstructions = "Return only one self-contained HTML document, without Markdown or commentary. Show only the artwork, filling a 16:9 viewport (960 by 540 CSS pixels) without cropping or scrolling. Keep the main subject visible from the first frame. Start animations automatically and loop seamlessly without user interaction. Do not include buttons, playback controls, menus, instructions, titles, captions, watermarks or other UI overlays. Inline SVG, CSS, JavaScript and canvas are supported. Embed all assets directly. Network resources are unavailable."

// Read only visible assistant output, never reasoning, tool arguments or upstream errors.
func PelicanHTML(response []byte) (string, error) {
	var text strings.Builder
	if gjson.ValidBytes(response) {
		root := gjson.ParseBytes(response)
		text.WriteString(root.Get("choices.0.message.content").Str)
		if text.Len() == 0 {
			root.Get("output").ForEach(func(_, item gjson.Result) bool {
				if item.Get("type").Str == "message" {
					item.Get("content").ForEach(func(_, part gjson.Result) bool {
						if part.Get("type").Str == "output_text" {
							text.WriteString(part.Get("text").Str)
						}
						return true
					})
				}
				return true
			})
		}
	} else {
		for line := range bytes.Lines(response) {
			data, ok := bytes.CutPrefix(line, []byte("data:"))
			if !ok {
				continue
			}
			event := gjson.ParseBytes(bytes.TrimSpace(data))
			if event.Get("type").Str == "response.output_text.delta" {
				text.WriteString(event.Get("delta").Str)
			}
		}
	}
	if text.Len() == 0 || text.Len() > 256<<10 {
		return "", errors.New("missing or oversized pelican output")
	}
	// Strip only an enclosing Markdown fence. Do not parse or rewrite the
	// document: the browser renders it in a separate sandboxed frame.
	result := text.String()
	trimmed := strings.TrimSpace(result)
	if strings.HasPrefix(trimmed, "```") && strings.HasSuffix(trimmed, "```") {
		if _, body, ok := strings.Cut(trimmed, "\n"); ok {
			result = strings.TrimSuffix(body, "```")
		}
	}
	if !strings.Contains(result, "<") || !strings.Contains(result, ">") {
		return "", errors.New("missing HTML illustration")
	}
	if common.UsingMainDatabase(common.DatabaseTypeMySQL) {
		// Leave room for metadata in the MySQL TEXT column.
		encoded, err := common.Marshal(result)
		if err != nil || len(encoded) > 60000 {
			return "", errors.New("pelican illustration exceeds storage limit")
		}
	}
	return result, nil
}
