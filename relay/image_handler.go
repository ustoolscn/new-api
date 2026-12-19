package relay

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/model_setting"
	"github.com/QuantumNous/new-api/types"

	"github.com/gin-gonic/gin"
	"github.com/tidwall/gjson"
)

const imageJSONHeartbeatInterval = 15 * time.Second
const maxImageResponseSniffBytes = 64 * 1024

// imageURLCaptureWriter transparently passes through every byte written to the
// client while buffering up to maxImageResponseSniffBytes so synchronous image
// generation results with HTTP URLs can be recorded in Task Logs.
type imageURLCaptureWriter struct {
	gin.ResponseWriter
	buf bytes.Buffer
}

func (w *imageURLCaptureWriter) Write(p []byte) (int, error) {
	if remaining := maxImageResponseSniffBytes - w.buf.Len(); remaining > 0 && len(p) > 0 {
		if len(p) > remaining {
			w.buf.Write(p[:remaining])
		} else {
			w.buf.Write(p)
		}
	}
	return w.ResponseWriter.Write(p)
}

func (w *imageURLCaptureWriter) WriteString(s string) (int, error) {
	if remaining := maxImageResponseSniffBytes - w.buf.Len(); remaining > 0 && len(s) > 0 {
		if len(s) > remaining {
			w.buf.WriteString(s[:remaining])
		} else {
			w.buf.WriteString(s)
		}
	}
	return w.ResponseWriter.WriteString(s)
}

func extractHTTPImageURLs(raw []byte) []string {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || trimmed[0] != '{' {
		return nil
	}
	dataArr := gjson.GetBytes(trimmed, "data")
	if !dataArr.IsArray() {
		return nil
	}
	urls := make([]string, 0, 4)
	dataArr.ForEach(func(_, item gjson.Result) bool {
		u := strings.TrimSpace(item.Get("url").String())
		if strings.HasPrefix(u, "https://") || strings.HasPrefix(u, "http://") {
			urls = append(urls, u)
		}
		return len(urls) < 8
	})
	return urls
}

func recordImageGenerationTask(c *gin.Context, info *relaycommon.RelayInfo, prompt string, urls []string) {
	if len(urls) == 0 || info == nil {
		return
	}
	now := time.Now().Unix()
	submitTime := info.StartTime.Unix()
	if submitTime <= 0 {
		submitTime = now
	}
	taskID := c.GetString(common.RequestIdKey)
	if taskID == "" {
		taskID = fmt.Sprintf("img_%d_%d", info.UserId, time.Now().UnixNano())
	}
	mediaItems := make([]map[string]string, 0, len(urls))
	for _, u := range urls {
		mediaItems = append(mediaItems, map[string]string{"image_url": u})
	}
	dataBytes, _ := common.Marshal(mediaItems)
	task := model.InitTask("image", info)
	task.TaskID = taskID
	task.Action = "IMAGE_GENERATE"
	task.Status = model.TaskStatusSuccess
	task.Progress = "100%"
	task.SubmitTime = submitTime
	task.StartTime = submitTime
	task.FinishTime = now
	task.FailReason = urls[0]
	task.Properties.Input = prompt
	if len(dataBytes) > 0 {
		task.Data = dataBytes
	}
	if err := task.Insert(); err != nil {
		logger.LogWarn(c, fmt.Sprintf("failed to record image generation task: %v", err))
	}
}

type imageHeartbeatReadCloser struct {
	io.ReadCloser
	stop context.CancelFunc
	once sync.Once
}

func (r *imageHeartbeatReadCloser) Read(p []byte) (int, error) {
	n, err := r.ReadCloser.Read(p)
	if err != nil {
		r.once.Do(r.stop)
	}
	return n, err
}

func (r *imageHeartbeatReadCloser) Close() error {
	r.once.Do(r.stop)
	return r.ReadCloser.Close()
}

func startImageJSONHeartbeat(c *gin.Context, info *relaycommon.RelayInfo, interval time.Duration, cancelUpstream context.CancelFunc) context.CancelFunc {
	if c == nil || c.Request == nil || info == nil || info.IsStream {
		return func() {}
	}
	path := c.Request.URL.Path
	if path != "/v1/images/generations" && path != "/v1/images/edits" {
		return func() {}
	}
	if interval <= 0 {
		interval = imageJSONHeartbeatInterval
	}

	heartbeatCtx, cancel := context.WithCancel(c.Request.Context())
	done := make(chan struct{})
	var stopOnce sync.Once
	go func() {
		defer close(done)
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for {
			select {
			case <-ticker.C:
				c.Header("Content-Type", "application/json; charset=utf-8")
				c.Header("Cache-Control", "no-cache")
				c.Header("X-Accel-Buffering", "no")
				if _, err := c.Writer.Write([]byte("\n")); err != nil {
					cancelUpstream()
					return
				}
				if err := helper.FlushWriter(c); err != nil {
					cancelUpstream()
					return
				}
			case <-heartbeatCtx.Done():
				return
			}
		}
	}()

	return func() {
		stopOnce.Do(func() {
			cancel()
			<-done
		})
	}
}

func ImageHelper(c *gin.Context, info *relaycommon.RelayInfo) (newAPIError *types.NewAPIError) {
	info.InitChannelMeta(c)

	imageReq, ok := info.Request.(*dto.ImageRequest)
	if !ok {
		return types.NewErrorWithStatusCode(fmt.Errorf("invalid request type, expected dto.ImageRequest, got %T", info.Request), types.ErrorCodeInvalidRequest, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
	}

	request, err := common.DeepCopy(imageReq)
	if err != nil {
		return types.NewError(fmt.Errorf("failed to copy request to ImageRequest: %w", err), types.ErrorCodeInvalidRequest, types.ErrOptionWithSkipRetry())
	}
	// Extra and Files are intentionally excluded from ImageRequest JSON output,
	// so the JSON-based DeepCopy cannot preserve them. Adaptors still need the
	// parsed vendor fields and multipart file metadata for request conversion.
	request.Extra = imageReq.Extra
	request.Files = imageReq.Files

	err = helper.ModelMappedHelper(c, info, request)
	if err != nil {
		return types.NewError(err, types.ErrorCodeChannelModelMappedError, types.ErrOptionWithSkipRetry())
	}

	adaptor := GetAdaptor(info.ApiType)
	if adaptor == nil {
		return types.NewError(fmt.Errorf("invalid api type: %d", info.ApiType), types.ErrorCodeInvalidApiType, types.ErrOptionWithSkipRetry())
	}
	adaptor.Init(info)

	var requestBody io.Reader

	if model_setting.GetGlobalSettings().PassThroughRequestEnabled || info.ChannelSetting.PassThroughBodyEnabled {
		storage, err := common.GetBodyStorage(c)
		if err != nil {
			return types.NewErrorWithStatusCode(err, types.ErrorCodeReadRequestBodyFailed, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
		}
		requestBody = common.ReaderOnly(storage)
	} else {
		convertedRequest, err := adaptor.ConvertImageRequest(c, info, *request)
		if err != nil {
			return types.NewError(err, types.ErrorCodeConvertRequestFailed)
		}
		relaycommon.AppendRequestConversionFromRequest(info, convertedRequest)

		switch convertedRequest.(type) {
		case *bytes.Buffer:
			requestBody = convertedRequest.(io.Reader)
		default:
			jsonData, err := common.Marshal(convertedRequest)
			if err != nil {
				return types.NewError(err, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
			}

			// apply param override
			if len(info.ParamOverride) > 0 {
				jsonData, err = relaycommon.ApplyParamOverrideWithRelayInfo(jsonData, info)
				if err != nil {
					return newAPIErrorFromParamOverride(err)
				}
			}

			logger.LogDebug(c, "image request body: %s", jsonData)
			body, size, closer, err := relaycommon.NewOutboundJSONBody(jsonData)
			if err != nil {
				return types.NewError(err, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
			}
			defer closer.Close()
			jsonData = nil
			info.UpstreamRequestBodySize = size
			requestBody = body
		}
	}

	statusCodeMappingStr := c.GetString("status_code_mapping")

	requestCtx, cancelUpstream := context.WithCancel(c.Request.Context())
	c.Request = c.Request.WithContext(requestCtx)
	defer cancelUpstream()
	stopHeartbeat := startImageJSONHeartbeat(c, info, imageJSONHeartbeatInterval, cancelUpstream)
	defer stopHeartbeat()
	resp, err := adaptor.DoRequest(c, info, requestBody)
	if err != nil {
		return types.NewOpenAIError(err, types.ErrorCodeDoRequestFailed, http.StatusInternalServerError)
	}
	var httpResp *http.Response
	if resp != nil {
		httpResp = resp.(*http.Response)
		if httpResp.Body != nil {
			httpResp.Body = &imageHeartbeatReadCloser{ReadCloser: httpResp.Body, stop: stopHeartbeat}
		}
		info.IsStream = info.IsStream || strings.HasPrefix(httpResp.Header.Get("Content-Type"), "text/event-stream")
		if httpResp.StatusCode != http.StatusOK {
			if httpResp.StatusCode == http.StatusCreated && info.ApiType == constant.APITypeReplicate {
				// replicate channel returns 201 Created when using Prefer: wait, treat it as success.
				httpResp.StatusCode = http.StatusOK
			} else {
				newAPIError = service.RelayErrorHandler(c.Request.Context(), httpResp, false)
				// reset status code 重置状态码
				service.ResetStatusCode(newAPIError, statusCodeMappingStr)
				return newAPIError
			}
		}
	}

	var captureWriter *imageURLCaptureWriter
	if c != nil && c.Writer != nil && !info.IsStream {
		captureWriter = &imageURLCaptureWriter{ResponseWriter: c.Writer}
		c.Writer = captureWriter
		defer func() {
			c.Writer = captureWriter.ResponseWriter
		}()
	}

	usage, newAPIError := adaptor.DoResponse(c, httpResp, info)
	if newAPIError != nil {
		// reset status code 重置状态码
		service.ResetStatusCode(newAPIError, statusCodeMappingStr)
		return newAPIError
	}

	if captureWriter != nil {
		if urls := extractHTTPImageURLs(captureWriter.buf.Bytes()); len(urls) > 0 {
			recordImageGenerationTask(c, info, request.Prompt, urls)
		}
	}

	imageN := uint(1)
	if request.N != nil {
		imageN = *request.N
	}

	if usage.(*dto.Usage).TotalTokens == 0 {
		usage.(*dto.Usage).TotalTokens = 1
	}
	if usage.(*dto.Usage).PromptTokens == 0 {
		usage.(*dto.Usage).PromptTokens = 1
	}

	quality := request.Quality
	if quality == "" {
		quality = "standard"
	}

	var logContent []string

	if len(request.Size) > 0 {
		logContent = append(logContent, fmt.Sprintf("大小 %s", request.Size))
	}
	if len(quality) > 0 {
		logContent = append(logContent, fmt.Sprintf("品质 %s", quality))
	}
	if imageN > 0 {
		logContent = append(logContent, fmt.Sprintf("生成数量 %d", imageN))
	}

	service.PostTextConsumeQuota(c, info, usage.(*dto.Usage), logContent)
	return nil
}
