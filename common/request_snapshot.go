package common

import (
	"bytes"
	"encoding/base64"
	"fmt"
	"image"
	_ "image/gif"
	"image/jpeg"
	_ "image/png"
	"io"
	"net/http"
	"net/url"
	"strings"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"github.com/tidwall/gjson"
	"golang.org/x/image/draw"
	_ "golang.org/x/image/webp"
)

const requestSnapshotBodyLimit = 2 << 20
const snapshotImageBudget = 1536 << 10
const requestSnapshotMetadataValueLimit = 16 << 10

type requestSnapshot struct {
	Method        string              `json:"method,omitempty"`
	Path          string              `json:"path,omitempty"`
	Query         string              `json:"query,omitempty"`
	ContentType   string              `json:"content_type,omitempty"`
	ContentLength int64               `json:"content_length,omitempty"`
	Headers       map[string][]string `json:"headers,omitempty"`
	Images        []string            `json:"images,omitempty"`
	imageBytes    int
	Body          any    `json:"body,omitempty"`
	BodyPreview   string `json:"body_preview,omitempty"`
	BodyTruncated bool   `json:"body_truncated,omitempty"`
	BodyError     string `json:"body_error,omitempty"`
}

// BuildRequestSnapshot captures the latest turn for admin-only diagnostics.
func BuildRequestSnapshot(c *gin.Context) map[string]any {
	if c == nil || c.Request == nil {
		return nil
	}
	req := c.Request
	snapshot := requestSnapshot{
		Method:        req.Method,
		ContentType:   req.Header.Get("Content-Type"),
		ContentLength: req.ContentLength,
		Headers:       sanitizeRequestHeaders(req.Header),
	}
	if req.URL != nil {
		snapshot.Path = req.URL.Path
		snapshot.Query = sanitizeFormSnapshot(req.URL.RawQuery)
	}

	// Reuse the saved turn when a retry produces another error.
	const cacheKey = "admin_request_snapshot_body"
	if cached, ok := c.Get(cacheKey); ok {
		previous := cached.(*requestSnapshot)
		snapshot.Body, snapshot.Images = previous.Body, previous.Images
		snapshot.BodyTruncated, snapshot.BodyError = previous.BodyTruncated, previous.BodyError
		snapshot.BodyPreview = previous.BodyPreview
	} else {
		snapshot.captureBody(c)
		c.Set(cacheKey, &snapshot)
	}
	out := map[string]any{
		"method":         snapshot.Method,
		"path":           snapshot.Path,
		"query":          snapshot.Query,
		"content_type":   snapshot.ContentType,
		"content_length": snapshot.ContentLength,
		"headers":        snapshot.Headers,
		"body":           snapshot.Body,
		"body_preview":   snapshot.BodyPreview,
		"body_truncated": snapshot.BodyTruncated,
		"body_error":     snapshot.BodyError,
	}
	if len(snapshot.Images) > 0 {
		out["images"] = snapshot.Images
	}
	for key, value := range out {
		if isEmptySnapshotValue(value) {
			delete(out, key)
		}
	}
	return out
}

func sanitizeFormSnapshot(raw string) string {
	values, err := url.ParseQuery(raw)
	if err != nil {
		parts := strings.Split(raw, "&")
		for i, part := range parts {
			key := part
			if separator := strings.IndexByte(part, '='); separator >= 0 {
				key = part[:separator]
			}
			decodedKey, decodeErr := url.QueryUnescape(key)
			if decodeErr == nil && (isSensitiveSnapshotKey(decodedKey) || strings.EqualFold(decodedKey, "code")) {
				parts[i] = key + "=***"
			} else {
				parts[i] = sanitizeSnapshotString(part)
			}
		}
		return strings.Join(parts, "&")
	}
	for key, items := range values {
		if isSensitiveSnapshotKey(key) || strings.EqualFold(key, "code") {
			values[key] = []string{"***"}
			continue
		}
		for i, item := range items {
			values[key][i] = sanitizeSnapshotString(item)
		}
	}
	return values.Encode()
}

func (s *requestSnapshot) captureBody(c *gin.Context) {
	storage, err := GetBodyStorage(c)
	if err != nil {
		s.BodyError = err.Error()
		return
	}
	if storage.Size() == 0 {
		return
	}
	switch {
	case isJSONSnapshotContentType(s.ContentType):
		var raw strings.Builder
		raw.Grow(int(storage.Size()))
		_, err = io.Copy(&raw, storage)
		_, seekErr := storage.Seek(0, io.SeekStart)
		if err != nil || seekErr != nil {
			s.BodyError = "unable to read request body"
			return
		}
		s.Body = s.latestTurn(raw.String())
	case strings.HasPrefix(strings.ToLower(s.ContentType), "multipart/form-data"):
		form, err := ParseMultipartFormReusable(c)
		if err != nil {
			s.BodyError = "invalid multipart request body"
			return
		}
		defer form.RemoveAll()
		fields := map[string]any{}
		for key, values := range form.Value {
			if len(values) > 0 {
				fields[key] = values[len(values)-1]
			}
		}
		for key, files := range form.File {
			if isSensitiveSnapshotKey(key) {
				continue
			}
			var refs []string
			for _, file := range files {
				if file.Size > 24<<20 {
					s.BodyTruncated = true
					continue
				}
				f, err := file.Open()
				if err != nil {
					s.BodyTruncated = true
					continue
				}
				data, err := io.ReadAll(f)
				f.Close()
				if err != nil {
					s.BodyTruncated = true
					continue
				}
				refs = append(refs, s.addImage(data))
			}
			fields[key] = refs
		}
		s.Body = fields
	case storage.Size() > requestSnapshotBodyLimit:
		s.BodyTruncated = true
	default:
		data, err := storage.Bytes()
		if err != nil {
			s.BodyError = err.Error()
			return
		}
		switch {
		case strings.HasPrefix(strings.ToLower(s.ContentType), "application/x-www-form-urlencoded"):
			s.BodyPreview = sanitizeFormSnapshot(string(data))
		case isTextSnapshotContentType(s.ContentType):
			s.BodyPreview = maskApiKeyPattern.ReplaceAllString(string(data), "${1}api_key:***${3}")
		default:
			s.BodyPreview = fmt.Sprintf("<%d bytes omitted: %s>", len(data), s.ContentType)
		}
	}
	if s.Body != nil {
		s.Body = s.snapshotValue(s.Body)
	}
	value := s.Body
	if value == nil {
		value = s.BodyPreview
	}
	if encoded, err := Marshal(value); err != nil || len(encoded)+s.imageBytes > requestSnapshotBodyLimit {
		s.Body = nil
		s.BodyPreview = ""
		s.BodyTruncated = true
		if err == nil {
			// Keep a bounded tail even after JSON escaping the preview again.
			start := len(encoded) - (requestSnapshotBodyLimit-s.imageBytes)/6
			for start < len(encoded) && !utf8.RuneStart(encoded[start]) {
				start++
			}
			s.BodyPreview = "…" + string(encoded[start:])
		}
	}
}

// Select the last user turn and its follow-up tool traffic before decoding
// message bodies. Earlier turns may contain large inline images.
func (s *requestSnapshot) latestTurn(raw string) any {
	if !gjson.Valid(raw) {
		s.BodyError = "invalid JSON request body"
		return nil
	}
	root := gjson.Parse(raw)
	for _, key := range []string{"messages", "contents", "input"} {
		items := root.Get(key)
		if !items.Exists() {
			continue
		}
		if !items.IsArray() {
			if key == "input" && items.Type == gjson.String {
				return map[string]any{key: strings.Clone(items.Str)}
			}
			return nil
		}
		var turn []gjson.Result
		var last gjson.Result
		var standalone []gjson.Result
		items.ForEach(func(_, item gjson.Result) bool {
			last = item
			role := item.Get("role").Str
			user := role == "user" || (key == "contents" && role == "")
			if key == "input" && role == "" && len(turn) == 0 {
				switch item.Get("type").Str {
				case "input_text", "input_image", "function_call", "function_call_output":
					standalone = append(standalone, item)
				}
			}
			// Claude and Gemini send tool results with the user role.
			if user && len(turn) > 0 {
				toolResult := item.Get("content.0.type").Str == "tool_result" ||
					item.Get("parts.0.functionResponse").Exists() ||
					item.Get("parts.0.function_response").Exists()
				user = !toolResult
			}
			if user {
				turn = turn[:0]
			}
			if user || len(turn) > 0 {
				turn = append(turn, item)
			}
			return true
		})
		if len(turn) == 0 {
			turn = standalone
		}
		if len(turn) == 0 && last.Exists() {
			turn = append(turn, last)
		}
		messages := make([]any, 0, len(turn))
		for _, item := range turn {
			var value any
			if UnmarshalJsonStr(item.Raw, &value) != nil {
				s.BodyError = "invalid JSON request body"
				return nil
			}
			messages = append(messages, value)
		}
		return map[string]any{key: messages}
	}
	// Non-conversation requests, such as image edits, are one operation.
	var value any
	if UnmarshalJsonStr(raw, &value) != nil {
		s.BodyError = "invalid JSON request body"
		return nil
	}
	return value
}

func (s *requestSnapshot) snapshotValue(value any) any {
	switch v := value.(type) {
	case map[string]any:
		for k, item := range v {
			if isSensitiveSnapshotKey(k) {
				v[k] = "***"
				continue
			}
			v[k] = s.snapshotValue(item)
		}
	case []any:
		for i, item := range v {
			v[i] = s.snapshotValue(item)
		}
	case string:
		data := v
		if strings.HasPrefix(v, "data:image/") {
			_, data, _ = strings.Cut(v, ",")
		} else if !strings.HasPrefix(v, "iVBORw0KGgo") && !strings.HasPrefix(v, "/9j/") && !strings.HasPrefix(v, "R0lGOD") && !strings.HasPrefix(v, "UklGR") {
			return maskApiKeyPattern.ReplaceAllString(v, "${1}api_key:***${3}")
		}
		if len(data) <= 32<<20 {
			if decoded, err := base64.StdEncoding.DecodeString(data); err == nil {
				return s.addImage(decoded)
			}
		}
		s.BodyTruncated = true
		return "[image omitted]"
	}
	return value
}

// Only local raster images are eligible for previews. Keep originals when
// possible, and scale large uploads rather than cutting a Base64 string.
func (s *requestSnapshot) addImage(data []byte) string {
	mime := http.DetectContentType(data)
	switch mime {
	case "image/png", "image/jpeg", "image/gif", "image/webp":
		cfg, _, err := image.DecodeConfig(bytes.NewReader(data))
		if err != nil || cfg.Width <= 0 || cfg.Height <= 0 || cfg.Width > 20000000/cfg.Height {
			break
		}
		remaining := snapshotImageBudget - s.imageBytes
		if base64.StdEncoding.EncodedLen(len(data))+32 > remaining {
			s.BodyTruncated = true
			if remaining < 4096 {
				break
			}
			src, _, err := image.Decode(bytes.NewReader(data))
			if err != nil {
				break
			}
			scale := min(1.0, 768.0/float64(max(cfg.Width, cfg.Height)))
			dst := image.NewRGBA(image.Rect(0, 0, max(1, int(float64(cfg.Width)*scale)), max(1, int(float64(cfg.Height)*scale))))
			draw.ApproxBiLinear.Scale(dst, dst.Bounds(), src, src.Bounds(), draw.Src, nil)
			var buf bytes.Buffer
			if jpeg.Encode(&buf, dst, &jpeg.Options{Quality: 80}) != nil {
				break
			}
			data = buf.Bytes()
			mime = "image/jpeg"
		}
		url := "data:" + mime + ";base64," + base64.StdEncoding.EncodeToString(data)
		if len(url)+4 <= remaining {
			s.Images = append(s.Images, url)
			s.imageBytes += len(url) + 4
			return fmt.Sprintf("[image %d]", len(s.Images))
		}
	}
	s.BodyTruncated = true
	return "[image omitted]"
}

func sanitizeRequestHeaders(headers http.Header) map[string][]string {
	if len(headers) == 0 {
		return nil
	}
	sanitized := make(map[string][]string, len(headers))
	for key, values := range headers {
		if isSensitiveSnapshotKey(key) {
			sanitized[key] = []string{"***"}
			continue
		}
		copied := make([]string, 0, len(values))
		for _, value := range values {
			copied = append(copied, sanitizeSnapshotString(value))
		}
		sanitized[key] = copied
	}
	return sanitized
}

func sanitizeSnapshotString(value string) string {
	if value == "" {
		return value
	}
	if len(value) > requestSnapshotMetadataValueLimit {
		value = value[:requestSnapshotMetadataValueLimit] + "...(truncated)"
	}
	return maskApiKeyPattern.ReplaceAllString(value, "${1}api_key:***${3}")
}

func isSensitiveSnapshotKey(key string) bool {
	normalized := strings.ToLower(strings.TrimSpace(key))
	normalized = strings.ReplaceAll(normalized, "-", "_")
	if normalized == "token" || normalized == "key" || strings.HasSuffix(normalized, "_token") {
		return true
	}
	sensitiveFragments := []string{
		"authorization",
		"api_key",
		"apikey",
		"access_token",
		"refresh_token",
		"authorization_code",
		"code_verifier",
		"code_challenge",
		"browser_nonce",
		"oauth_state",
		"password",
		"secret",
		"cookie",
		"credential",
	}
	for _, fragment := range sensitiveFragments {
		if strings.Contains(normalized, fragment) {
			return true
		}
	}
	return false
}

func isJSONSnapshotContentType(contentType string) bool {
	contentType = strings.ToLower(strings.TrimSpace(contentType))
	return strings.HasPrefix(contentType, "application/json") || strings.Contains(contentType, "+json")
}

func isTextSnapshotContentType(contentType string) bool {
	contentType = strings.ToLower(strings.TrimSpace(contentType))
	return strings.HasPrefix(contentType, "text/") ||
		strings.HasPrefix(contentType, "application/x-www-form-urlencoded")
}

func isEmptySnapshotValue(value any) bool {
	switch typed := value.(type) {
	case nil:
		return true
	case string:
		return typed == ""
	case int64:
		return typed == 0
	case bool:
		return !typed
	case map[string][]string:
		return len(typed) == 0
	default:
		return false
	}
}
