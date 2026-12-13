package controller

import (
	"context"
	"errors"
	"slices"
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
	results, err := model.RecentPelicanResults()
	if err != nil {
		common.ApiErrorMsg(c, "Unable to load test results")
		return
	}
	c.Header("Cache-Control", "public, max-age=30")
	common.ApiSuccess(c, results)
}

func GetPelicanSchedule(c *gin.Context) {
	config, err := model.LoadPelicanSchedule()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	targets, err := model.PelicanTargets()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	latest, err := model.GetLatestSystemTask(model.SystemTaskTypePelican)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	data := gin.H{"schedule": config, "targets": targets}
	if latest != nil {
		data["status"] = latest.Status
		data["updated_at"] = latest.UpdatedAt
		data["error"] = latest.Error
	}
	common.ApiSuccess(c, data)
}

func UpdatePelicanSchedule(c *gin.Context) {
	var config model.PelicanSchedule
	if err := common.DecodeJson(c.Request.Body, &config); err != nil {
		common.ApiErrorMsg(c, "Invalid schedule")
		return
	}
	config.Model = strings.TrimSpace(config.Model)
	config.Group = strings.TrimSpace(config.Group)
	if config.Minutes < 1 || config.Minutes > 10080 || (config.Enabled && (!config.Valid() || !slices.Contains(model.GetGroupEnabledModels(config.Group), config.Model))) {
		common.ApiErrorMsg(c, "Select an available group and model and an interval of 1 to 10080 minutes")
		return
	}
	previous, err := model.LoadPelicanSchedule()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	raw, err := common.Marshal(config)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if err = model.UpdateOption(model.PelicanScheduleKey, string(raw)); err != nil {
		common.ApiError(c, err)
		return
	}
	if config.Enabled && (!previous.Enabled || previous.Group != config.Group || previous.Model != config.Model) {
		if _, _, err := service.EnqueueSystemTask(model.SystemTaskTypePelican, nil); err != nil {
			common.ApiError(c, err)
			return
		}
	}
	common.ApiSuccess(c, config)
}

type pelicanTestHandler struct{}

func (pelicanTestHandler) Type() string            { return model.SystemTaskTypePelican }
func (pelicanTestHandler) Enabled() bool           { return model.CurrentPelicanSchedule().Enabled }
func (pelicanTestHandler) Interval() time.Duration { return model.CurrentPelicanSchedule().Interval() }
func (pelicanTestHandler) NewPayload() any         { return nil }
func (pelicanTestHandler) Run(ctx context.Context, task *model.SystemTask, runnerID string) {
	ctx, cancel := context.WithTimeout(ctx, 4*time.Minute)
	defer cancel()
	config, err := model.LoadPelicanSchedule()
	if err != nil {
		finishSystemTaskHandler(task, runnerID, model.SystemTaskStatusFailed, nil, err)
		return
	}
	if !config.Enabled {
		finishSystemTaskHandler(task, runnerID, model.SystemTaskStatusSucceeded, nil, nil)
		return
	}
	result, err := runPelicanTest(ctx, config)
	current, loadErr := model.LoadPelicanSchedule()
	if loadErr != nil {
		finishSystemTaskHandler(task, runnerID, model.SystemTaskStatusFailed, nil, loadErr)
		return
	}
	if !current.Enabled || current.Group != config.Group || current.Model != config.Model {
		// A save during generation coalesced into this active task. Discard
		// the stale artwork, then queue the replacement after releasing it.
		finishSystemTaskHandler(task, runnerID, model.SystemTaskStatusSucceeded, nil, nil)
		if current.Enabled {
			if _, _, err := service.EnqueueSystemTask(model.SystemTaskTypePelican, nil); err != nil {
				common.SysError("cannot enqueue updated pelican test: " + err.Error())
			}
		}
		return
	}
	if err != nil {
		finishSystemTaskHandler(task, runnerID, model.SystemTaskStatusFailed, nil, err)
		return
	}
	finishSystemTaskHandler(task, runnerID, model.SystemTaskStatusSucceeded, result, nil)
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
	stream := shouldUseStreamForAutomaticChannelTest(channel)
	limit := uint(8192)
	chat := &dto.GeneralOpenAIRequest{Model: config.Model, Messages: []dto.Message{{Role: "user", Content: service.PelicanPrompt}}, MaxTokens: &limit}
	if dto.IsOpenAIReasoningOModel(config.Model) {
		chat.MaxTokens = nil
		chat.MaxCompletionTokens = &limit
	}
	var request dto.Request = chat
	if channel.Type == constant.ChannelTypeCodex || strings.Contains(strings.ToLower(config.Model), "codex") {
		endpoint = constant.EndpointTypeOpenAIResponse
		input, err := common.Marshal(chat.Messages)
		if err != nil {
			return nil, err
		}
		request = &dto.OpenAIResponsesRequest{Model: config.Model, Input: input, Stream: &stream, MaxOutputTokens: &limit}
	}
	started := time.Now()
	test := runChannelTest(ctx, channel, userID, config.Model, string(endpoint), stream, config.Group, request)
	elapsed := time.Since(started)
	if test.localErr != nil || test.newAPIError != nil {
		return nil, errors.New("channel test failed; check model pricing and upstream availability")
	}
	html, err := service.PelicanHTML(test.responseBody)
	if err != nil {
		return nil, err
	}
	return &model.PelicanResult{Group: config.Group, Model: config.Model, HTML: html, DurationMS: elapsed.Milliseconds()}, nil
}
