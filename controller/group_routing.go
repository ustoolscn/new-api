package controller

import (
	"context"
	"fmt"
	"html"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/service/authz"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
)

func GetGroupRouting(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	if c.Query("overview") == "true" {
		rows, err := model.RouteOverview()
		if err != nil {
			common.ApiError(c, err)
			return
		}
		if err := model.AddRouteProfits(rows, time.Now()); err != nil {
			common.SysError("routing profit: " + err.Error())
		}
		common.ApiSuccess(c, rows)
		return
	}
	group := c.Query("group")
	if c.Query("samples") == "true" {
		var q struct {
			ChannelID int   `form:"channel_id"`
			From      int64 `form:"from"`
			Until     int64 `form:"until"`
			Before    int64 `form:"before"`
		}
		if err := c.ShouldBindQuery(&q); err != nil {
			common.ApiError(c, err)
			return
		}
		page, err := model.RouteSamples(group, q.ChannelID, q.From, q.Until, q.Before)
		if err != nil {
			common.ApiError(c, err)
			return
		}
		common.ApiSuccess(c, page)
		return
	}
	if c.Query("history") == "true" {
		events, err := model.FilteredRouteHistory(group, c.Query("health_only") == "true")
		if err != nil {
			common.ApiError(c, err)
			return
		}
		common.ApiSuccess(c, events)
		return
	}
	p, revision, members, err := model.RouteEditor(group)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	data := gin.H{"revision": revision, "group_ratio": ratio_setting.GetGroupRatio(group), "policy": p, "channels": members}
	if s := model.CurrentRoute(group); s != nil {
		health, err := s.DisplayMemberHealth(members)
		if err != nil {
			common.ApiError(c, err)
			return
		}
		data["health"] = health
		data["overall"] = s.Overall
		name := c.Query("model")
		levels := s.Preview(members, name)
		data["levels"] = levels
		if name != "" {
			health := make(map[int]model.RouteHealth, len(levels))
			for id := range levels {
				health[id] = s.ModelHealth(id, name)
			}
			data["model_health"] = health
		}
	} else {
		health, err := model.PassiveRouteHealth(group, p.Window, members)
		if err != nil {
			common.ApiError(c, err)
			return
		}
		data["health"] = health
	}
	common.ApiSuccess(c, data)
}

func SaveGroupRouting(c *gin.Context) {
	preserveChannel := c.Query("preserve_channel") == "true" || c.Query("preserve_channel") == "1"
	operate := authz.Can(c.GetInt("id"), c.GetInt("role"), authz.ChannelOperate)
	if raw, ok := c.GetQuery("channel_id"); ok {
		id, err := strconv.Atoi(raw)
		var req struct {
			Rule     model.RouteRule `json:"rule"`
			Revision string          `json:"revision"`
		}
		if err != nil || id <= 0 || c.ShouldBindJSON(&req) != nil || req.Rule.ID != id {
			c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "Invalid channel rule"})
			return
		}
		var saveErr error
		if preserveChannel {
			saveErr = model.SaveGroupRulePreservingChannel(c.Query("group"), req.Rule, req.Revision, operate)
		} else {
			saveErr = model.SaveGroupRule(c.Query("group"), req.Rule, req.Revision, operate)
		}
		if saveErr != nil {
			common.ApiError(c, saveErr)
			return
		}
	} else {
		var p model.RoutePolicy
		if err := c.ShouldBindJSON(&p); err != nil {
			common.ApiError(c, err)
			return
		}
		if !preserveChannel && p.Enabled && slices.ContainsFunc(p.Rules, func(r model.RouteRule) bool { return (p.Auto && r.Model != "") || r.BalanceSource != "" }) && !operate {
			c.JSON(http.StatusForbidden, gin.H{"success": false, "message": "Channel operation permission required for automatic recovery"})
			return
		}
		var expected *string
		if revision, ok := c.GetQuery("revision"); ok {
			expected = &revision
		}
		var saveErr error
		if preserveChannel {
			saveErr = model.SaveGroupPolicyPreservingChannels(c.Query("group"), p, expected, operate)
		} else {
			saveErr = model.SaveGroupPolicyAs(c.Query("group"), p, expected, operate)
		}
		if saveErr != nil {
			common.ApiError(c, saveErr)
			return
		}
	}
	if _, err := model.RefreshRoutes(); err != nil {
		common.SysError(err.Error())
	}
	common.ApiSuccess(c, nil)
}

func GetRouteStrategies(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	library, err := model.LoadRouteStrategies()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, library)
}

func SaveRouteStrategy(c *gin.Context) {
	var item model.RouteStrategy
	if err := c.ShouldBindJSON(&item); err != nil {
		common.ApiError(c, err)
		return
	}
	saved, err := model.SaveRouteStrategy(item)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if item.ID > 0 {
		if _, err := model.RefreshRoutes(); err != nil {
			common.SysError(err.Error())
		}
	}
	common.ApiSuccess(c, saved)
}

func DeleteRouteStrategy(c *gin.Context) {
	id, err := strconv.Atoi(c.Query("id"))
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if err := model.DeleteRouteStrategy(id, c.Query("revision")); err != nil {
		common.ApiError(c, err)
		return
	}
	if _, err := model.RefreshRoutes(); err != nil {
		common.SysError(err.Error())
	}
	common.ApiSuccess(c, nil)
}

func StartGroupRouting() {
	if common.IsMasterNode {
		if err := model.MigrateLegacyChannelProbeSettings(); err != nil {
			common.SysError("migrate legacy channel probe settings: " + err.Error())
		}
	}
	refreshGroupRouting()
	go func() {
		ticker := time.NewTicker(10 * time.Second)
		defer ticker.Stop()
		for range ticker.C {
			refreshGroupRouting()
		}
	}()
}

func refreshGroupRouting() {
	states, err := model.RefreshRoutes()
	if err != nil {
		common.SysError("group routing: " + err.Error())
		return
	}
	if !common.IsMasterNode {
		return
	}
	now := time.Now().Unix()
	if now%600 < 10 {
		if err := model.DB.Where("started < ?", now-86400).Delete(&model.RouteProbeLease{}).Error; err != nil {
			common.SysError(err.Error())
		}
		if err := model.DB.Where("stamp < ?", now-30*86400).Delete(&model.RouteSwitch{}).Error; err != nil {
			common.SysError(err.Error())
		}
		if err := model.DB.Where("stamp < ? AND (stamp < ? OR iq_verdict = ? OR iq_verdict IS NULL)", now-7200, now-model.RouteIQRetentionSeconds, "").Delete(&model.RouteDelta{}).Error; err != nil {
			common.SysError(err.Error())
		}
	}
	scheduleRouteBalances(states, now)
	for _, s := range states {
		var fallback []string
		var switches []model.RouteSwitch
		if s.Policy.Auto {
			fallback, switches, err = s.PublishRouteDecisionsDetailed(now)
			if err != nil {
				common.SysError("routing history: " + err.Error())
			}
		}
		var notableSwitches []model.RouteSwitch
		for _, sw := range switches {
			if sw.HealthRelated || sw.Reason == "restore" {
				notableSwitches = append(notableSwitches, sw)
			}
		}
		if len(fallback) > 0 {
			// Never suppress an all-failed alert because ordinary health mail
			// is disabled or another alert was recently sent.
			if s.NextFallbackAlert <= now && claimRouteAction(s, "next_fallback_alert", now, 1800) {
				go sendFallbackAlertDetailed(s, fallback, notableSwitches, now)
			}
		} else if s.Policy.Email && len(notableSwitches) > 0 {
			// A real route switch or recovery bypasses the 30m steady-state cooldown
			// after a 5-minute anti-flap guard so admins immediately know which channel took over.
			if claimRouteSwitchAlert(s, now) {
				go sendDetailedRouteAlert(s, "switch", nil, notableSwitches)
			}
		} else if s.Policy.Email && s.NextAlert <= now {
			hasAnomaly := s.Overall.Bad
			if !hasAnomaly {
				for _, r := range s.Policy.Rules {
					if h := s.Health[r.ID]; h.Bad && !h.BalanceLow {
						hasAnomaly = true
						break
					}
				}
			}
			if hasAnomaly && claimRouteAction(s, "next_alert", now, 1800) {
				go sendDetailedRouteAlert(s, "health", nil, nil)
			}
		}
	}
	scheduleChannelProbes(states, now)
}

func sendFallbackAlert(s *model.RouteState, models []string, now int64) {
	sendFallbackAlertDetailed(s, models, nil, now)
}

func sendFallbackAlertDetailed(s *model.RouteState, models []string, switches []model.RouteSwitch, now int64) {
	if sendDetailedRouteAlert(s, "fallback", models, switches) {
		return
	}
	// A missing mailbox or failed SMTP delivery must not consume the entire
	// cooldown. Only shorten our own lease, never one claimed by another node.
	err := model.DB.Model(&model.GroupRoute{}).
		Where("name = ? AND revision = ? AND next_fallback_alert = ?", s.Name, s.Revision, now+1800).
		Update("next_fallback_alert", now+60).Error
	if err != nil {
		common.SysError("group routing alert retry: " + err.Error())
	}
}

func claimRouteSwitchAlert(s *model.RouteState, now int64) bool {
	if model.DB == nil {
		return false
	}
	// Allow a genuine route switch email once at least 5 minutes have elapsed since the previous alert.
	res := model.DB.Model(&model.GroupRoute{}).
		Where("name = ? AND revision = ? AND next_alert <= ?", s.Name, s.Revision, now+1500).
		Update("next_alert", now+1800)
	if res.Error != nil {
		common.SysError(res.Error.Error())
		return false
	}
	return res.RowsAffected == 1
}

func fallbackAlertLines(s *model.RouteState, models []string) []string {
	lines := []string{fmt.Sprintf("以下模型的所有启用渠道均未达到健康门槛，已按分组手动设置的优先级和权重分流。<br>受影响的模型为 %s。", html.EscapeString(strings.Join(models, "、")))}
	for _, rule := range s.Policy.Rules {
		h := s.Health[rule.ID]
		if h.Bad {
			label := fmt.Sprintf("渠道 #%d（优先级 %d，权重 %d）", rule.ID, rule.Priority, rule.Weight)
			if h.BalanceLow {
				label += "（余额不足）"
			}
			lines = append(lines, healthLine(label, h))
		}
	}
	return lines
}

// Compare and update in the shared database so multiple masters cannot dispatch the same round.
func claimRouteAction(s *model.RouteState, column string, now, delay int64) bool {
	res := model.DB.Model(&model.GroupRoute{}).Where("name = ? AND revision = ? AND "+column+" <= ?", s.Name, s.Revision, now).Update(column, now+delay)
	if res.Error != nil {
		common.SysError(res.Error.Error())
		return false
	}
	return res.RowsAffected == 1
}

func healthLine(label string, h model.RouteHealth) string {
	latency := "无数据"
	if h.TTFT != nil {
		latency = fmt.Sprintf("%d ms", *h.TTFT)
	}
	if h.RecoveryPending {
		label += fmt.Sprintf("（待恢复，连续探测 %d/%d）", h.RecoveryCount, h.RecoveryRequired)
	}
	if h.SlowBad {
		label += fmt.Sprintf("（近 %d 分钟首字超过 %d ms 的请求 %d/%d，%.2f%%）", h.SlowWindow, h.SlowMS, h.SlowCount, h.SlowTimed, h.SlowRate)
	}
	if h.IQLatestBad {
		label += "（最近一次智商检测未通过）"
	} else if h.IQBad {
		label += fmt.Sprintf("（智商检测通过 %d/%d，%.2f%%，低于 %.2f%%）", h.IQPassed, h.IQCount, h.IQRate, h.IQSuccess)
	}
	timing := "首字响应分桶中位数 " + latency
	if h.TTFTSamples > 0 {
		timing = fmt.Sprintf("首字响应请求 P50 %s（%d 次有效计时，含探测）", latency, h.TTFTSamples)
	}
	if h.TotalMS != nil {
		if h.TTFT == nil {
			timing = ""
		} else {
			timing += "，"
		}
		timing += fmt.Sprintf("生图总耗时中位数 %d ms", *h.TotalMS)
	}
	return fmt.Sprintf("%s：成功率 %.2f%%，%s，本组用户请求 %d 次，跨组用户样本 %d 次，主动探测 %d 次", label, h.Rate, timing, h.Users, h.ChannelUsers, h.Probes)
}

func sendDetailedRouteAlert(s *model.RouteState, mode string, fallbackModels []string, switches []model.RouteSwitch) bool {
	root := model.GetRootUser()
	if root == nil || root.Email == "" {
		common.SysError("group routing: missing root email")
		return false
	}
	subject, body := buildRouteAlertEmail(s, mode, fallbackModels, switches)
	if err := common.SendEmail(subject, root.Email, body); err != nil {
		common.SysError("group routing email: " + err.Error())
		return false
	}
	return true
}

func sendRouteAlert(s *model.RouteState, details []string) bool {
	root := model.GetRootUser()
	if root == nil || root.Email == "" {
		common.SysError("group routing: missing root email")
		return false
	}
	body := common.WrapPlainEmailHTML(
		fmt.Sprintf("分组「%s」自动路由健康告警", s.Name),
		fmt.Sprintf("分组 %s 最近 %d 分钟出现波动。成功率下限 %.2f%%，首字响应上限 %d ms，生图总耗时中位数上限 %d ms。\n%s",
			s.Name, s.Policy.Window, s.Policy.Success, s.Policy.Latency, s.Policy.ImageLimit(), strings.Join(details, "\n")),
		common.EmailSeverityWarning,
	)
	if err := common.SendEmail(fmt.Sprintf("【路由告警】分组「%s」健康异常", s.Name), root.Email, body); err != nil {
		common.SysError("group routing email: " + err.Error())
		return false
	}
	return true
}

// Preserve the original upstream status before the channel test wraps it as a 500.
func probeOutcome(result testResult, ctxErr error) (success, count bool) {
	if ctxErr != nil {
		return false, ctxErr == context.DeadlineExceeded
	}
	err := result.probeError
	if err == nil {
		err = result.newAPIError
	}
	if err != nil {
		return false, service.IsUpstreamAvailabilityError(err)
	}
	if result.localErr != nil {
		return false, false
	}
	return result.hasTTFT && result.streamOK, true
}

var probeSlots = make(chan struct{}, 16)

var runningImageChannels sync.Map

// scheduleChannelProbes runs active health probes and IQ checks strictly from
// channel-owned settings (route_channel_costs), sharing collected samples across
// every group bound to the channel.
func scheduleChannelProbes(states []*model.RouteState, now int64) {
	configs, err := model.LoadChannelProbeSchedules(states)
	if err != nil {
		common.SysError("load channel probe schedules: " + err.Error())
		return
	}
	if len(configs) == 0 {
		return
	}
	uid, err := resolveChannelTestUserID(nil)
	if err != nil {
		common.SysError(err.Error())
		return
	}

	needsRecovery := map[int]bool{}
	allowDisabled := map[int]bool{}
	imageLimitMS := map[int]int{}
	for _, s := range states {
		for _, r := range s.Policy.Rules {
			if s.NeedsRecoveryProbe(r.ID) {
				needsRecovery[r.ID] = true
			}
			if s.Policy.Auto {
				allowDisabled[r.ID] = true
			}
			if r.Image {
				if lim := s.Policy.ImageLimit(); lim > imageLimitMS[r.ID] {
					imageLimitMS[r.ID] = lim
				}
			}
		}
	}

	for _, cfg := range configs {
		cfg := cfg
		canProbeDisabled := cfg.AutoRecover || allowDisabled[cfg.ChannelID]
		// 1) Channel IQ check (also records availability + TTFT for the same text model)
		ranIQ := false
		if cfg.HasActiveIQ() {
			timeout := 45 * time.Second
			release, claimErr := model.ClaimChannelProbe(cfg.ChannelID, cfg.ProbeModel, false, true, cfg.IQKey(), cfg.IQInterval, now, timeout)
			if claimErr != nil {
				common.SysError("claim channel IQ probe: " + claimErr.Error())
			} else if release != nil {
				ranIQ = true
				select {
				case probeSlots <- struct{}{}:
					go runScheduledChannelProbe(cfg, uid, true, timeout, canProbeDisabled, release)
				default:
					release()
				}
			}
		}
		// 2) Channel ordinary active probe (text or image)
		if ranIQ || !cfg.HasActiveProbe() {
			continue
		}
		if cfg.ProbeImage {
			if _, busy := runningImageChannels.LoadOrStore(cfg.ChannelID, true); busy {
				continue
			}
			lim := imageLimitMS[cfg.ChannelID]
			if lim <= 0 {
				lim = 120000
			}
			timeout := time.Duration(lim)*time.Millisecond + 30*time.Second
			release, claimErr := model.ClaimChannelProbe(cfg.ChannelID, cfg.ProbeModel, true, false, "", cfg.ProbeInterval, now, timeout)
			if claimErr != nil {
				runningImageChannels.Delete(cfg.ChannelID)
				common.SysError("claim channel image probe: " + claimErr.Error())
				continue
			}
			if release == nil {
				runningImageChannels.Delete(cfg.ChannelID)
				continue
			}
			select {
			case probeSlots <- struct{}{}:
				go func() {
					defer runningImageChannels.Delete(cfg.ChannelID)
					runScheduledChannelProbe(cfg, uid, false, timeout, canProbeDisabled, release)
				}()
			default:
				release()
				runningImageChannels.Delete(cfg.ChannelID)
			}
			continue
		}

		// Text active probe: skip when the channel already has live traffic or a fresh IQ probe,
		// unless a group is actively waiting for recovery probes.
		if !needsRecovery[cfg.ChannelID] {
			busy, actErr := model.HasChannelActivity(cfg.ChannelID, cfg.ProbeInterval, now)
			if actErr != nil {
				common.SysError(actErr.Error())
				continue
			}
			if busy {
				continue
			}
		}
		recentIQ, iqErr := model.HasRecentChannelIQ(cfg.ChannelID, cfg.ProbeModel, cfg.ProbeInterval, now)
		if iqErr != nil {
			common.SysError(iqErr.Error())
			continue
		}
		if recentIQ {
			continue
		}
		timeout := 45 * time.Second
		release, claimErr := model.ClaimChannelProbe(cfg.ChannelID, cfg.ProbeModel, false, false, "", cfg.ProbeInterval, now, timeout)
		if claimErr != nil {
			common.SysError("claim channel probe: " + claimErr.Error())
			continue
		}
		if release == nil {
			continue
		}
		select {
		case probeSlots <- struct{}{}:
			go runScheduledChannelProbe(cfg, uid, false, timeout, canProbeDisabled, release)
		default:
			release()
		}
	}
}

func runScheduledChannelProbe(cfg model.RouteChannelSettings, uid int, iq bool, timeout time.Duration, allowDisabled bool, release func()) {
	defer func() {
		release()
		<-probeSlots
		if recover() != nil {
			common.SysError(fmt.Sprintf("channel probe panic on channel #%d", cfg.ChannelID))
			model.ObserveChannelProbe(cfg.ChannelID, cfg.ProbeModel, cfg.ProbeImage, false, 0, false)
		}
	}()

	interval := cfg.ProbeInterval
	if iq {
		interval = cfg.IQInterval
	}
	target, usedGroup, err := model.ChannelProbeTarget(cfg.ChannelID, cfg.ProbeModel, interval, allowDisabled)
	if err != nil {
		common.SysError("channel probe target: " + err.Error())
		return
	}
	if target == nil {
		return
	}
	ch := target.Channel
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()

	endpoint := constant.EndpointTypeOpenAI
	if ch.Type == constant.ChannelTypeCodex || strings.Contains(strings.ToLower(cfg.ProbeModel), "codex") {
		endpoint = constant.EndpointTypeOpenAIResponse
	}
	var request dto.Request
	if iq {
		request, err = routeIQRequest(ch, cfg.ProbeModel, string(endpoint), cfg.IQQuestion)
		if err != nil {
			common.SysError(err.Error())
			return
		}
	}
	if cfg.ProbeImage {
		endpoint = constant.EndpointTypeImageGeneration
	}

	start := time.Now()
	result := runChannelTest(ctx, ch, uid, cfg.ProbeModel, string(endpoint), !cfg.ProbeImage, usedGroup, request)
	elapsed := time.Since(start).Milliseconds()

	var recoveredTarget *model.RouteProbe
	if cfg.ProbeImage {
		ok, count := imageProbeOutcome(result, ctx.Err())
		if count {
			model.ObserveChannelProbe(cfg.ChannelID, cfg.ProbeModel, true, ok, elapsed, ok)
		}
		if ch.Status != common.ChannelStatusEnabled && ok {
			target.MeasuredMS = elapsed
			recoveredTarget = target
		}
	} else if ok, count := probeOutcome(result, ctx.Err()); count {
		if iq {
			var verdict string
			detail := model.RouteSample{Duration: &elapsed}
			if ok {
				verdict, detail.IQReply = iqVerdict(result.responseBody, cfg.IQKeywords)
			}
			if err := model.ObserveChannelIQ(cfg.ChannelID, cfg.ProbeModel, cfg.IQQuestion, cfg.IQKeywords, ok, result.ttft, result.hasTTFT, verdict, detail); err != nil {
				common.SysError(err.Error())
				return
			}
		} else {
			model.ObserveChannelProbe(cfg.ChannelID, cfg.ProbeModel, false, ok, result.ttft, result.hasTTFT, model.RouteSample{Duration: &elapsed, Stream: true})
		}
		if ch.Status != common.ChannelStatusEnabled && ok {
			target.MeasuredMS = result.ttft
			recoveredTarget = target
		}
	}

	if recoveredTarget != nil {
		changed, rErr := model.RecoverChannelProbes(
			map[int]*model.RouteProbe{cfg.ChannelID: recoveredTarget},
			map[int]model.RouteChannelSettings{cfg.ChannelID: cfg},
		)
		if rErr != nil {
			common.SysError("channel probe recovery: " + rErr.Error())
		}
		if changed {
			model.InitChannelCache()
			service.ResetProxyClientCache()
		}
	}
}

func routeIQRequest(ch *model.Channel, name, endpoint, prompt string) (dto.Request, error) {
	req := buildTestRequest(name, endpoint, ch, true)
	limit := uint(1024)
	messages := []dto.Message{{Role: "user", Content: prompt}}
	switch r := req.(type) {
	case *dto.GeneralOpenAIRequest:
		r.Messages = messages
		r.MaxTokens = &limit
		if dto.IsOpenAIReasoningOModel(name) {
			r.MaxTokens = nil
			r.MaxCompletionTokens = &limit
		}
	case *dto.OpenAIResponsesRequest:
		input, err := common.Marshal(messages)
		if err != nil {
			return nil, err
		}
		r.Input = input
		r.MaxOutputTokens = &limit
	default:
		return nil, fmt.Errorf("unsupported IQ endpoint")
	}
	return req, nil
}

func iqVerdict(body []byte, keywords string) (string, *model.RouteIQReply) {
	visible := service.VisibleTestText(body)
	reply := &model.RouteIQReply{Text: visible, Keywords: keywords}
	// Grade the whole reply even if the upstream ignored the token limit.
	// Bound the stored copy for MySQL TEXT, including JSON escaping.
	const maxReply = 8 << 10
	if len(visible) > maxReply {
		end := maxReply
		for end > 0 && !utf8.RuneStart(visible[end]) {
			end--
		}
		reply.Text, reply.Truncated = visible[:end], true
	}
	text := strings.ToLower(strings.TrimSpace(visible))
	if text == "" {
		return "empty", reply
	}
	for _, word := range strings.FieldsFunc(keywords, func(r rune) bool { return r == ',' || r == '，' || r == '\n' }) {
		if word = strings.TrimSpace(word); word != "" && strings.Contains(text, strings.ToLower(word)) {
			reply.Matched = word
			return "pass", reply
		}
	}
	return "fail", reply
}
