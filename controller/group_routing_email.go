package controller

import (
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/system_setting"
)

type routeChannelMeta struct {
	ID      int
	Name    string
	Status  int
	BaseURL string
}

type routeBalanceAlertItem struct {
	ChannelID        int
	ChannelName      string
	BalanceUSD       float64
	RawAmount        float64
	RawUnit          string
	FloorUSD         float64
	EstimatedMinutes *float64
	Source           string
	Groups           []string
	RouteTakeover    string
	Kind             string // "floor" or "lifetime"
}

func loadRouteChannelMetaMap(ids []int) map[int]routeChannelMeta {
	result := make(map[int]routeChannelMeta, len(ids))
	if model.DB == nil || len(ids) == 0 {
		return result
	}
	uniq := make([]int, 0, len(ids))
	seen := make(map[int]struct{}, len(ids))
	for _, id := range ids {
		if id <= 0 {
			continue
		}
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}
		uniq = append(uniq, id)
	}
	if len(uniq) == 0 {
		return result
	}
	var rows []struct {
		Id      int
		Name    string
		Status  int
		BaseURL *string
	}
	if err := model.DB.Table("channels").Select("id, name, status, base_url").Where("id IN ?", uniq).Find(&rows).Error; err != nil {
		return result
	}
	for _, r := range rows {
		baseURL := ""
		if r.BaseURL != nil {
			baseURL = strings.TrimSpace(*r.BaseURL)
		}
		result[r.Id] = routeChannelMeta{
			ID:      r.Id,
			Name:    strings.TrimSpace(r.Name),
			Status:  r.Status,
			BaseURL: baseURL,
		}
	}
	return result
}

func formatRouteChannelLabel(id int, metas map[int]routeChannelMeta) string {
	if meta, ok := metas[id]; ok && meta.Name != "" {
		return fmt.Sprintf("#%d %s", id, meta.Name)
	}
	return fmt.Sprintf("#%d", id)
}

func routeSwitchReasonText(reason string) string {
	switch strings.TrimSpace(reason) {
	case "balance":
		return "余额低于预警下限"
	case "rate":
		return "成功率低于健康门槛"
	case "latency":
		return "首字响应 P50 超过上限"
	case "duration":
		return "生图总耗时中位数超过上限"
	case "slow":
		return "慢请求占比超过上限"
	case "iq":
		return "智商检测通过率低于门槛"
	case "iq_latest":
		return "最近一次智商检测未通过"
	case "recovering":
		return "渠道恢复观察中（待连续探测达标）"
	case "manual_fallback":
		return "所有启用渠道均未达标，已回退手动优先级/权重"
	case "restore":
		return "原渠道已恢复健康，自动切回默认路由"
	case "cost":
		return "按成本优先切换至更优渠道"
	case "prefer_rate":
		return "切换至成功率更高的健康渠道"
	case "prefer_ttft":
		return "切换至首字响应更快的健康渠道"
	case "prefer_priority":
		return "按优先级切换至更高优先健康渠道"
	case "samples":
		return "原渠道样本不足，暂切至健康渠道"
	case "ranking":
		return "综合健康排序变更"
	default:
		if strings.TrimSpace(reason) == "" {
			return "路由策略变更"
		}
		return reason
	}
}

func formatBalanceSourceLabel(source string) string {
	switch strings.TrimSpace(source) {
	case "newapi":
		return "New API 余额接口"
	case "sub2api":
		return "Sub2API 余额接口"
	case "apikeyfan":
		return "APIKey.fan 余额接口"
	case "change2pro":
		return "Change2Pro 余额接口"
	case "billing":
		return "OpenAI Billing 接口"
	default:
		if strings.TrimSpace(source) == "" {
			return "上游余额"
		}
		return source
	}
}

func formatBalanceAmountDisplay(usd float64, raw float64, unit string) string {
	unit = strings.TrimSpace(strings.ToUpper(unit))
	usdText := fmt.Sprintf("$%.4g USD", usd)
	if unit == "CNY" {
		return fmt.Sprintf("¥%.4g CNY（折合 %s）", raw, usdText)
	}
	return usdText
}

func formatChannelIssueList(rule model.RouteRule, h model.RouteHealth, p model.RoutePolicy) []string {
	var issues []string
	if h.BalanceLow {
		if h.Balance != nil {
			issues = append(issues, fmt.Sprintf("余额不足：剩余 %s < 下限 $%g USD",
				formatBalanceAmountDisplay(*h.Balance, *h.Balance, h.BalanceUnit), rule.BalanceFloor))
		} else {
			issues = append(issues, fmt.Sprintf("余额低于下限（$%g USD）", rule.BalanceFloor))
		}
	}
	if h.RateBad && !h.Recovered {
		issues = append(issues, fmt.Sprintf("成功率过低：%.2f%% < 门槛 %.2f%%", h.Rate, p.Success))
	}
	if h.LatencyBad {
		if rule.Image && h.TotalMS != nil {
			issues = append(issues, fmt.Sprintf("生图总耗时过高：%d ms > 上限 %d ms", *h.TotalMS, p.ImageLimit()))
		} else if h.TTFT != nil {
			issues = append(issues, fmt.Sprintf("首字 P50 过高：%d ms > 上限 %d ms", *h.TTFT, p.Latency))
		} else {
			issues = append(issues, "响应延迟超过上限")
		}
	}
	if h.SlowBad {
		issues = append(issues, fmt.Sprintf("慢请求过多：近 %d 分钟 >%d ms 占比 %.2f%%（%d/%d 次）", h.SlowWindow, h.SlowMS, h.SlowRate, h.SlowCount, h.SlowTimed))
	}
	if h.IQLatestBad {
		issues = append(issues, "最近一次智商检测未通过")
	} else if h.IQBad {
		issues = append(issues, fmt.Sprintf("智商通过率过低：%d/%d（%.2f%% < %.2f%%）", h.IQPassed, h.IQCount, h.IQRate, h.IQSuccess))
	}
	if h.RecoveryPending {
		issues = append(issues, fmt.Sprintf("恢复观察中：已连续探测通过 %d/%d 次", h.RecoveryCount, h.RecoveryRequired))
	}
	if len(issues) == 0 && h.Bad {
		issues = append(issues, "健康检查未达标")
	}
	return issues
}

func formatHealthMetricsBrief(h model.RouteHealth) string {
	var parts []string
	parts = append(parts, fmt.Sprintf("成功率 %.2f%%", h.Rate))
	if h.TTFT != nil {
		if h.TTFTSamples > 0 {
			parts = append(parts, fmt.Sprintf("首字 P50 %d ms（%d 次有效计时）", *h.TTFT, h.TTFTSamples))
		} else {
			parts = append(parts, fmt.Sprintf("首字分桶中位数 %d ms", *h.TTFT))
		}
	} else {
		parts = append(parts, "首字无数据")
	}
	if h.TotalMS != nil {
		parts = append(parts, fmt.Sprintf("生图总耗时中位数 %d ms", *h.TotalMS))
	}
	if h.Balance != nil {
		parts = append(parts, fmt.Sprintf("余额 $%.4g USD", *h.Balance))
	}
	parts = append(parts, fmt.Sprintf("样本：本组 %d / 跨组 %d / 探测 %d", h.Users, h.ChannelUsers, h.Probes))
	return strings.Join(parts, "\n")
}

func summarizeModelsList(modelsCSV string) string {
	parts := strings.Split(modelsCSV, ",")
	cleaned := make([]string, 0, len(parts))
	for _, p := range parts {
		if t := strings.TrimSpace(p); t != "" {
			cleaned = append(cleaned, t)
		}
	}
	if len(cleaned) <= 4 {
		return strings.Join(cleaned, "、")
	}
	return fmt.Sprintf("%s 等 %d 个模型", strings.Join(cleaned[:4], "、"), len(cleaned))
}

func parseChannelIDsFromSwitchLabel(label string) []int {
	var ids []int
	for _, part := range strings.Split(label, "·") {
		part = strings.TrimSpace(part)
		if !strings.HasPrefix(part, "#") {
			continue
		}
		rest := part[1:]
		fields := strings.Fields(rest)
		if len(fields) == 0 {
			continue
		}
		if id, err := strconv.Atoi(fields[0]); err == nil && id > 0 {
			ids = append(ids, id)
		}
	}
	return ids
}

func consoleRouteURL(path string) string {
	base := strings.TrimRight(strings.TrimSpace(system_setting.ServerAddress), "/")
	if base == "" {
		return ""
	}
	if !strings.HasPrefix(path, "/") {
		path = "/" + path
	}
	return base + path
}

// buildRouteAlertEmail creates a rich, structured HTML alert email for automatic routing
// fallbacks, switches, and health degradations. Display-only cache hit rate is intentionally omitted.
func buildRouteAlertEmail(
	s *model.RouteState,
	mode string, // "fallback" | "switch" | "health"
	fallbackModels []string,
	switches []model.RouteSwitch,
) (subject string, htmlBody string) {
	allIDs := make([]int, 0, len(s.Policy.Rules)+4)
	for _, r := range s.Policy.Rules {
		allIDs = append(allIDs, r.ID)
	}
	preferred := s.CurrentPreferred()
	for _, ids := range preferred {
		allIDs = append(allIDs, ids...)
	}
	for _, sw := range switches {
		allIDs = append(allIDs, parseChannelIDsFromSwitchLabel(sw.Previous)...)
		allIDs = append(allIDs, parseChannelIDsFromSwitchLabel(sw.Selected)...)
	}
	metas := loadRouteChannelMetaMap(allIDs)

	var badRules []model.RouteRule
	var badChannelLabels []string
	for _, rule := range s.Policy.Rules {
		h := s.Health[rule.ID]
		if h.Bad || h.BalanceLow || h.RecoveryPending {
			badRules = append(badRules, rule)
			badChannelLabels = append(badChannelLabels, formatRouteChannelLabel(rule.ID, metas))
		}
	}

	severity := common.EmailSeverityWarning
	badge := "路由健康告警"
	title := fmt.Sprintf("分组「%s」自动路由健康告警", s.Name)
	subtitle := fmt.Sprintf("监控窗口 %d 分钟内检测到渠道健康指标波动，请及时核查异常渠道。", s.Policy.Window)

	switch mode {
	case "fallback":
		severity = common.EmailSeverityDanger
		badge = "紧急全线降级"
		title = fmt.Sprintf("分组「%s」自动路由全线降级（已回退手动策略）", s.Name)
		subtitle = fmt.Sprintf("共 %d 个模型的所有启用渠道均未达到健康门槛，系统已自动按手动配置的优先级与权重分流。", len(fallbackModels))
		subject = fmt.Sprintf("【紧急】自动路由全线降级：分组「%s」%d 个模型已回退手动策略", s.Name, len(fallbackModels))
	case "switch":
		allRestore := len(switches) > 0
		for _, sw := range switches {
			if sw.Reason != "restore" {
				allRestore = false
				break
			}
		}
		if allRestore {
			severity = common.EmailSeveritySuccess
			badge = "自动切回恢复"
			title = fmt.Sprintf("分组「%s」主渠道已恢复，流量自动切回", s.Name)
			subtitle = "异常渠道已通过健康恢复门槛，自动路由已将受影响模型切回默认优先渠道。"
			subject = fmt.Sprintf("【自动路由恢复】分组「%s」已切回默认渠道", s.Name)
		} else {
			severity = common.EmailSeverityWarning
			badge = "自动路由切流"
			first := switches[0]
			title = fmt.Sprintf("分组「%s」触发自动路由切流", s.Name)
			subtitle = fmt.Sprintf("检测到原渠道异常（%s），系统已自动将流量切换至健康备用渠道。", routeSwitchReasonText(first.Reason))
			subject = fmt.Sprintf("【自动路由切流】分组「%s」%s → %s（%s）", s.Name, first.Previous, first.Selected, routeSwitchReasonText(first.Reason))
		}
	default:
		if len(badChannelLabels) > 0 {
			shortNames := strings.Join(badChannelLabels, "、")
			if len(badChannelLabels) > 2 {
				shortNames = fmt.Sprintf("%s、%s 等 %d 个渠道", badChannelLabels[0], badChannelLabels[1], len(badChannelLabels))
			}
			subject = fmt.Sprintf("【路由告警】分组「%s」%s 健康异常", s.Name, shortNames)
		} else {
			subject = fmt.Sprintf("【路由告警】分组「%s」整体健康波动", s.Name)
		}
	}

	overallTTFT := "无数据"
	if s.Overall.TTFT != nil {
		overallTTFT = fmt.Sprintf("%d ms", *s.Overall.TTFT)
	}
	overallTone := common.EmailSeverityInfo
	if s.Overall.Bad {
		overallTone = common.EmailSeverityDanger
	}
	summary := []common.EmailKV{
		{Label: "所属分组", Value: s.Name},
		{Label: "分组整体健康", Value: fmt.Sprintf("成功率 %.2f%% · 首字 P50 %s", s.Overall.Rate, overallTTFT), Tone: overallTone},
		{Label: "异常 / 预警渠道数", Value: fmt.Sprintf("%d / %d 个启用规则", len(badRules), len(s.Policy.Rules)), Tone: severity},
		{Label: "健康门槛配置", Value: fmt.Sprintf("窗口 %d 分钟 · 成功率 ≥ %.2f%% · 首字 ≤ %d ms · 生图 ≤ %d ms", s.Policy.Window, s.Policy.Success, s.Policy.Latency, s.Policy.ImageLimit())},
	}

	var sections []common.EmailSection

	// Section 1: Explicit route switch / takeover details (from which channel -> to which channel)
	if len(switches) > 0 {
		rows := make([][]string, 0, len(switches))
		for _, sw := range switches {
			selectedIDs := parseChannelIDsFromSwitchLabel(sw.Selected)
			var targetHealthParts []string
			for _, id := range selectedIDs {
				h := s.Health[id]
				ttft := "无数据"
				if h.TTFT != nil {
					ttft = fmt.Sprintf("%d ms", *h.TTFT)
				}
				part := fmt.Sprintf("%s：成功率 %.2f%%，首字 P50 %s", formatRouteChannelLabel(id, metas), h.Rate, ttft)
				if h.Balance != nil {
					part += fmt.Sprintf("，余额 $%.4g", *h.Balance)
				}
				targetHealthParts = append(targetHealthParts, part)
			}
			targetHealth := "—"
			if len(targetHealthParts) > 0 {
				targetHealth = strings.Join(targetHealthParts, "\n")
			}
			rows = append(rows, []string{
				summarizeModelsList(sw.Models),
				sw.Previous,
				sw.Selected,
				routeSwitchReasonText(sw.Reason),
				targetHealth,
			})
		}
		sections = append(sections, common.EmailSection{
			Title:       "自动路由切流与接管去向",
			Description: "以下为本次触发的渠道切换路径及接管渠道的实时状态：",
			Table: &common.EmailTable{
				Headers: []string{"受影响模型", "原路由渠道", "现转入渠道", "切流原因", "接管渠道状态"},
				Rows:    rows,
			},
		})
	} else if len(fallbackModels) > 0 || len(preferred) > 0 {
		// Group current active serving channels so admin knows where traffic is currently routed.
		byTarget := map[string][]string{}
		for modelName, ids := range preferred {
			var labels []string
			for _, id := range ids {
				labels = append(labels, formatRouteChannelLabel(id, metas))
			}
			key := strings.Join(labels, " · ")
			if key == "" {
				key = "无可用渠道"
			}
			byTarget[key] = append(byTarget[key], modelName)
		}
		var rows [][]string
		for target, modelList := range byTarget {
			sort.Strings(modelList)
			rows = append(rows, []string{
				summarizeModelsList(strings.Join(modelList, ",")),
				target,
			})
		}
		sort.Slice(rows, func(i, j int) bool { return rows[i][0] < rows[j][0] })
		desc := "以下为当前分组各模型的实际承接渠道："
		if len(fallbackModels) > 0 {
			desc = fmt.Sprintf("以下受影响模型（%s）均已回退至手动优先级/权重分流，当前承接渠道如下：", summarizeModelsList(strings.Join(fallbackModels, ",")))
		}
		if len(rows) > 0 {
			sections = append(sections, common.EmailSection{
				Title:       "当前流量承接渠道",
				Description: desc,
				Table: &common.EmailTable{
					Headers: []string{"模型范围", "当前承接渠道"},
					Rows:    rows,
				},
			})
		} else if len(fallbackModels) > 0 {
			sections = append(sections, common.EmailSection{
				Title:       "受影响模型",
				Callout:     fmt.Sprintf("以下模型所有启用渠道均未达到健康门槛，已回退手动优先级与权重分流：%s", strings.Join(fallbackModels, "、")),
				CalloutTone: common.EmailSeverityDanger,
			})
		}
	}

	// Section 2: Detailed anomaly diagnosis per channel
	if len(badRules) > 0 {
		rows := make([][]string, 0, len(badRules))
		for _, rule := range badRules {
			h := s.Health[rule.ID]
			issues := formatChannelIssueList(rule, h, s.Policy)
			channelCol := fmt.Sprintf("%s\n优先级 %d / 权重 %d", formatRouteChannelLabel(rule.ID, metas), rule.Priority, rule.Weight)
			rows = append(rows, []string{
				channelCol,
				strings.Join(issues, "\n"),
				formatHealthMetricsBrief(h),
			})
		}
		sections = append(sections, common.EmailSection{
			Title:       "异常渠道详细诊断",
			Description: "以下渠道触发了健康门槛或余额预警，请重点核查对应上游状态：",
			Table: &common.EmailTable{
				Headers: []string{"异常渠道", "具体问题", "实时健康指标"},
				Rows:    rows,
			},
		})
	} else if s.Overall.Bad {
		sections = append(sections, common.EmailSection{
			Title:       "分组整体健康明细",
			Callout:     healthLine("分组整体", s.Overall),
			CalloutTone: common.EmailSeverityWarning,
		})
	}

	var action *common.EmailAction
	if link := consoleRouteURL("/channels"); link != "" {
		action = &common.EmailAction{
			Label: "前往智能路由与渠道管理",
			URL:   link,
		}
	}

	htmlBody = common.RenderEmailHTML(common.EmailTemplate{
		Severity: severity,
		Badge:    badge,
		Title:    title,
		Subtitle: subtitle,
		Summary:  summary,
		Sections: sections,
		Action:   action,
		FooterNotes: []string{
			"冷却策略：常规健康告警每 30 分钟最多发送一次；发生实际路由切流时优先推送。",
		},
	})
	return subject, htmlBody
}

func buildChannelTakeoverSummary(channelID int, states []*model.RouteState, metas map[int]routeChannelMeta) ([]string, string) {
	var groups []string
	var statusParts []string
	for _, s := range states {
		if _, ok := s.Rules[channelID]; !ok {
			continue
		}
		groups = append(groups, s.Name)
		preferred := s.CurrentPreferred()
		takeoverSet := map[int]struct{}{}
		stillServing := 0
		switchedAway := 0
		for _, ids := range preferred {
			hasSelf := false
			for _, id := range ids {
				if id == channelID {
					hasSelf = true
					break
				}
			}
			if hasSelf {
				stillServing++
			} else {
				switchedAway++
				for _, id := range ids {
					takeoverSet[id] = struct{}{}
				}
			}
		}
		if len(takeoverSet) > 0 {
			var labels []string
			for id := range takeoverSet {
				labels = append(labels, formatRouteChannelLabel(id, metas))
			}
			sort.Strings(labels)
			if stillServing == 0 {
				statusParts = append(statusParts, fmt.Sprintf("分组「%s」已自动转至 %s", s.Name, strings.Join(labels, " / ")))
			} else {
				statusParts = append(statusParts, fmt.Sprintf("分组「%s」部分模型已转至 %s（仍有 %d 个模型在服役）", s.Name, strings.Join(labels, " / "), stillServing))
			}
		} else if stillServing > 0 {
			statusParts = append(statusParts, fmt.Sprintf("分组「%s」当前仍在服役（无其他健康备选渠道）", s.Name))
		} else if switchedAway == 0 {
			statusParts = append(statusParts, fmt.Sprintf("分组「%s」未启用自动切流或暂无模型路由记录", s.Name))
		}
	}
	sort.Strings(groups)
	if len(statusParts) == 0 {
		return groups, "等待下次路由评估"
	}
	return groups, strings.Join(statusParts, "\n")
}

// buildBalanceAlertEmail formats low-balance and <30min burn-rate alerts with full channel names,
// exact remaining balances, floor thresholds, affected groups, and current routing takeover status.
func buildBalanceAlertEmail(items []routeBalanceAlertItem) (subject string, htmlBody string) {
	if len(items) == 0 {
		return "【渠道余额预警】", ""
	}
	hasLifetime := false
	for _, it := range items {
		if it.Kind == "lifetime" || it.EstimatedMinutes != nil {
			hasLifetime = true
			break
		}
	}
	first := items[0]
	firstLabel := fmt.Sprintf("#%d", first.ChannelID)
	if first.ChannelName != "" {
		firstLabel = fmt.Sprintf("#%d %s", first.ChannelID, first.ChannelName)
	}

	severity := common.EmailSeverityWarning
	badge := "渠道余额不足"
	title := "上游渠道余额低于预警下限"
	subtitle := "以下上游渠道余额已触发您设置的美元下限，如余额耗尽将导致请求失败或触发自动切流，请尽快充值。"

	if hasLifetime {
		severity = common.EmailSeverityDanger
		badge = "余额即将耗尽"
		title = "上游渠道余额按当前消耗速率即将耗尽"
		subtitle = "根据最近连续余额采样推算，以下渠道预计可用时间已低于 30 分钟，请立即检查或充值！"
		if len(items) == 1 && first.EstimatedMinutes != nil {
			subject = fmt.Sprintf("【渠道余额告急】%s 仅剩 $%.4g USD，预计 %.1f 分钟后耗尽", firstLabel, first.BalanceUSD, *first.EstimatedMinutes)
		} else {
			subject = fmt.Sprintf("【渠道余额告急】%s 等 %d 个渠道预计不足 30 分钟耗尽", firstLabel, len(items))
		}
	} else {
		if len(items) == 1 {
			subject = fmt.Sprintf("【渠道余额不足】%s 当前仅剩 $%.4g USD（预警下限 $%g USD）", firstLabel, first.BalanceUSD, first.FloorUSD)
		} else {
			subject = fmt.Sprintf("【渠道余额不足】%s 等 %d 个渠道低于预警下限", firstLabel, len(items))
		}
	}

	summary := []common.EmailKV{
		{Label: "预警渠道数", Value: fmt.Sprintf("%d 个渠道", len(items)), Tone: severity},
		{Label: "首条告警渠道", Value: firstLabel},
		{Label: "当前剩余余额", Value: formatBalanceAmountDisplay(first.BalanceUSD, first.RawAmount, first.RawUnit), Tone: severity},
		{Label: "预警条件", Value: func() string {
			if first.EstimatedMinutes != nil {
				return fmt.Sprintf("预计仅可用 %.1f 分钟（< 30 分钟阈值）", *first.EstimatedMinutes)
			}
			return fmt.Sprintf("余额低于下限 $%g USD", first.FloorUSD)
		}()},
	}

	rows := make([][]string, 0, len(items))
	for _, it := range items {
		chLabel := fmt.Sprintf("#%d", it.ChannelID)
		if it.ChannelName != "" {
			chLabel = fmt.Sprintf("#%d %s", it.ChannelID, it.ChannelName)
		}
		remainStr := formatBalanceAmountDisplay(it.BalanceUSD, it.RawAmount, it.RawUnit)
		thresholdStr := fmt.Sprintf("预警下限：$%g USD", it.FloorUSD)
		if it.EstimatedMinutes != nil {
			thresholdStr += fmt.Sprintf("\n预估可用：约 %.1f 分钟", *it.EstimatedMinutes)
		} else if it.FloorUSD > 0 {
			diff := it.FloorUSD - it.BalanceUSD
			if diff > 0 {
				thresholdStr += fmt.Sprintf("\n低于下限：$%.4g USD", diff)
			}
		}
		groupsStr := "—"
		if len(it.Groups) > 0 {
			groupsStr = strings.Join(it.Groups, "、")
		}
		rows = append(rows, []string{
			chLabel + "\n" + formatBalanceSourceLabel(it.Source),
			remainStr,
			thresholdStr,
			groupsStr,
			it.RouteTakeover,
		})
	}

	var action *common.EmailAction
	if link := consoleRouteURL("/channels"); link != "" {
		action = &common.EmailAction{
			Label: "前往渠道管理处理充值",
			URL:   link,
		}
	}

	htmlBody = common.RenderEmailHTML(common.EmailTemplate{
		Severity:  severity,
		Badge:     badge,
		Title:     title,
		Subtitle:  subtitle,
		Timestamp: time.Now(),
		Summary:   summary,
		Sections: []common.EmailSection{
			{
				Title:       "余额预警渠道明细",
				Description: "请核对以下各渠道剩余余额、关联分组及自动路由接管状态：",
				Table: &common.EmailTable{
					Headers: []string{"渠道名称 / 来源", "当前剩余余额", "阈值与预估", "关联分组", "自动路由接管状态"},
					Rows:    rows,
				},
			},
			{
				Title: "建议处理步骤",
				Bullets: []string{
					"登录对应上游供应商控制台核实余额并及时充值。",
					"如该渠道仍有流量在服役且无备用渠道，请尽快补充健康备用渠道以免影响线上调用。",
					"充值到账后，系统会在下一次余额轮询（约 5 分钟内）自动解除余额不足状态。",
				},
			},
		},
		Action: action,
		FooterNotes: []string{
			"同渠道相同余额预警每 30 分钟最多发送一次，避免重复打扰。",
		},
	})
	return subject, htmlBody
}
