package common

import (
	"bytes"
	"encoding/base64"
	"image"
	"image/png"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestRequestSnapshotLatestTurn(t *testing.T) {
	for _, tc := range []struct{ name, body, want string }{
		{"chat", `{"messages":[{"role":"user","content":"old"},{"role":"assistant","content":"previous"},{"role":"user","content":"https://example.org/path 10.0.0.1"},{"role":"assistant","tool_calls":[{"function":{"name":"lookup","arguments":"{}"}}]},{"role":"tool","content":"done"}],"tools":[{"old":1}]}`, `{"messages":[{"role":"user","content":"https://example.org/path 10.0.0.1"},{"role":"assistant","tool_calls":[{"function":{"name":"lookup","arguments":"{}"}}]},{"role":"tool","content":"done"}]}`},
		{"responses", `{"input":[{"role":"developer","content":"old"},{"role":"user","content":"new"},{"type":"function_call","arguments":"{}"},{"type":"function_call_output","output":"result"}]}`, `{"input":[{"role":"user","content":"new"},{"type":"function_call","arguments":"{}"},{"type":"function_call_output","output":"result"}]}`},
		{"claude", `{"messages":[{"role":"user","content":"new"},{"role":"assistant","content":[{"type":"tool_use","input":{"code":"print(1)","state":"ok","api_key":"private"}}]},{"role":"user","content":[{"type":"tool_result","content":"result"}]}]}`, `{"messages":[{"role":"user","content":"new"},{"role":"assistant","content":[{"type":"tool_use","input":{"code":"print(1)","state":"ok","api_key":"***"}}]},{"role":"user","content":[{"type":"tool_result","content":"result"}]}]}`},
		{"gemini", `{"contents":[{"role":"user","parts":[{"text":"old"}]},{"parts":[{"text":"new"}]},{"role":"model","parts":[{"functionCall":{"name":"lookup"}}]},{"role":"user","parts":[{"functionResponse":{"name":"lookup"}}]}]}`, `{"contents":[{"parts":[{"text":"new"}]},{"role":"model","parts":[{"functionCall":{"name":"lookup"}}]},{"role":"user","parts":[{"functionResponse":{"name":"lookup"}}]}]}`},
		{"standalone tool", `{"input":[{"type":"function_call_output","output":"result"}]}`, `{"input":[{"type":"function_call_output","output":"result"}]}`},
		{"string", `{"input":"new","instructions":"old"}`, `{"input":"new"}`},
		{"prompt", `{"prompt":"new"}`, `{"prompt":"new"}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			snapshot := snapshotForTest(t, tc.body, "application/json")
			encoded, err := Marshal(snapshot["body"])
			require.NoError(t, err)
			require.JSONEq(t, tc.want, string(encoded))
		})
	}
}

func snapshotForTest(t *testing.T, body, contentType string) map[string]any {
	t.Helper()
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(body))
	c.Request.Header.Set("Content-Type", contentType)
	t.Cleanup(func() { CleanupBodyStorage(c) })
	snapshot := BuildRequestSnapshot(c)
	require.Equal(t, snapshot, BuildRequestSnapshot(c))
	return snapshot
}

func TestRequestSnapshotImages(t *testing.T) {
	var buf bytes.Buffer
	require.NoError(t, png.Encode(&buf, image.NewRGBA(image.Rect(0, 0, 2, 2))))
	data := base64.StdEncoding.EncodeToString(buf.Bytes())
	url := "data:image/png;base64," + data
	for _, history := range []string{"old", strings.Repeat("x", requestSnapshotBodyLimit)} {
		body := `{"messages":[{"role":"user","content":"` + history + `"},{"role":"user","content":[{"type":"image_url","image_url":{"url":"` + url + `"}}]}]}`
		snapshot := snapshotForTest(t, body, "application/json")
		require.Equal(t, []string{url}, snapshot["images"])
		require.NotContains(t, snapshot, "body_truncated")
		encoded, err := Marshal(snapshot["body"])
		require.NoError(t, err)
		require.JSONEq(t, `{"messages":[{"role":"user","content":[{"type":"image_url","image_url":{"url":"[image 1]"}}]}]}`, string(encoded))
	}
	for _, body := range []string{
		`{"messages":[{"role":"user","content":[{"type":"image","source":{"type":"base64","media_type":"image/png","data":"` + data + `"}}]}]}`,
		`{"contents":[{"parts":[{"inlineData":{"data":"` + data + `","mimeType":"image/png"}}]}]}`,
	} {
		require.Equal(t, []string{url}, snapshotForTest(t, body, "application/json")["images"])
	}
	var form bytes.Buffer
	writer := multipart.NewWriter(&form)
	require.NoError(t, writer.WriteField("prompt", "edit"))
	part, err := writer.CreateFormFile("image", "test.png")
	require.NoError(t, err)
	_, err = part.Write(buf.Bytes())
	require.NoError(t, err)
	require.NoError(t, writer.Close())
	require.Equal(t, []string{url}, snapshotForTest(t, form.String(), writer.FormDataContentType())["images"])

	large := append(buf.Bytes(), make([]byte, requestSnapshotBodyLimit)...)
	body := `{"input":[{"role":"user","content":[{"type":"input_image","image_url":"data:image/png;base64,` + base64.StdEncoding.EncodeToString(large) + `"}]}]}`
	snapshot := snapshotForTest(t, body, "application/json")
	require.Equal(t, true, snapshot["body_truncated"])
	preview := snapshot["images"].([]string)[0]
	require.True(t, strings.HasPrefix(preview, "data:image/jpeg;base64,"))
	decoded, err := base64.StdEncoding.DecodeString(strings.SplitN(preview, ",", 2)[1])
	require.NoError(t, err)
	_, _, err = image.Decode(bytes.NewReader(decoded))
	require.NoError(t, err)
}

func TestRequestSnapshotOversizedLatestTurn(t *testing.T) {
	body := `{"input":"old` + strings.Repeat("中", requestSnapshotBodyLimit/3) + `最新"}`
	snapshot := snapshotForTest(t, body, "application/json")
	require.Equal(t, true, snapshot["body_truncated"])
	preview := snapshot["body_preview"].(string)
	require.True(t, utf8.ValidString(preview))
	require.Contains(t, preview, "最新")
	require.NotContains(t, preview, "old")
}

func TestBuildRequestSnapshotKeepsLongJSONAndRedactsCredentials(t *testing.T) {
	gin.SetMode(gin.TestMode)
	longInput := strings.Repeat("上下文", 10000) + "tail"
	body := `{"input":[{"text":"` + longInput + `","api_key":"body-secret"}]}`
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses?api_key=query-secret", strings.NewReader(body))
	c.Request.Header.Set("Content-Type", "application/json")
	c.Request.Header.Set("Authorization", "Bearer header-secret")
	t.Cleanup(func() { CleanupBodyStorage(c) })

	snapshot := BuildRequestSnapshot(c)

	require.NotContains(t, snapshot, "body_truncated")
	require.Equal(t, map[string]any{
		"input": []any{map[string]any{"text": longInput, "api_key": "***"}},
	}, snapshot["body"])
	require.Equal(t, "api_key=%2A%2A%2A", snapshot["query"])
	require.Equal(t, []string{"***"}, snapshot["headers"].(map[string][]string)["Authorization"])
}
