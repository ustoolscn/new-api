package controller

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
)

func TestExtractTaskMediaURLsAndKind(t *testing.T) {
	imgTask := &model.Task{
		TaskID:     "img_123",
		Platform:   constant.TaskPlatform("image"),
		Action:     "IMAGE_GENERATE",
		FailReason: "https://oaidalleapiprodscus.blob.core.windows.net/img1.png",
		Data: json.RawMessage(`[
			{"image_url":"https://oaidalleapiprodscus.blob.core.windows.net/img1.png"},
			{"image_url":"https://oaidalleapiprodscus.blob.core.windows.net/img2.webp"},
			{"image_url":"/api/task/img_123/media?kind=image"}
		]`),
	}

	if kind := resolveTaskMediaKind(imgTask, ""); kind != "image" {
		t.Fatalf("resolveTaskMediaKind = %q, want image", kind)
	}
	urls := extractTaskMediaURLs(imgTask, "image")
	if len(urls) != 2 {
		t.Fatalf("expected 2 deduplicated external image URLs, got %v", urls)
	}
	if urls[0] != "https://oaidalleapiprodscus.blob.core.windows.net/img1.png" ||
		urls[1] != "https://oaidalleapiprodscus.blob.core.windows.net/img2.webp" {
		t.Fatalf("unexpected extracted image URLs: %v", urls)
	}

	sunoTask := &model.Task{
		TaskID:   "suno_1",
		Platform: constant.TaskPlatformSuno,
		Data: json.RawMessage(`[
			{"audio_url":"https://cdn.suno.ai/song1.mp3","image_url":"https://cdn.suno.ai/cover1.jpg"},
			{"audio_url":"https://cdn.suno.ai/song2.mp3","image_large_url":"https://cdn.suno.ai/cover2.jpg"}
		]`),
	}
	if kind := resolveTaskMediaKind(sunoTask, ""); kind != "audio" {
		t.Fatalf("resolveTaskMediaKind(suno) = %q, want audio", kind)
	}
	if audio := extractTaskMediaURLs(sunoTask, "audio"); len(audio) != 2 {
		t.Fatalf("expected 2 suno audio URLs, got %v", audio)
	}
	if covers := extractTaskMediaURLs(sunoTask, "cover"); len(covers) != 2 {
		t.Fatalf("expected 2 suno cover URLs, got %v", covers)
	}
}

func TestSafeMediaHeadersAndDataURL(t *testing.T) {
	gin.SetMode(gin.TestMode)

	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	src := http.Header{
		"Content-Type": []string{"image/svg+xml"},
		"Set-Cookie":   []string{"evil=1"},
	}
	copySafeMediaResponseHeaders(c, src, "https://cdn.example.com/a.svg", "image", "task_abc", 0, false)
	if w.Header().Get("Set-Cookie") != "" {
		t.Fatal("upstream Set-Cookie must not be forwarded")
	}
	if w.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatal("expected nosniff header")
	}
	if w.Header().Get("Content-Disposition") == "" {
		t.Fatal("svg response must force attachment disposition")
	}

	w2 := httptest.NewRecorder()
	c2, _ := gin.CreateTestContext(w2)
	// 1x1 transparent PNG
	dataURL := "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII="
	if err := writeTaskMediaDataURL(c2, dataURL, "task_png", "image", 1, true); err != nil {
		t.Fatalf("writeTaskMediaDataURL failed: %v", err)
	}
	if w2.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", w2.Code)
	}
	if got := w2.Header().Get("Content-Disposition"); got != `attachment; filename="task_png_2.png"` {
		t.Fatalf("Content-Disposition = %q", got)
	}
}
