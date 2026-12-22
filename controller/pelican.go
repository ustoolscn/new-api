package controller

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
)

func GetPelicanResults(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	if c.Query("view") == "index" {
		index, err := model.RecentPelicanIndex(nil)
		if err != nil {
			common.ApiErrorMsg(c, "Unable to load test results")
			return
		}
		common.ApiSuccess(c, index)
		return
	}
	results, err := model.RecentPelicanResults()
	if err != nil {
		common.ApiErrorMsg(c, "Unable to load test results")
		return
	}
	common.ApiSuccess(c, results)
}

func GetPelicanPage(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	group, ok := c.GetQuery("group")
	parts := strings.SplitN(c.Query("ids"), ",", model.PelicanPageSize+1)
	if !ok || group == "" || len(parts) > model.PelicanPageSize {
		common.ApiErrorMsg(c, "Invalid gallery page")
		return
	}
	ids := make([]int64, 0, len(parts))
	for _, part := range parts {
		id, err := strconv.ParseInt(part, 10, 64)
		if err != nil || id <= 0 {
			common.ApiErrorMsg(c, "Invalid gallery page")
			return
		}
		ids = append(ids, id)
	}
	results, err := model.PelicanPage(group, ids)
	if err != nil {
		common.ApiErrorMsg(c, "Unable to load test results")
		return
	}
	common.ApiSuccess(c, results)
}

func GetPelicanSchedule(c *gin.Context) {
	schedules, err := model.LoadPelicanSchedules()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	targets, err := model.PelicanTargets()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	latest, err := model.LatestPelicanJobs()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	rows := make([]gin.H, 0, len(schedules))
	for _, s := range schedules {
		if s.Prompt == "" {
			s.Prompt = service.PelicanPrompt
		}
		task := latest[model.PelicanJob{PelicanTarget: s.PelicanTarget}]
		manual := latest[model.PelicanJob{PelicanTarget: s.PelicanTarget, Manual: true}]
		if manual.ID > task.ID {
			task = manual
		}
		rows = append(rows, gin.H{"schedule": s, "status": task.Status, "updated_at": task.UpdatedAt, "error": task.Error})
	}
	common.ApiSuccess(c, gin.H{"tasks": rows, "targets": targets, "default_prompt": service.PelicanPrompt, "efforts": model.PelicanEfforts})
}

func UpdatePelicanSchedule(c *gin.Context) {
	var input struct {
		Schedules []model.PelicanSchedule `json:"schedules"`
	}
	if common.DecodeJson(c.Request.Body, &input) != nil || input.Schedules == nil {
		common.ApiErrorMsg(c, "Invalid schedule list")
		return
	}
	previous, err := model.LoadPelicanSchedules()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	targets, err := model.PelicanTargets()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	seen := map[model.PelicanTarget]bool{}
	for i := range input.Schedules {
		s := &input.Schedules[i]
		s.Model = strings.TrimSpace(s.Model)
		s.Group = strings.TrimSpace(s.Group)
		if s.ReasoningEffort == "" {
			s.ReasoningEffort = "default"
		}
		if strings.TrimSpace(s.Prompt) == "" {
			s.Prompt = service.PelicanPrompt
		}
		available := slices.Contains(targets[s.Group], s.Model)
		unchanged := slices.ContainsFunc(previous, func(old model.PelicanSchedule) bool {
			return old.PelicanTarget == s.PelicanTarget && (!s.Enabled || old.Enabled)
		})
		if !s.Valid() || seen[s.PelicanTarget] || (!available && !unchanged) {
			common.ApiErrorMsg(c, "Check the group, model, interval, prompt and reasoning effort. Each group/model pair must be unique.")
			return
		}
		seen[s.PelicanTarget] = true
	}
	raw, err := common.Marshal(input.Schedules)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if err = model.UpdateOption(model.PelicanScheduleKey, string(raw)); err != nil {
		common.ApiError(c, err)
		return
	}
	for _, s := range input.Schedules {
		if !s.Enabled || slices.ContainsFunc(previous, func(old model.PelicanSchedule) bool { return old.Enabled && old.PelicanTarget == s.PelicanTarget }) {
			continue
		}
		if err = service.EnqueuePelicanJob(model.PelicanJob{PelicanTarget: s.PelicanTarget}); err != nil {
			common.ApiError(c, err)
			return
		}
	}
	common.ApiSuccess(c, nil)
}

func RunPelicanNow(c *gin.Context) {
	var target model.PelicanTarget
	if common.DecodeJson(c.Request.Body, &target) != nil {
		common.ApiErrorMsg(c, "Invalid test target")
		return
	}
	schedules, err := model.LoadPelicanSchedules()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if !slices.ContainsFunc(schedules, func(s model.PelicanSchedule) bool { return s.PelicanTarget == target && s.Valid() }) || !slices.Contains(model.GetGroupEnabledModels(target.Group), target.Model) {
		common.ApiErrorMsg(c, "Select an available saved test")
		return
	}
	if err = service.EnqueuePelicanJob(model.PelicanJob{PelicanTarget: target, Manual: true}); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, nil)
}

func GetAdminPelicanResults(c *gin.Context) {
	before, _ := strconv.ParseInt(c.Query("before"), 10, 64)
	works, err := model.AdminPelicanResults(before)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"items": works[:min(len(works), 20)], "more": len(works) > 20})
}

func ModeratePelicanResult(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "Invalid result ID")
		return
	}
	if err = model.ModeratePelicanResult(id, c.Param("action")); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, nil)
}

type pelicanTestHandler struct{}

func (pelicanTestHandler) Type() string { return model.SystemTaskTypePelican }

func (pelicanTestHandler) ScheduleDue(now int64) error {
	schedules, err := model.LoadPelicanSchedules()
	if err != nil || len(schedules) == 0 {
		return err
	}
	latest, err := model.LatestPelicanJobs()
	if err != nil {
		return err
	}
	for _, s := range schedules {
		if !s.Enabled || !s.Valid() {
			continue
		}
		job := model.PelicanJob{PelicanTarget: s.PelicanTarget}
		last := latest[job]
		manual := latest[model.PelicanJob{PelicanTarget: s.PelicanTarget, Manual: true}]
		if last.ActiveKey != nil || manual.ActiveKey != nil || now-last.UpdatedAt < int64(s.Minutes)*60 {
			continue
		}
		if err = service.EnqueuePelicanJob(job); err != nil {
			return err
		}
	}
	return nil
}

func (pelicanTestHandler) Run(ctx context.Context, task *model.SystemTask, runnerID string) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Minute)
	defer cancel()
	var job model.PelicanJob
	if err := task.DecodePayload(&job); err != nil {
		finishSystemTaskHandler(task, runnerID, model.SystemTaskStatusFailed, nil, err)
		return
	}
	schedules, err := model.LoadPelicanSchedules()
	if err != nil {
		finishSystemTaskHandler(task, runnerID, model.SystemTaskStatusFailed, nil, err)
		return
	}
	for _, s := range schedules {
		if job.PelicanTarget != s.PelicanTarget || (!job.Manual && !s.Enabled) {
			continue
		}
		result, err := runPelicanTest(ctx, s)
		if err == nil {
			var current []model.PelicanSchedule
			current, err = model.LoadPelicanSchedules()
			if err == nil && !slices.ContainsFunc(current, func(item model.PelicanSchedule) bool {
				return item.PelicanTarget == s.PelicanTarget && (job.Manual || item.Enabled) && item.Prompt == s.Prompt && item.ReasoningEffort == s.ReasoningEffort
			}) {
				finishSystemTaskHandler(task, runnerID, model.SystemTaskStatusSucceeded, nil, nil)
				return
			}
		}
		if err != nil {
			finishSystemTaskHandler(task, runnerID, model.SystemTaskStatusFailed, nil, err)
			return
		}
		finishSystemTaskHandler(task, runnerID, model.SystemTaskStatusSucceeded, result, nil)
		return
	}
	finishSystemTaskHandler(task, runnerID, model.SystemTaskStatusSucceeded, nil, nil)
}

func runPelicanTest(ctx context.Context, config model.PelicanSchedule) (*model.PelicanResult, error) {
	if !config.Valid() {
		return nil, errors.New("invalid pelican schedule")
	}
	userID, err := resolveChannelTestUserID(nil)
	if err != nil {
		return nil, err
	}
	channel, err := model.GetRandomSatisfiedChannel(config.Group, config.Model, 0, "/v1/chat/completions")
	if err != nil || channel == nil {
		return nil, errors.New("no available channel for this group and model")
	}
	endpoint := constant.EndpointTypeOpenAI
	route := model.CurrentRoute(config.Group)
	reuse := route != nil && route.Rules[channel.Id].Model == config.Model
	// Always stream long-form HTML/SVG generations so reverse proxies (e.g.
	// Cloudflare's 100s origin read timeout -> HTTP 524) keep receiving SSE bytes.
	stream := true
	// Long illustrations often put the animation script after 10k+ tokens of
	// geometry. Leave room for the script and reasoning within the model cap.
	limit := uint(32768)
	if maxOutput := model.GetModelCapabilities(config.Model).MaxOutputTokens; maxOutput > 0 {
		limit = min(limit, uint(maxOutput))
	}
	prompt := config.Prompt
	if prompt == "" {
		prompt = service.PelicanPrompt
	}
	effort := config.ReasoningEffort
	if effort == "default" {
		effort = ""
	}
	messages := []dto.Message{{Role: "user", Content: prompt}}
	chat := &dto.GeneralOpenAIRequest{
		Stream: &stream, StreamOptions: &dto.StreamOptions{IncludeUsage: true},
		Model: config.Model, Messages: append([]dto.Message{{Role: "system", Content: service.IllustrationInstructions}}, messages...),
		ReasoningEffort: effort, MaxTokens: &limit,
	}
	if dto.IsOpenAIReasoningOModel(config.Model) {
		chat.MaxTokens = nil
		chat.MaxCompletionTokens = &limit
	}
	var request dto.Request = chat
	if channel.Type == constant.ChannelTypeCodex || strings.Contains(strings.ToLower(config.Model), "codex") {
		endpoint = constant.EndpointTypeOpenAIResponse
		input, err := common.Marshal(messages)
		if err != nil {
			return nil, err
		}
		instructions, err := common.Marshal(service.IllustrationInstructions)
		if err != nil {
			return nil, err
		}
		responses := &dto.OpenAIResponsesRequest{Instructions: instructions, Model: config.Model, Input: input, Stream: &stream, MaxOutputTokens: &limit}
		if effort != "" {
			responses.Reasoning = &dto.Reasoning{Effort: effort}
		}
		request = responses
	}
	started := time.Now()
	test := runChannelTest(ctx, channel, userID, config.Model, string(endpoint), stream, config.Group, request)
	elapsed := time.Since(started)
	// A gallery illustration can supply availability, never a keyword verdict.
	if reuse {
		if ok, count := probeOutcome(test, ctx.Err()); count {
			if err := route.ObserveIQ(channel.Id, ok, test.ttft, test.hasTTFT, ""); err != nil {
				common.SysError(err.Error())
			}
		}
	}
	if test.localErr != nil || test.newAPIError != nil || ctx.Err() != nil {
		return nil, formatPelicanTestError(channel, test, ctx.Err())
	}
	if !test.streamOK {
		return nil, errors.New("incomplete illustration stream")
	}
	html, err := service.PelicanHTML(test.responseBody)
	if err != nil {
		return nil, err
	}
	return &model.PelicanResult{Group: config.Group, Model: config.Model, HTML: html, ReasoningEffort: config.ReasoningEffort, DurationMS: elapsed.Milliseconds()}, nil
}

func formatPelicanTestError(channel *model.Channel, test testResult, ctxErr error) error {
	prefix := "channel test failed"
	if channel != nil {
		name := strings.TrimSpace(channel.Name)
		if name != "" {
			prefix = fmt.Sprintf("channel #%d (%s) failed", channel.Id, name)
		} else {
			prefix = fmt.Sprintf("channel #%d failed", channel.Id)
		}
	}

	var detail string
	switch {
	case test.probeError != nil:
		if test.probeError.StatusCode > 0 {
			detail = fmt.Sprintf("HTTP %d: %s", test.probeError.StatusCode, test.probeError.Error())
		} else {
			detail = test.probeError.Error()
		}
	case ctxErr != nil:
		detail = ctxErr.Error()
	case test.newAPIError != nil:
		if test.newAPIError.StatusCode > 0 {
			detail = fmt.Sprintf("HTTP %d: %s", test.newAPIError.StatusCode, test.newAPIError.Error())
		} else {
			detail = test.newAPIError.Error()
		}
	case test.localErr != nil:
		detail = test.localErr.Error()
	}

	if channel != nil && channel.Key != "" {
		for _, k := range channel.GetKeys() {
			if k = strings.TrimSpace(k); k != "" {
				detail = strings.ReplaceAll(detail, k, "***")
			}
		}
	}
	detail = strings.Join(strings.Fields(detail), " ")
	const maxDetailLen = 400
	if len(detail) > maxDetailLen {
		detail = detail[:maxDetailLen] + "..."
	}
	if detail == "" {
		return errors.New(prefix)
	}
	return fmt.Errorf("%s: %s", prefix, detail)
}
