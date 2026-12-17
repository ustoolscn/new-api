package controller

import (
	"context"
	"fmt"
	"html"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
)

func GetGroupRouting(c *gin.Context) {
	if c.Query("overview") == "true" {
		rows, err := model.RouteOverview()
		if err != nil {
			common.ApiError(c, err)
			return
		}
		common.ApiSuccess(c, rows)
		return
	}
	group := c.Query("group")
	if c.Query("history") == "true" {
		events, err := model.RouteHistory(group)
		if err != nil {
			common.ApiError(c, err)
			return
		}
		common.ApiSuccess(c, events)
		return
	}
	p, err := model.LoadGroupPolicy(group)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	members, err := model.RouteMembers(group)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	data := gin.H{"group_ratio": ratio_setting.GetGroupRatio(group), "policy": p, "channels": members}
	if s := model.CurrentRoute(group); s != nil {
		data["health"] = s.Health
		data["overall"] = s.Overall
		data["levels"] = s.Preview(members, c.Query("model"))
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
	var p model.RoutePolicy
	if err := c.ShouldBindJSON(&p); err != nil {
		common.ApiError(c, err)
		return
	}
	if err := model.SaveGroupPolicy(c.Query("group"), p); err != nil {
		common.ApiError(c, err)
		return
	}
	if _, err := model.RefreshRoutes(); err != nil {
		common.SysError(err.Error())
	}
	common.ApiSuccess(c, nil)
}

func StartGroupRouting() {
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
		if err := model.DB.Where("stamp < ?", now-30*86400).Delete(&model.RouteSwitch{}).Error; err != nil {
			common.SysError(err.Error())
		}
		if err := model.DB.Where("stamp < ?", now-7200).Delete(&model.RouteDelta{}).Error; err != nil {
			common.SysError(err.Error())
		}
	}
	for _, s := range states {
		if s.Policy.Auto {
			if err := s.RecordSwitches(now); err != nil {
				common.SysError("routing history: " + err.Error())
			}
		}
		if s.Policy.IQ && s.NextIQ <= now {
			if claimRouteAction(s, "next_iq", now, int64(s.Policy.IQInterval*60)) {
				if s.NextProbe <= now {
					claimRouteAction(s, "next_probe", now, int64(s.Policy.Interval*60))
				}
				go probeGroup(s, true)
			}
		} else if s.NextProbe <= now && slices.ContainsFunc(s.Policy.Rules, func(r model.RouteRule) bool { return r.Model != "" }) && claimRouteAction(s, "next_probe", now, int64(s.Policy.Interval*60)) {
			go probeGroup(s, false)
		}
		if s.Policy.Email && s.NextAlert <= now {
			var details []string
			if s.Overall.Bad {
				details = append(details, healthLine("分组整体", s.Overall))
			}
			for _, r := range s.Policy.Rules {
				if h := s.Health[r.ID]; h.Bad {
					details = append(details, healthLine(fmt.Sprintf("渠道 #%d", r.ID), h))
				}
			}
			if len(details) > 0 && claimRouteAction(s, "next_alert", now, 1800) {
				go sendRouteAlert(s, details)
			}
		}
	}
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
	if h.IQVerdict == "fail" {
		label += "（智商检测未通过）"
	}
	return fmt.Sprintf("%s：成功率 %.2f%%，首字响应中位数 %s，用户请求 %d 次，主动探测 %d 次", label, h.Rate, latency, h.Users, h.Probes)
}

func sendRouteAlert(s *model.RouteState, details []string) {
	root := model.GetRootUser()
	if root == nil || root.Email == "" {
		common.SysError("group routing: missing root email")
		return
	}
	body := fmt.Sprintf("分组 %s 最近 %d 分钟出现波动。成功率下限 %.2f%%，首字响应中位数上限 %d ms。<br>%s", html.EscapeString(s.Name), s.Policy.Window, s.Policy.Success, s.Policy.Latency, strings.Join(details, "<br>"))
	if err := common.SendEmail("分组路由健康告警", root.Email, body); err != nil {
		common.SysError("group routing email: " + err.Error())
	}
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

func probeGroup(s *model.RouteState, iq bool) {
	uid, err := resolveChannelTestUserID(nil)
	if err != nil {
		common.SysError(err.Error())
		return
	}
	deadline, stop := context.WithTimeout(context.Background(), time.Duration(s.Policy.Interval)*time.Minute)
	defer stop()
	var done sync.WaitGroup
	defer done.Wait()
	for _, r := range s.Policy.Rules {
		if r.Model == "" {
			continue
		}
		select {
		case probeSlots <- struct{}{}:
		case <-deadline.Done():
			return
		}
		done.Add(1)
		go func() {
			defer done.Done()
			defer func() {
				<-probeSlots
				if recover() != nil {
					common.SysError(fmt.Sprintf("group probe panic on channel #%d", r.ID))
					s.Observe(r.ID, true, false, 0, false)
				}
			}()
			if cur := model.CurrentRoute(s.Name); cur == nil || cur.Revision != s.Revision {
				return
			}
			ch, err := model.GetChannelById(r.ID, true)
			if err != nil || ch.Status != common.ChannelStatusEnabled || !model.IsChannelEnabledForGroupModel(s.Name, r.Model, r.ID) {
				return
			}
			if !iq {
				busy, err := s.HasRouteActivity(r.ID, time.Now().Unix())
				if err != nil {
					common.SysError(err.Error())
					return
				}
				if busy {
					return
				}
				recent, err := s.HasRecentIQ(r.ID, time.Now().Unix())
				if err != nil {
					common.SysError(err.Error())
					return
				}
				if recent {
					return
				}
			}
			ctx, cancel := context.WithTimeout(deadline, 45*time.Second)
			defer cancel()
			endpoint := constant.EndpointTypeOpenAI
			if ch.Type == constant.ChannelTypeCodex || strings.Contains(strings.ToLower(r.Model), "codex") {
				endpoint = constant.EndpointTypeOpenAIResponse
			}
			var request dto.Request
			if iq {
				request, err = routeIQRequest(ch, r.Model, string(endpoint), s.Policy.Question)
				if err != nil {
					common.SysError(err.Error())
					return
				}
			}
			result := runChannelTest(ctx, ch, uid, r.Model, string(endpoint), true, s.Name, request)
			if ok, count := probeOutcome(result, ctx.Err()); count {
				if iq {
					verdict := ""
					if ok {
						verdict = iqVerdict(result.responseBody, s.Policy.Keywords)
					}
					if err := s.ObserveIQ(r.ID, ok, result.ttft, result.hasTTFT, verdict); err != nil {
						common.SysError(err.Error())
					}
				} else {
					s.Observe(r.ID, true, ok, result.ttft, result.hasTTFT)
				}
			}
		}()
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

func iqVerdict(body []byte, keywords string) string {
	text := strings.ToLower(strings.TrimSpace(service.VisibleTestText(body)))
	if text == "" {
		return ""
	}
	for _, word := range strings.FieldsFunc(keywords, func(r rune) bool { return r == ',' || r == '，' || r == '\n' }) {
		if word = strings.TrimSpace(word); word != "" && strings.Contains(text, strings.ToLower(word)) {
			return "pass"
		}
	}
	return "fail"
}
