package controller

import (
	"cmp"
	"fmt"
	"html/template"
	"slices"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/system_setting"
)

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

type routeMailReason struct{ Title, Value, Limit, Detail string }

func routeRateSummary(span int, unit string, passed, total, probes int64) string {
	detail := fmt.Sprintf("近 %d %s，成功 %d/%d 次", span, unit, passed, total)
	if probes > 0 {
		detail += fmt.Sprintf("（含 %d 次探测）", probes)
	}
	return detail
}

// Use the channel measurements captured at the time of the decision.
func failoverReason(reason string, h model.RouteHealth, window int) routeMailReason {
	switch reason {
	case "balance":
		if h.Balance == nil {
			return routeMailReason{Title: "上游余额不足", Detail: "最近一次有效读数低于渠道下限"}
		}
		if *h.Balance <= 0 {
			return routeMailReason{Title: "上游余额已耗尽"}
		}
		return routeMailReason{"上游余额不足", fmt.Sprintf("%.2f 美元", *h.Balance), "", "低于渠道设置的余额下限"}
	case "disabled":
		return routeMailReason{Title: "原渠道已停用"}
	case "recovering":
		return routeMailReason{Title: "原渠道仍未通过恢复检查"}
	case "rate":
		return routeMailReason{"短期成功率过低", fmt.Sprintf("%.2f%%", h.Rate), fmt.Sprintf("下限 %g%%", h.SuccessLimit), routeRateSummary(window, "分钟", h.RatePassed, h.RateTotal, h.RateProbes)}
	case "long_rate":
		return routeMailReason{"长期成功率过低", fmt.Sprintf("%.2f%%", h.LongRate), fmt.Sprintf("下限 %g%%", h.LongLimit), routeRateSummary(h.LongDays, "天", h.LongPassed, h.LongTotal, h.LongProbes)}
	case "slow":
		return routeMailReason{"慢请求占比", fmt.Sprintf("%.2f%%", h.SlowRate), fmt.Sprintf("阈值 %g%%", h.SlowLimit),
			fmt.Sprintf("近 %d 分钟，%d 次中有 %d 次首字超过 %g 秒", h.SlowWindow, h.SlowTimed, h.SlowCount, float64(h.SlowMS)/1000)}
	case "latency":
		if h.TTFT != nil {
			return routeMailReason{"首字响应慢", fmt.Sprintf("%g 秒", float64(*h.TTFT)/1000), fmt.Sprintf("上限 %g 秒", float64(h.LatencyLimit)/1000), fmt.Sprintf("近 %d 分钟首字耗时中位数超限", window)}
		}
	case "duration":
		if h.TotalMS != nil {
			return routeMailReason{"生图耗时过长", fmt.Sprintf("%g 秒", float64(*h.TotalMS)/1000), fmt.Sprintf("上限 %g 秒", float64(h.LatencyLimit)/1000), fmt.Sprintf("近 %d 分钟生图耗时中位数超限", window)}
		}
	case "iq_latest":
		return routeMailReason{Title: "最近一次智商检测未通过"}
	case "iq":
		return routeMailReason{"智商检测通过率", fmt.Sprintf("%.2f%%", h.IQRate), fmt.Sprintf("下限 %g%%", h.IQSuccess), ""}
	}
	return routeMailReason{}
}

type routeMailChange struct {
	From, To string
	Reason   routeMailReason
}

type routeMailRow struct {
	routeMailChange
	Models []string
}

// Inline presentation tables also work in mail clients that strip stylesheets.
// html/template escapes group, model and channel names in text context.
var routeMailTemplate = template.Must(template.New("route-mail").Parse(`
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f4f6f9" style="width:100%;background:#f4f6f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',Arial,sans-serif;color:#172338">
<tr><td align="center" style="padding:20px 10px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="width:100%;max-width:508px;background:#fff;border:1px solid #e1e6ed;border-radius:16px;table-layout:fixed">
{{range $i,$row := .Rows}}
<tr><td style="padding:{{if $i}}0{{else}}20px{{end}} 18px 20px">
{{if $i}}<div style="border-top:1px solid #e8ecf2;height:16px"></div>{{end}}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;table-layout:fixed">
<tr>
<td style="color:#52637a;font-size:14px;line-height:21px;word-break:break-all;padding-right:6px">
{{if not $i}}<div style="font-size:23px;line-height:31px;font-weight:700;color:#172338;margin-bottom:4px">{{$.Group}}</div>{{end}}
{{range $j,$model := .Models}}{{if $j}}、
{{end}}{{$model}}{{end}}</td>
<td width="108" align="right" style="width:108px">
{{if .To}}<span style="display:inline-block;background:#eaf1ff;color:#2157bd;padding:5px 12px;border-radius:20px;font-size:13px;line-height:18px;font-weight:600">●&nbsp; 已切换</span>
{{else}}<span style="display:inline-block;background:#ffebeb;color:#b62632;padding:5px 10px;border-radius:20px;font-size:13px;line-height:18px;font-weight:600">●&nbsp; 无健康渠道</span>{{end}}
</td></tr>
</table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;table-layout:fixed;margin-top:16px">
<tr>
<td align="center" bgcolor="#f3f5f8" style="background:#f3f5f8;border-radius:10px;padding:12px 4px;word-break:break-all">
<div style="font-size:12px;line-height:19px;color:#627087">原渠道</div>
<div style="font-size:16px;line-height:24px;font-weight:600;color:#27354a">{{.From}}</div>
</td>
<td width="32" align="center" style="width:32px;font-size:23px;color:#7688a4;line-height:28px">{{if .To}}→{{else}}×{{end}}</td>
{{if .To}}<td align="center" bgcolor="#edf4ff" style="background:#edf4ff;border-radius:10px;padding:12px 4px;word-break:break-all">
<div style="font-size:12px;line-height:19px;color:#49679a">当前渠道</div>
<div style="font-size:16px;line-height:24px;font-weight:600;color:#1c53b2">{{.To}}</div>
{{else}}<td align="center" bgcolor="#fff1f1" style="background:#fff1f1;border-radius:10px;padding:12px 4px">
<div style="font-size:12px;line-height:19px;color:#994551">可接替渠道</div>
<div style="font-size:16px;line-height:24px;font-weight:600;color:#b62632">暂无</div>
{{end}}</td>
</tr></table>
<div style="margin-top:18px;border-left:3px solid #f0a139;padding-left:11px">
<div style="font-size:15px;font-weight:600;line-height:22px;color:#26364d">{{.Reason.Title}}{{if .Reason.Value}}&nbsp; <span style="color:#b45309">{{.Reason.Value}}</span>{{end}}
{{if .Reason.Limit}}<span style="font-size:13px;font-weight:400;color:#627087;white-space:nowrap">&nbsp; {{.Reason.Limit}}</span>{{end}}</div>
{{if .Reason.Detail}}<div style="font-size:13px;line-height:21px;color:#58677e;margin-top:3px">{{.Reason.Detail}}</div>{{end}}
</div>
</td></tr>
{{end}}
<tr><td style="padding:0 18px">
<div style="padding:13px 0 15px;border-top:1px solid #e8ecf2;color:#65748b;font-size:12px;line-height:18px">{{.Time}} 北京时间{{if .NeedsVerification}} &nbsp;·&nbsp; 切换后待验证{{end}}</div>
</td></tr>
</table>
</td></tr></table>`))

// Group equivalent failures and only list the models carrying real requests.
// Never copy upstream error bodies, URLs, credentials or account details.
func buildRouteFailoverEmail(s *model.RouteState, alerts []model.RouteAlert, stamp int64) (string, string) {
	models := make(map[routeMailChange][]string)
	affected := make(map[string]bool)
	var changes []routeMailChange
	for _, a := range alerts {
		h := s.ModelHealth(a.ChannelID, a.Model)
		why := failoverReason(a.Reason, h, s.Policy.Window)
		if why.Title == "" {
			continue
		}
		from := strings.TrimSpace(fmt.Sprintf("#%d %s", a.ChannelID, a.Channel))
		c := routeMailChange{from, a.Selected, why}
		if _, found := models[c]; !found {
			changes = append(changes, c)
		}
		models[c] = append(models[c], a.Model)
		affected[a.Model] = true
	}
	if len(changes) == 0 {
		return "", ""
	}
	slices.SortFunc(changes, func(a, b routeMailChange) int {
		// Outages take precedence when several models change at once.
		return cmp.Or(cmp.Compare(a.To, b.To), cmp.Compare(a.From, b.From), cmp.Compare(a.Reason.Title, b.Reason.Title), cmp.Compare(a.Reason.Value, b.Reason.Value), cmp.Compare(a.Reason.Limit, b.Reason.Limit), cmp.Compare(a.Reason.Detail, b.Reason.Detail))
	})
	subject := "【故障切换】" + s.Name
	if changes[0].To == "" {
		subject = "【无健康渠道】" + s.Name
	}
	if len(affected) == 1 {
		subject += " · " + models[changes[0]][0]
	} else {
		subject += fmt.Sprintf(" · %d 个模型", len(affected))
	}
	subject = strings.Join(strings.Fields(subject), " ")
	if runes := []rune(subject); len(runes) > 90 {
		subject = string(runes[:89]) + "…"
	}
	at := time.Unix(stamp, 0).In(time.FixedZone("UTC+8", 8*60*60))
	data := struct {
		Group, Time       string
		Rows              []routeMailRow
		NeedsVerification bool
	}{Group: s.Name, Time: at.Format("2006-01-02 15:04:05")}
	for _, c := range changes {
		names := models[c]
		slices.Sort(names)
		data.Rows = append(data.Rows, routeMailRow{c, slices.Compact(names)})
		data.NeedsVerification = data.NeedsVerification || c.To != ""
	}
	var body strings.Builder
	if err := routeMailTemplate.Execute(&body, data); err != nil {
		common.SysError("group routing mail render: " + err.Error())
		return "", ""
	}
	return subject, strings.ReplaceAll(strings.TrimSpace(body.String()), "\n", "\r\n")
}

func sendRouteFailoverEmail(s *model.RouteState, alerts []model.RouteAlert, stamp int64) {
	subject, body := buildRouteFailoverEmail(s, alerts, stamp)
	if subject == "" {
		return
	}
	root := model.GetRootUser()
	if root == nil || root.Email == "" {
		common.SysError("group routing: missing root email")
		return
	}
	if err := common.SendEmail(subject, root.Email, body); err != nil {
		common.SysError("group routing email: " + err.Error())
	}
}
