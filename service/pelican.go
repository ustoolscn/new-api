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
const IllustrationInstructions = "Return only one self-contained HTML document, without Markdown or commentary. " +
	"Compose the artwork itself in landscape 16:9 to match the gallery. Use a 960 by 540 CSS pixel stage, with viewBox=\"0 0 960 540\" for the main SVG or a 16:9 drawing buffer for the main canvas. " +
	"Fill the stage edge to edge without borders, stretching or scrolling. Keep the main subject visible from the first frame and important details away from the edges throughout the animation. " +
	"Start animations automatically and loop seamlessly without user interaction. Do not include buttons, playback controls, menus, instructions, titles, captions, watermarks or other UI overlays. " +
	"Inline SVG, CSS, JavaScript and canvas are supported. Embed all assets directly. Network resources are unavailable."

// Read only visible assistant output, never reasoning, tool arguments or upstream errors.
func VisibleTestText(response []byte) string {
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
			} else {
				text.WriteString(event.Get("choices.0.delta.content").Str)
			}
		}
	}
	return text.String()
}

func PelicanHTML(response []byte) (string, error) {
	result := VisibleTestText(response)
	if len(result) == 0 || len(result) > 256<<10 {
		return "", errors.New("missing or oversized pelican output")
	}
	// Strip only an enclosing Markdown fence. Do not parse or rewrite the
	// document: the browser renders it in a separate sandboxed frame.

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
