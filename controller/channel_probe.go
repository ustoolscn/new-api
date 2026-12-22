package controller

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/service/authz"
	"github.com/gin-gonic/gin"
)

func GetChannelProbeSettings(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "Invalid channel id"})
		return
	}
	snapshot, err := model.GetChannelProbeSettings(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, snapshot)
}

// TestChannelBalanceSource uses the proposed source and currency, but only
// the channel's stored endpoint and credentials. Never claim a poll, update
// a routing snapshot, send alerts or save settings during a preview.
func TestChannelBalanceSource(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	id, err := strconv.Atoi(c.Param("id"))
	var req struct {
		Source   string `json:"balance_source"`
		Currency string `json:"balance_currency"`
	}
	if err != nil || id <= 0 || c.ShouldBindJSON(&req) != nil ||
		req.Source == "" || !model.ValidBalanceSource(req.Source) ||
		(req.Currency != "USD" && req.Currency != "CNY") {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "Invalid balance test settings"})
		return
	}
	select {
	case balanceSlots <- struct{}{}:
		defer func() { <-balanceSlots }()
	default:
		common.ApiSuccess(c, gin.H{"available": false, "reason": "busy"})
		return
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 20*time.Second)
	defer cancel()
	amount, unit, err := channelRouteBalance(ctx, id, req.Source)
	if err != nil {
		result := gin.H{"available": false, "reason": "unavailable"}
		var failure *balanceReadError
		if errors.As(err, &failure) {
			result["reason"] = failure.reason
			if failure.status != 0 {
				result["http_status"] = failure.status
			}
		}
		if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			result["reason"] = "timeout"
		}
		common.ApiSuccess(c, result)
		return
	}
	rule := model.RouteRule{BalanceSource: req.Source, BalanceCurrency: req.Currency}
	common.ApiSuccess(c, gin.H{
		"available": true, "unit": unit, "amount": amount,
		"currency": req.Currency, "amount_usd": rule.BalanceUSD(amount),
	})
}

func SaveChannelProbeSettings(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "Invalid channel id"})
		return
	}
	var req model.ChannelProbeUpdateRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "Invalid probe settings payload"})
		return
	}
	operate := authz.Can(c.GetInt("id"), c.GetInt("role"), authz.ChannelOperate)
	if err := model.SaveChannelProbeSettings(id, req, operate); err != nil {
		if errors.Is(err, model.ErrRouteOperate) {
			c.JSON(http.StatusForbidden, gin.H{"success": false, "message": err.Error()})
			return
		}
		common.ApiError(c, err)
		return
	}
	if _, err := model.RefreshRoutes(); err != nil {
		common.SysError("refresh routes after channel probe update: " + err.Error())
	}
	snapshot, err := model.GetChannelProbeSettings(id)
	if err != nil {
		common.ApiSuccess(c, nil)
		return
	}
	common.ApiSuccess(c, snapshot)
}

func GetIQQuestionBank(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	items, err := model.GetIQQuestionBank()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"items": items})
}

type saveIQQuestionBankRequest struct {
	Items []model.IQQuestionItem `json:"items"`
}

func SaveIQQuestionBank(c *gin.Context) {
	var req saveIQQuestionBankRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "Invalid question bank payload"})
		return
	}
	saved, err := model.SaveIQQuestionBank(req.Items)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": err.Error()})
		return
	}
	common.ApiSuccess(c, gin.H{"items": saved})
}

type ChannelIQTestRequest struct {
	ChannelID int    `json:"channel_id"`
	Group     string `json:"group"`
	Model     string `json:"model"`
	Question  string `json:"question"`
	Keywords  string `json:"keywords"`
}

type ChannelIQTestResponse struct {
	Passed          bool     `json:"passed"`
	Verdict         string   `json:"verdict"`
	Reply           string   `json:"reply"`
	MatchedKeyword  string   `json:"matched_keyword,omitempty"`
	MatchedKeywords []string `json:"matched_keywords"`
	MissingKeywords []string `json:"missing_keywords"`
	Keywords        []string `json:"keywords"`
	ChannelID       int      `json:"channel_id"`
	ChannelName     string   `json:"channel_name"`
	Group           string   `json:"group"`
	Model           string   `json:"model"`
	TTFTMS          int64    `json:"ttft_ms"`
	DurationMS      int64    `json:"duration_ms"`
	Error           string   `json:"error,omitempty"`
}

// EvaluateIQKeywords mirrors iqVerdict matching (any keyword matches case-insensitively)
// while returning full matched/missing breakdown without truncating the visible reply.
func EvaluateIQKeywords(reply, keywordsRaw string) (passed bool, verdict string, matchedKeyword string, matched []string, missing []string, all []string) {
	matched = []string{}
	missing = []string{}
	all = []string{}
	for _, word := range strings.FieldsFunc(keywordsRaw, func(r rune) bool {
		return r == ',' || r == '，' || r == '\n'
	}) {
		if w := strings.TrimSpace(word); w != "" {
			all = append(all, w)
		}
	}
	trimmed := strings.ToLower(strings.TrimSpace(reply))
	if trimmed == "" {
		return false, "empty", "", matched, all, all
	}
	if len(all) == 0 {
		return true, "pass", "", matched, missing, all
	}
	for _, w := range all {
		if strings.Contains(trimmed, strings.ToLower(w)) {
			matched = append(matched, w)
			if matchedKeyword == "" {
				matchedKeyword = w
			}
		} else {
			missing = append(missing, w)
		}
	}
	if len(matched) > 0 {
		return true, "pass", matchedKeyword, matched, missing, all
	}
	return false, "fail", "", matched, missing, all
}

func resolveChannelForIQTest(channelID int, group, modelName string) (*model.Channel, string, error) {
	if channelID > 0 {
		ch, err := model.GetChannelById(channelID, true)
		if err != nil {
			return nil, "", fmt.Errorf("channel #%d not found: %w", channelID, err)
		}
		usedGroup := strings.TrimSpace(group)
		if usedGroup == "" {
			if groups := ch.GetGroups(); len(groups) > 0 {
				usedGroup = groups[0]
			}
		}
		return ch, usedGroup, nil
	}
	group = strings.TrimSpace(group)
	if group == "" {
		return nil, "", errors.New("please specify a channel or group to test")
	}
	if ch, err := model.GetRandomSatisfiedChannel(group, modelName, 0, ""); err == nil && ch != nil {
		if full, fullErr := model.GetChannelById(ch.Id, true); fullErr == nil && full != nil {
			return full, group, nil
		}
		return ch, group, nil
	}
	// Fallback direct DB scan when channel cache has not been warmed
	var candidates []*model.Channel
	if err := model.DB.Where("status = ?", common.ChannelStatusEnabled).Order("priority desc, id asc").Find(&candidates).Error; err == nil {
		for _, ch := range candidates {
			hasGroup := false
			for _, g := range ch.GetGroups() {
				if g == group {
					hasGroup = true
					break
				}
			}
			if !hasGroup {
				continue
			}
			for _, m := range ch.GetModels() {
				if m == modelName {
					return ch, group, nil
				}
			}
		}
	}
	return nil, group, fmt.Errorf("no enabled channel in group %q supports model %q", group, modelName)
}

func TestChannelIQProbe(c *gin.Context) {
	var req ChannelIQTestRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "Invalid IQ test payload"})
		return
	}
	req.Model = strings.TrimSpace(req.Model)
	req.Question = strings.TrimSpace(req.Question)
	req.Keywords = strings.TrimSpace(req.Keywords)
	if req.Model == "" {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "Model is required"})
		return
	}
	if req.Question == "" {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "Question prompt is required"})
		return
	}
	if len(req.Question) > 4096 {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "Question exceeds 4096 characters"})
		return
	}

	ch, usedGroup, err := resolveChannelForIQTest(req.ChannelID, req.Group, req.Model)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": err.Error()})
		return
	}
	uid, err := resolveChannelTestUserID(c)
	if err != nil {
		common.ApiError(c, err)
		return
	}

	endpoint := constant.EndpointTypeOpenAI
	if ch.Type == constant.ChannelTypeCodex || strings.Contains(strings.ToLower(req.Model), "codex") {
		endpoint = constant.EndpointTypeOpenAIResponse
	}
	testReq, err := routeIQRequest(ch, req.Model, string(endpoint), req.Question)
	if err != nil {
		common.ApiError(c, err)
		return
	}

	ctx, cancel := context.WithTimeout(c.Request.Context(), 60*time.Second)
	defer cancel()
	start := time.Now()
	result := runChannelTest(ctx, ch, uid, req.Model, string(endpoint), true, usedGroup, testReq)
	durationMS := time.Since(start).Milliseconds()

	resp := ChannelIQTestResponse{
		ChannelID:       ch.Id,
		ChannelName:     ch.Name,
		Group:           usedGroup,
		Model:           req.Model,
		TTFTMS:          result.ttft,
		DurationMS:      durationMS,
		MatchedKeywords: []string{},
		MissingKeywords: []string{},
		Keywords:        []string{},
	}

	if ctx.Err() != nil {
		resp.Verdict = "error"
		resp.Error = ctx.Err().Error()
		common.ApiSuccess(c, resp)
		return
	}
	if result.probeError != nil {
		resp.Verdict = "error"
		resp.Error = result.probeError.Error()
		common.ApiSuccess(c, resp)
		return
	}
	if result.newAPIError != nil {
		resp.Verdict = "error"
		resp.Error = result.newAPIError.Error()
		common.ApiSuccess(c, resp)
		return
	}
	if result.localErr != nil {
		resp.Verdict = "error"
		resp.Error = result.localErr.Error()
		common.ApiSuccess(c, resp)
		return
	}

	reply := service.VisibleTestText(result.responseBody)
	passed, verdict, matchedKw, matchedList, missingList, allKeywords := EvaluateIQKeywords(reply, req.Keywords)
	resp.Passed = passed
	resp.Verdict = verdict
	resp.Reply = reply
	resp.MatchedKeyword = matchedKw
	resp.MatchedKeywords = matchedList
	resp.MissingKeywords = missingList
	resp.Keywords = allKeywords
	common.ApiSuccess(c, resp)
}
