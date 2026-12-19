package controller

import (
	"bufio"
	"context"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relay/channel/task/sd99"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/system_setting"

	"github.com/gin-gonic/gin"
)

// videoProxyError returns a standardized OpenAI-style error response.
func videoProxyError(c *gin.Context, status int, errType, message string) {
	c.JSON(status, gin.H{
		"error": gin.H{
			"message": message,
			"type":    errType,
		},
	})
}

func VideoProxy(c *gin.Context) {
	taskID := c.Param("task_id")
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

	wantDownload := isDownloadRequest(c)
	proxyTaskVideo(c, task, wantDownload)
}

func proxyTaskVideo(c *gin.Context, task *model.Task, wantDownload bool) {
	taskID := task.TaskID
	if task.Status != model.TaskStatusSuccess {
		videoProxyError(c, http.StatusBadRequest, "invalid_request_error",
			fmt.Sprintf("Task is not completed yet, current status: %s", task.Status))
		return
	}

	channel, err := model.CacheGetChannel(task.ChannelId)
	if err != nil && task.ChannelId != 0 {
		// Fall back to direct ResultURL proxying if the channel was deleted but a result URL is stored.
		fallbackURL := strings.TrimSpace(task.GetResultURL())
		if fallbackURL != "" && !isSelfProxyMediaURL(fallbackURL, taskID) {
			proxyExternalTaskMediaURL(c, taskID, fallbackURL, "", "video", 0, wantDownload)
			return
		}
		logger.LogError(c.Request.Context(), fmt.Sprintf("Failed to get channel for task %s: %s", taskID, err.Error()))
		videoProxyError(c, http.StatusInternalServerError, "server_error", "Failed to retrieve channel information")
		return
	}

	var (
		baseURL     string
		proxy       string
		channelType int
		channelKey  string
	)
	if channel != nil {
		baseURL = channel.GetBaseURL()
		proxy = channel.GetSetting().Proxy
		channelType = channel.Type
		channelKey = channel.Key
	}
	if baseURL == "" {
		baseURL = "https://api.openai.com"
	}

	var videoURL string
	client := service.GetSSRFProtectedHTTPClient()
	if proxy != "" {
		// 渠道代理路径的连接由代理侧建立，无法做拨号时逐 IP 校验，
		// 因此后面对 videoURL 保留请求前的一次性 SSRF 校验。
		client, err = service.GetHttpClientWithProxy(proxy)
		if err != nil {
			logger.LogError(c.Request.Context(), fmt.Sprintf("Failed to create proxy client for task %s: %s", taskID, err.Error()))
			videoProxyError(c, http.StatusInternalServerError, "server_error", "Failed to create proxy client")
			return
		}
	}

	ctx, cancel := context.WithTimeout(c.Request.Context(), 120*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "", nil)
	if err != nil {
		logger.LogError(c.Request.Context(), fmt.Sprintf("Failed to create request: %s", err.Error()))
		videoProxyError(c, http.StatusInternalServerError, "server_error", "Failed to create proxy request")
		return
	}
	if rng := strings.TrimSpace(c.GetHeader("Range")); rng != "" && !wantDownload {
		req.Header.Set("Range", rng)
	}

	switch channelType {
	case constant.ChannelTypeSD99:
		var needsAuth bool
		videoURL, needsAuth, err = sd99.DownloadURL(baseURL, task.GetUpstreamTaskID(), task.Data)
		if err != nil {
			videoProxyError(c, http.StatusBadGateway, "server_error", "Failed to resolve SD99 video URL")
			return
		}
		if needsAuth {
			if task.PrivateData.Key == "" {
				videoProxyError(c, http.StatusInternalServerError, "server_error", "API key not stored for task")
				return
			}
			req.Header.Set("Authorization", "Bearer "+task.PrivateData.Key)
		}
		// Keep the shared client's SSRF transport and redirect checks. Strip
		// credentials even on subdomain redirects, which Go otherwise permits.
		downloadClient := *client
		previousRedirect := client.CheckRedirect
		downloadClient.CheckRedirect = func(next *http.Request, via []*http.Request) error {
			if len(via) > 0 && (next.URL.Scheme != via[0].URL.Scheme || !strings.EqualFold(next.URL.Host, via[0].URL.Host)) {
				next.Header.Del("Authorization")
			}
			if proxy != "" {
				if err := service.ValidateSSRFProtectedFetchURL(next.URL.String()); err != nil {
					return err
				}
			}
			if previousRedirect != nil {
				return previousRedirect(next, via)
			}
			if len(via) >= 10 {
				return fmt.Errorf("too many SD99 download redirects")
			}
			return nil
		}
		client = &downloadClient
	case constant.ChannelTypeGemini:
		apiKey := task.PrivateData.Key
		if apiKey == "" {
			logger.LogError(c.Request.Context(), fmt.Sprintf("Missing stored API key for Gemini task %s", taskID))
			videoProxyError(c, http.StatusInternalServerError, "server_error", "API key not stored for task")
			return
		}
		videoURL, err = getGeminiVideoURL(channel, task, apiKey)
		if err != nil {
			logger.LogError(c.Request.Context(), fmt.Sprintf("Failed to resolve Gemini video URL for task %s: %s", taskID, err.Error()))
			videoProxyError(c, http.StatusBadGateway, "server_error", "Failed to resolve Gemini video URL")
			return
		}
		req.Header.Set("x-goog-api-key", apiKey)
	case constant.ChannelTypeVertexAi:
		videoURL, err = getVertexVideoURL(channel, task)
		if err != nil {
			logger.LogError(c.Request.Context(), fmt.Sprintf("Failed to resolve Vertex video URL for task %s: %s", taskID, err.Error()))
			videoProxyError(c, http.StatusBadGateway, "server_error", "Failed to resolve Vertex video URL")
			return
		}
	case constant.ChannelTypeOpenAI, constant.ChannelTypeSora:
		videoURL = fmt.Sprintf("%s/v1/videos/%s/content", baseURL, task.GetUpstreamTaskID())
		req.Header.Set("Authorization", "Bearer "+channelKey)
	default:
		// Video URL is stored in PrivateData.ResultURL (fallback to FailReason for old data)
		videoURL = task.GetResultURL()
	}

	videoURL = strings.TrimSpace(videoURL)
	if videoURL == "" || isSelfProxyMediaURL(videoURL, taskID) {
		logger.LogError(c.Request.Context(), fmt.Sprintf("Video URL is empty for task %s", taskID))
		videoProxyError(c, http.StatusBadGateway, "server_error", "Failed to fetch video content")
		return
	}

	if strings.HasPrefix(videoURL, "data:") {
		if err := writeTaskMediaDataURL(c, videoURL, taskID, "video", 0, wantDownload); err != nil {
			logger.LogError(c.Request.Context(), fmt.Sprintf("Failed to decode video data URL for task %s: %s", taskID, err.Error()))
			videoProxyError(c, http.StatusBadGateway, "server_error", "Failed to fetch video content")
		}
		return
	}

	var validateErr error
	if proxy == "" {
		validateErr = service.ValidateSSRFProtectedFetchURL(videoURL)
	} else {
		fetchSetting := system_setting.GetFetchSetting()
		validateErr = common.ValidateURLWithFetchSetting(videoURL, fetchSetting.EnableSSRFProtection, fetchSetting.AllowPrivateIp, fetchSetting.DomainFilterMode, fetchSetting.IpFilterMode, fetchSetting.DomainList, fetchSetting.IpList, fetchSetting.AllowedPorts, fetchSetting.ApplyIPFilterForDomain)
	}
	if validateErr != nil {
		logger.LogError(c.Request.Context(), fmt.Sprintf("Video URL blocked for task %s: %v", taskID, validateErr))
		videoProxyError(c, http.StatusForbidden, "server_error", fmt.Sprintf("request blocked: %v", validateErr))
		return
	}

	req.URL, err = url.Parse(videoURL)
	if err != nil {
		logger.LogError(c.Request.Context(), fmt.Sprintf("Failed to parse URL %s: %s", videoURL, err.Error()))
		videoProxyError(c, http.StatusInternalServerError, "server_error", "Failed to create proxy request")
		return
	}

	resp, err := client.Do(req)
	if err != nil {
		logger.LogError(c.Request.Context(), fmt.Sprintf("Failed to fetch video from %s: %s", videoURL, err.Error()))
		videoProxyError(c, http.StatusBadGateway, "server_error", "Failed to fetch video content")
		return
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusPartialContent {
		logger.LogError(c.Request.Context(), fmt.Sprintf("Upstream returned status %d for %s", resp.StatusCode, videoURL))
		videoProxyError(c, http.StatusBadGateway, "server_error",
			fmt.Sprintf("Upstream service returned status %d", resp.StatusCode))
		return
	}

	var videoBody io.Reader = resp.Body
	if channelType == constant.ChannelTypeSD99 && resp.StatusCode == http.StatusOK {
		reader := bufio.NewReader(resp.Body)
		prefix, peekErr := reader.Peek(512)
		contentType := strings.ToLower(resp.Header.Get("Content-Type"))
		sniffed := http.DetectContentType(prefix)
		// Go's sniffer only recognizes some MP4 brands. ISO BMFF / MOV files
		// can have a valid ftyp box without an mp4-branded compatible entry.
		isVideo := strings.HasPrefix(sniffed, "video/") || (len(prefix) >= 12 && string(prefix[4:8]) == "ftyp")
		if (peekErr != nil && peekErr != io.EOF && peekErr != bufio.ErrBufferFull) || len(prefix) == 0 ||
			strings.Contains(contentType, "json") || strings.Contains(contentType, "html") ||
			!isVideo {
			videoProxyError(c, http.StatusBadGateway, "server_error", "SD99 returned invalid or empty video content")
			return
		}
		videoBody = reader
	}

	copySafeMediaResponseHeaders(c, resp.Header, videoURL, "video", taskID, 0, wantDownload)
	c.Writer.Header().Set("Cache-Control", "private, max-age=86400")
	c.Writer.WriteHeader(resp.StatusCode)
	if _, err = io.Copy(c.Writer, videoBody); err != nil {
		logger.LogError(c.Request.Context(), fmt.Sprintf("Failed to stream video content: %s", err.Error()))
	}
}
