package service

import (
	"bytes"
	"errors"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/tidwall/gjson"
)

const PelicanPrompt = "Animate a pelican riding a bicycle. Return a single self-contained inline SVG in HTML."

// Keep the administrator's test question intact. Explain the rendering environment separately.
const IllustrationInstructions = "Return only one self-contained HTML document, without Markdown or commentary. " +
	"Compose the artwork itself in landscape 16:9 to match the gallery. Use a 960 by 540 CSS pixel stage, with viewBox=\"0 0 960 540\" for the main SVG or a 16:9 drawing buffer for the main canvas. " +
	"Fill the stage edge to edge without borders, stretching or scrolling. Keep the main subject visible from the first frame and important details away from the edges throughout the animation. " +
	"Start animations automatically and loop seamlessly without user interaction. Do not include buttons, playback controls, menus, instructions, titles, captions, watermarks or other UI overlays. " +
	"Inline SVG, CSS, JavaScript and canvas are supported. Embed all assets directly. Network resources are unavailable."

// Keyword probes can grade partial text. The gallery also needs the outcome.
func VisibleTestText(response []byte) string {
	text, _ := readTestOutput(response)
	return text
}

// Read only visible assistant output, never reasoning, tool arguments or upstream errors.
func readTestOutput(response []byte) (string, error) {
	if gjson.ValidBytes(response) {
		root := gjson.ParseBytes(response)
		return visibleMessageText(root), testOutputError(root)
	}

	var text strings.Builder
	var outputErr error
	for line := range bytes.Lines(response) {
		data, ok := bytes.CutPrefix(line, []byte("data:"))
		if !ok {
			continue
		}
		event := gjson.ParseBytes(bytes.TrimSpace(data))
		if outputErr == nil {
			outputErr = testOutputError(event)
		}
		switch event.Get("type").Str {
		case "response.output_text.delta":
			text.WriteString(event.Get("delta").Str)
		case "response.completed", "response.done":
			// Some providers send the complete message only in the terminal
			// event. Never append a second copy of the streamed document.
			if final := visibleMessageText(event.Get("response")); final != "" {
				return final, outputErr
			}
		default:
			text.WriteString(event.Get("choices.0.delta.content").Str)
		}
	}
	return text.String(), outputErr
}

func visibleMessageText(root gjson.Result) string {
	if content := root.Get("choices.0.message.content").Str; content != "" {
		return content
	}
	var text strings.Builder
	root.Get("output").ForEach(func(_, item gjson.Result) bool {
		role := item.Get("role").Str
		if item.Get("type").Str != "message" || (role != "" && role != "assistant") {
			return true
		}
		item.Get("content").ForEach(func(_, part gjson.Result) bool {
			if part.Get("type").Str == "output_text" {
				text.WriteString(part.Get("text").Str)
			}
			return true
		})
		return true
	})
	return text.String()
}

func testOutputError(event gjson.Result) error {
	kind := event.Get("type").Str
	switch kind {
	case "response.output_text.delta":
		return nil
	case "response.failed", "response.cancelled", "response.canceled", "response.error", "error":
		return errors.New("incomplete illustration response")
	case "response.completed", "response.done", "response.incomplete":
		event = event.Get("response")
	}
	reason := event.Get("choices.0.finish_reason").Str
	if reason == "length" || reason == "max_tokens" || event.Get("incomplete_details.reason").Str == "max_output_tokens" {
		return errors.New("illustration reached the output token limit")
	}
	if kind == "response.incomplete" || reason == "content_filter" || reason == "error" {
		return errors.New("incomplete illustration response")
	}
	switch event.Get("status").Str {
	case "incomplete", "failed", "cancelled", "canceled":
		return errors.New("incomplete illustration response")
	}
	return nil
}

func PelicanHTML(response []byte) (string, error) {
	result, err := readTestOutput(response)
	if err != nil {
		return "", err
	}
	if len(result) == 0 || len(result) > 256<<10 {
		return "", errors.New("missing or oversized pelican output")
	}
	// Strip only an enclosing Markdown fence. Keep the source bytes intact,
	// including inline SVG and the scripts that follow it.
	trimmed := strings.TrimSpace(result)
	if strings.HasPrefix(trimmed, "```") && strings.HasSuffix(trimmed, "```") {
		if _, body, ok := strings.Cut(trimmed, "\n"); ok {
			result = strings.TrimSuffix(body, "```")
		}
	}
	if !model.PelicanHTMLComplete(result) {
		return "", errors.New("missing or incomplete HTML illustration")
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
