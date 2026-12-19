package dto

import (
	"encoding/json"
	"testing"

	"github.com/QuantumNous/new-api/types"
	"github.com/stretchr/testify/require"
)

func TestOpenAIResponsesRequest_ParseInputCoversToolOutputsAndTopLevelMedia(t *testing.T) {
	req := &OpenAIResponsesRequest{
		Model: "gpt-5.4",
		Input: json.RawMessage(`[
			{"type":"message","role":"user","content":[{"type":"input_text","text":"hello world"},{"type":"input_image","image_url":"https://example.com/a.png"}]},
			{"type":"function_call_output","call_id":"call_1","output":"sensitive tool text"},
			{"type":"function_call_output","call_id":"call_2","output":[{"type":"input_text","text":"from array"},{"type":"input_image","image_url":"data:image/png;base64,AAAA"}]},
			{"type":"computer_call_output","call_id":"call_3","output":{"type":"computer_screenshot","image_url":"https://example.com/screen.png"}},
			{"type":"input_text","text":"top level text"},
			{"type":"input_image","image_url":{"url":"https://example.com/top.png"}},
			{"type":"input_file","file_data":"data:image/jpeg;base64,BBBB"}
		]`),
	}

	meta := req.GetTokenCountMeta()
	require.Contains(t, meta.CombineText, "hello world")
	require.Contains(t, meta.CombineText, "sensitive tool text")
	require.Contains(t, meta.CombineText, "from array")
	require.Contains(t, meta.CombineText, "top level text")

	var imageURLs []string
	for _, f := range meta.Files {
		if f.FileType == types.FileTypeImage && f.Source != nil {
			imageURLs = append(imageURLs, f.Source.GetRawData())
		}
	}
	require.Equal(t, []string{
		"https://example.com/a.png",
		"data:image/png;base64,AAAA",
		"https://example.com/screen.png",
		"https://example.com/top.png",
		"data:image/jpeg;base64,BBBB",
	}, imageURLs)
}

func TestOpenAIResponsesRequest_ParseInputSingleObject(t *testing.T) {
	req := &OpenAIResponsesRequest{
		Model: "gpt-5.4",
		Input: json.RawMessage(`{"type":"function_call_output","call_id":"c1","output":"single object output"}`),
	}
	meta := req.GetTokenCountMeta()
	require.Contains(t, meta.CombineText, "single object output")
}
