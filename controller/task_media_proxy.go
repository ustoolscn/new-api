package controller

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"mime"
	"net/http"
	"net/url"
	"path"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/service/authz"
	"github.com/QuantumNous/new-api/setting/system_setting"
	"github.com/gin-gonic/gin"
)

var (
	taskMediaImageExtRe = regexp.MustCompile(`(?i)\.(png|jpe?g|webp|gif|bmp|avif)(\?|$)`)
	taskMediaSafeNameRe = regexp.MustCompile(`[^a-zA-Z0-9._-]+`)
)

func lookupAuthorizedTask(c *gin.Context, taskID string) (*model.Task, bool, error) {
	userID := c.GetInt("id")
	task, exists, err := model.GetByTaskId(userID, taskID)
	if err != nil {
		return nil, false, err
	}
	if exists && task != nil {
		return task, true, nil
	}
	// Allow dashboard admins with tasks:read permission to preview/download any user's task media.
	if c.GetBool("auth_via_session") {
		role := c.GetInt("role")
		if authz.Can(userID, role, authz.Permission{Resource: "tasks", Action: authz.ActionRead}) {
			return model.GetByOnlyTaskId(taskID)
		}
	}
	return nil, false, nil
}

func isDownloadRequest(c *gin.Context) bool {
	v := strings.TrimSpace(c.Query("download"))
	return v == "1" || strings.EqualFold(v, "true")
}

func isSelfProxyMediaURL(rawURL, taskID string) bool {
	trimmed := strings.TrimSpace(rawURL)
	if trimmed == "" {
		return false
	}
	if isTaskProxyContentURL(trimmed, taskID) {
		return true
	}
	return strings.Contains(trimmed, "/api/task/"+taskID+"/media") ||
		strings.Contains(trimmed, "/api/task/"+url.PathEscape(taskID)+"/media")
}

func isTaskImageActionOrPlatform(task *model.Task) bool {
	if task == nil {
		return false
	}
	p := strings.ToLower(strings.TrimSpace(string(task.Platform)))
	a := strings.ToUpper(strings.TrimSpace(task.Action))
	return p == "image" ||
		p == "mj" ||
		p == "midjourney" ||
		strings.Contains(a, "IMAGE") ||
		a == "IMAGINE" ||
		a == "UPSCALE" ||
		a == "VARIATION" ||
		a == "BLEND" ||
		a == "INPAINT" ||
		a == "REROLL"
}

func isAllowedMediaSourceURL(raw string) bool {
	trimmed := strings.TrimSpace(raw)
	return strings.HasPrefix(trimmed, "https://") ||
		strings.HasPrefix(trimmed, "http://") ||
		strings.HasPrefix(trimmed, "data:")
}

func parseTaskDataRecords(raw json.RawMessage) []map[string]any {
	trimmed := strings.TrimSpace(string(raw))
	if trimmed == "" || trimmed == "null" {
		return nil
	}
	if strings.HasPrefix(trimmed, "[") {
		var list []map[string]any
		if err := common.Unmarshal([]byte(trimmed), &list); err == nil {
			return list
		}
	}
	if strings.HasPrefix(trimmed, "{") {
		var obj map[string]any
		if err := common.Unmarshal([]byte(trimmed), &obj); err == nil && obj != nil {
			return []map[string]any{obj}
		}
	}
	return nil
}

func extractTaskMediaURLs(task *model.Task, kind string) []string {
	if task == nil {
		return nil
	}
	records := parseTaskDataRecords(task.Data)
	out := make([]string, 0, 4)
	seen := make(map[string]struct{}, 4)
	add := func(raw string) {
		trimmed := strings.TrimSpace(raw)
		if !isAllowedMediaSourceURL(trimmed) || isSelfProxyMediaURL(trimmed, task.TaskID) {
			return
		}
		if _, dup := seen[trimmed]; dup {
			return
		}
		seen[trimmed] = struct{}{}
		out = append(out, trimmed)
	}

	switch kind {
	case "audio":
		for _, rec := range records {
			if u, ok := rec["audio_url"].(string); ok {
				add(u)
			}
		}
	case "cover":
		for _, rec := range records {
			if u, ok := rec["image_url"].(string); ok && strings.TrimSpace(u) != "" {
				add(u)
			} else if u, ok := rec["image_large_url"].(string); ok {
				add(u)
			}
		}
	case "image":
		isImgTask := isTaskImageActionOrPlatform(task)
		for _, rec := range records {
			if u, ok := rec["image_url"].(string); ok {
				add(u)
			}
			if u, ok := rec["url"].(string); ok {
				if isImgTask || taskMediaImageExtRe.MatchString(u) || strings.HasPrefix(strings.TrimSpace(u), "data:image/") {
					add(u)
				}
			}
		}
		resultURL := strings.TrimSpace(task.GetResultURL())
		if resultURL != "" && (isImgTask || taskMediaImageExtRe.MatchString(resultURL) || strings.HasPrefix(resultURL, "data:image/")) {
			add(resultURL)
		}
	}
	return out
}

func resolveTaskMediaKind(task *model.Task, requested string) string {
	switch strings.ToLower(strings.TrimSpace(requested)) {
	case "image", "video", "audio", "cover":
		return strings.ToLower(strings.TrimSpace(requested))
	}
	if strings.EqualFold(string(task.Platform), "suno") && len(extractTaskMediaURLs(task, "audio")) > 0 {
		return "audio"
	}
	if len(extractTaskMediaURLs(task, "image")) > 0 {
		return "image"
	}
	return "video"
}

func buildMediaFilename(taskID, kind string, index int, contentType, rawURL string) string {
	safeID := taskMediaSafeNameRe.ReplaceAllString(strings.TrimSpace(taskID), "_")
	if safeID == "" {
		safeID = "media"
	}
	if len(safeID) > 64 {
		safeID = safeID[:64]
	}
	ext := inferMediaExtension(contentType, rawURL, kind)
	if index > 0 {
		return fmt.Sprintf("%s_%d%s", safeID, index+1, ext)
	}
	return safeID + ext
}

func inferMediaExtension(contentType, rawURL, kind string) string {
	ct := strings.ToLower(strings.TrimSpace(strings.Split(contentType, ";")[0]))
	switch ct {
	case "image/png":
		return ".png"
	case "image/jpeg", "image/jpg":
		return ".jpg"
	case "image/webp":
		return ".webp"
	case "image/gif":
		return ".gif"
	case "image/avif":
		return ".avif"
	case "video/mp4":
		return ".mp4"
	case "video/webm":
		return ".webm"
	case "video/quicktime":
		return ".mov"
	case "audio/mpeg", "audio/mp3":
		return ".mp3"
	case "audio/wav", "audio/x-wav":
		return ".wav"
	case "audio/ogg":
		return ".ogg"
	case "audio/mp4", "audio/m4a":
		return ".m4a"
	}
	if parsed, err := url.Parse(rawURL); err == nil {
		if ext := strings.ToLower(path.Ext(parsed.Path)); len(ext) >= 2 && len(ext) <= 6 {
			return ext
		}
	}
	if ct != "" {
		if exts, err := mime.ExtensionsByType(ct); err == nil && len(exts) > 0 {
			return exts[0]
		}
	}
	switch kind {
	case "image", "cover":
		return ".png"
	case "audio":
		return ".mp3"
	default:
		return ".mp4"
	}
}

func copySafeMediaResponseHeaders(c *gin.Context, src http.Header, rawURL, kind, taskID string, index int, wantDownload bool) {
	safeHeaders := []string{
		"Content-Type",
		"Content-Length",
		"Content-Range",
		"Accept-Ranges",
		"ETag",
		"Last-Modified",
	}
	for _, key := range safeHeaders {
		if val := src.Get(key); val != "" {
			c.Writer.Header().Set(key, val)
		}
	}
	c.Writer.Header().Set("X-Content-Type-Options", "nosniff")

	ct := strings.ToLower(strings.TrimSpace(strings.Split(src.Get("Content-Type"), ";")[0]))
	forceAttachment := wantDownload ||
		ct == "image/svg+xml" ||
		strings.HasPrefix(ct, "text/html") ||
		ct == "application/xhtml+xml"
	if forceAttachment {
		filename := buildMediaFilename(taskID, kind, index, ct, rawURL)
		c.Writer.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))
	}
}

func writeTaskMediaDataURL(c *gin.Context, dataURL, taskID, kind string, index int, wantDownload bool) error {
	parts := strings.SplitN(dataURL, ",", 2)
	if len(parts) != 2 {
		return fmt.Errorf("invalid data url")
	}
	header := parts[0]
	payload := parts[1]
	if !strings.HasPrefix(header, "data:") || !strings.Contains(header, ";base64") {
		return fmt.Errorf("unsupported data url")
	}
	mimeType := strings.TrimPrefix(header, "data:")
	mimeType = strings.TrimSuffix(mimeType, ";base64")
	if mimeType == "" {
		switch kind {
		case "image", "cover":
			mimeType = "image/png"
		case "audio":
			mimeType = "audio/mpeg"
		default:
			mimeType = "video/mp4"
		}
	}
	rawBytes, err := base64.StdEncoding.DecodeString(payload)
	if err != nil {
		rawBytes, err = base64.RawStdEncoding.DecodeString(payload)
		if err != nil {
			return err
		}
	}
	hdr := make(http.Header)
	hdr.Set("Content-Type", mimeType)
	hdr.Set("Content-Length", strconv.Itoa(len(rawBytes)))
	copySafeMediaResponseHeaders(c, hdr, "", kind, taskID, index, wantDownload)
	c.Writer.Header().Set("Cache-Control", "private, max-age=86400")
	c.Writer.WriteHeader(http.StatusOK)
	_, err = c.Writer.Write(rawBytes)
	return err
}

func proxyExternalTaskMediaURL(c *gin.Context, taskID, targetURL, channelProxy, kind string, index int, wantDownload bool) {
	targetURL = strings.TrimSpace(targetURL)
	if targetURL == "" {
		videoProxyError(c, http.StatusNotFound, "invalid_request_error", "Media URL not found")
		return
	}
	if strings.HasPrefix(targetURL, "data:") {
		if err := writeTaskMediaDataURL(c, targetURL, taskID, kind, index, wantDownload); err != nil {
			logger.LogError(c.Request.Context(), fmt.Sprintf("Failed to decode media data URL for task %s: %s", taskID, err.Error()))
			videoProxyError(c, http.StatusBadGateway, "server_error", "Failed to fetch media content")
		}
		return
	}

	var validateErr error
	if channelProxy == "" {
		validateErr = service.ValidateSSRFProtectedFetchURL(targetURL)
	} else {
		fetchSetting := system_setting.GetFetchSetting()
		validateErr = common.ValidateURLWithFetchSetting(
			targetURL,
			fetchSetting.EnableSSRFProtection,
			fetchSetting.AllowPrivateIp,
			fetchSetting.DomainFilterMode,
			fetchSetting.IpFilterMode,
			fetchSetting.DomainList,
			fetchSetting.IpList,
			fetchSetting.AllowedPorts,
			fetchSetting.ApplyIPFilterForDomain,
		)
	}
	if validateErr != nil {
		logger.LogError(c.Request.Context(), fmt.Sprintf("Task media URL blocked for task %s: %v", taskID, validateErr))
		videoProxyError(c, http.StatusForbidden, "server_error", fmt.Sprintf("request blocked: %v", validateErr))
		return
	}

	client := service.GetSSRFProtectedHTTPClient()
	if channelProxy != "" {
		var err error
		client, err = service.GetHttpClientWithProxy(channelProxy)
		if err != nil {
			logger.LogError(c.Request.Context(), fmt.Sprintf("Failed to create proxy client for task %s: %s", taskID, err.Error()))
			videoProxyError(c, http.StatusInternalServerError, "server_error", "Failed to create proxy client")
			return
		}
		proxyClient := *client
		prevRedirect := client.CheckRedirect
		proxyClient.CheckRedirect = func(next *http.Request, via []*http.Request) error {
			fetchSetting := system_setting.GetFetchSetting()
			if err := common.ValidateURLWithFetchSetting(
				next.URL.String(),
				fetchSetting.EnableSSRFProtection,
				fetchSetting.AllowPrivateIp,
				fetchSetting.DomainFilterMode,
				fetchSetting.IpFilterMode,
				fetchSetting.DomainList,
				fetchSetting.IpList,
				fetchSetting.AllowedPorts,
				fetchSetting.ApplyIPFilterForDomain,
			); err != nil {
				return err
			}
			if prevRedirect != nil {
				return prevRedirect(next, via)
			}
			if len(via) >= 10 {
				return fmt.Errorf("too many media redirects")
			}
			return nil
		}
		client = &proxyClient
	}

	ctx, cancel := context.WithTimeout(c.Request.Context(), 90*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, targetURL, nil)
	if err != nil {
		videoProxyError(c, http.StatusInternalServerError, "server_error", "Failed to create proxy request")
		return
	}
	if rng := strings.TrimSpace(c.GetHeader("Range")); rng != "" && !wantDownload && (kind == "video" || kind == "audio") {
		req.Header.Set("Range", rng)
	}

	resp, err := client.Do(req)
	if err != nil {
		logger.LogError(c.Request.Context(), fmt.Sprintf("Failed to fetch task media from %s: %s", targetURL, err.Error()))
		videoProxyError(c, http.StatusBadGateway, "server_error", "Failed to fetch media content")
		return
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusPartialContent {
		logger.LogError(c.Request.Context(), fmt.Sprintf("Upstream media returned status %d for task %s", resp.StatusCode, taskID))
		videoProxyError(c, http.StatusBadGateway, "server_error",
			fmt.Sprintf("Upstream service returned status %d", resp.StatusCode))
		return
	}

	copySafeMediaResponseHeaders(c, resp.Header, targetURL, kind, taskID, index, wantDownload)
	c.Writer.Header().Set("Cache-Control", "private, max-age=86400")
	c.Writer.WriteHeader(resp.StatusCode)
	if _, err = io.Copy(c.Writer, resp.Body); err != nil {
		logger.LogError(c.Request.Context(), fmt.Sprintf("Failed to stream task media for %s: %s", taskID, err.Error()))
	}
}

// TaskMediaProxy streams images, videos, and audio recorded in Task Logs through this
// site's own server (and channel proxy when configured), so users in restricted networks
// never need direct browser access to upstream media domains.
func TaskMediaProxy(c *gin.Context) {
	taskID := strings.TrimSpace(c.Param("task_id"))
	if taskID == "" {
		videoProxyError(c, http.StatusBadRequest, "invalid_request_error", "task_id is required")
		return
	}

	task, exists, err := lookupAuthorizedTask(c, taskID)
	if err != nil {
		logger.LogError(c.Request.Context(), fmt.Sprintf("Failed to query task %s: %s", taskID, err.Error()))
		videoProxyError(c, http.StatusInternalServerError, "server_error", "Failed to query task")
		return
	}
	if !exists || task == nil {
		videoProxyError(c, http.StatusNotFound, "invalid_request_error", "Task not found")
		return
	}
	if task.Status != model.TaskStatusSuccess {
		videoProxyError(c, http.StatusBadRequest, "invalid_request_error",
			fmt.Sprintf("Task is not completed yet, current status: %s", task.Status))
		return
	}

	wantDownload := isDownloadRequest(c)
	kind := resolveTaskMediaKind(task, c.Query("kind"))
	if kind == "video" {
		proxyTaskVideo(c, task, wantDownload)
		return
	}

	index := 0
	if rawIdx := strings.TrimSpace(c.Query("index")); rawIdx != "" {
		parsed, parseErr := strconv.Atoi(rawIdx)
		if parseErr != nil || parsed < 0 {
			videoProxyError(c, http.StatusBadRequest, "invalid_request_error", "invalid media index")
			return
		}
		index = parsed
	}

	urls := extractTaskMediaURLs(task, kind)
	if index >= len(urls) {
		videoProxyError(c, http.StatusNotFound, "invalid_request_error", "Media not found for task")
		return
	}

	channelProxy := ""
	if task.ChannelId > 0 {
		if ch, chErr := model.CacheGetChannel(task.ChannelId); chErr == nil && ch != nil {
			channelProxy = ch.GetSetting().Proxy
		}
	}

	proxyExternalTaskMediaURL(c, taskID, urls[index], channelProxy, kind, index, wantDownload)
}
