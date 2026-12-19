package common

import (
	"bytes"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestTrafficMeterHTTPAndExplicitOverride(t *testing.T) {
	gin.SetMode(gin.TestMode)

	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	payload := bytes.Repeat([]byte("a"), 4096)
	req := httptest.NewRequest(http.MethodPost, "/v1/responses", bytes.NewReader(payload))
	c.Request = req

	AttachRequestTrafficCounter(c)
	readAll, err := io.ReadAll(c.Request.Body)
	if err != nil {
		t.Fatalf("read body: %v", err)
	}
	if len(readAll) != 4096 {
		t.Fatalf("expected 4096 bytes read, got %d", len(readAll))
	}
	_, _ = c.Writer.WriteString(`{"ok":true}`)

	reqB, respB := GetTrafficBytes(c)
	if reqB != 4096 {
		t.Fatalf("expected reqBytes=4096, got %d", reqB)
	}
	if respB != int64(len(`{"ok":true}`)) {
		t.Fatalf("expected respBytes=%d, got %d", len(`{"ok":true}`), respB)
	}

	// Explicit WS-turn override takes precedence over HTTP counter / writer.
	SetRequestTrafficBytes(c, 512)
	SetResponseTrafficBytes(c, 2048)
	reqB, respB = GetTrafficBytes(c)
	if reqB != 512 || respB != 2048 {
		t.Fatalf("expected override (512, 2048), got (%d, %d)", reqB, respB)
	}
}
