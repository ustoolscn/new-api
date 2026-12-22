package controller

import (
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestRouteFailoverEmail(t *testing.T) {
	s := &model.RouteState{
		GroupRoute: model.GroupRoute{Name: "GPT & <团队>"},
		Policy:     model.RoutePolicy{Window: 10},
		Health: map[int]model.RouteHealth{
			404: {SlowWindow: 5, SlowCount: 3, SlowTimed: 13, SlowMS: 30000, SlowRate: 23.07692, SlowLimit: 20},
		},
	}
	at := time.Date(2026, 12, 20, 8, 36, 15, 0, time.UTC)
	alerts := []model.RouteAlert{
		{ChannelID: 404, Channel: "A & B", Model: "beta", Reason: "slow", Selected: "#364 <new>"},
		{ChannelID: 404, Channel: "A & B", Model: "a<b", Reason: "slow", Selected: "#364 <new>"},
	}
	subject, body := buildRouteFailoverEmail(s, append(alerts, alerts...), at.Unix())
	assert.Equal(t, "【故障切换】GPT & <团队> · 2 个模型", subject)
	assert.Contains(t, body, "GPT &amp; &lt;团队&gt;")
	assert.Contains(t, body, "2026-12-20 16:36:15 北京时间")
	assert.Contains(t, body, "#404 A &amp; B")
	assert.Contains(t, body, "#364 &lt;new&gt;")
	assert.Contains(t, body, "已切换")
	assert.Contains(t, body, "切换后待验证")
	assert.Contains(t, body, `role="presentation"`)
	assert.Contains(t, body, "a&lt;b、\r\nbeta")
	assert.Contains(t, body, "近 5 分钟，13 次中有 3 次首字超过 30 秒")
	assert.Contains(t, body, "23.08%")
	assert.Contains(t, body, "阈值 20%")
	assert.Equal(t, 1, strings.Count(body, "→"))
	for _, bad := range []string{"unused", "#366", "<new>", "<团队>", "缓存", "建议", "ZgotmplZ", "<script", "<img", "href="} {
		assert.NotContains(t, body, bad)
	}

	s.Name = "one\r\n" + strings.Repeat("组", 100)
	subject, _ = buildRouteFailoverEmail(s, alerts, at.Unix())
	assert.NotContains(t, subject, "\r")
	assert.NotContains(t, subject, "\n")
	assert.Len(t, []rune(subject), 90)
}

func TestRouteOutageEmail(t *testing.T) {
	zero := 0.0
	s := &model.RouteState{GroupRoute: model.GroupRoute{Name: "GPT特惠"}, Health: map[int]model.RouteHealth{404: {Balance: &zero}}}
	subject, body := buildRouteFailoverEmail(s, nil, 1)
	assert.Empty(t, subject)
	assert.Empty(t, body)
	outage := model.RouteAlert{ChannelID: 404, Channel: "A", Model: "chat", Reason: "balance"}
	subject, body = buildRouteFailoverEmail(s, []model.RouteAlert{outage}, 1)
	assert.Equal(t, "【无健康渠道】GPT特惠 · chat", subject)
	assert.Contains(t, body, "#404 A")
	assert.Contains(t, body, "无健康渠道")
	assert.Contains(t, body, "可接替渠道")
	assert.Contains(t, body, "暂无")
	assert.Contains(t, body, "上游余额已耗尽")
	assert.NotContains(t, body, "已切换")
	assert.NotContains(t, body, "已恢复")
	switchAlert := model.RouteAlert{ChannelID: 405, Channel: "B", Model: "other", Reason: "disabled", Selected: "#2 C"}
	subject, body = buildRouteFailoverEmail(s, []model.RouteAlert{switchAlert, outage}, 1)
	assert.Contains(t, subject, "【无健康渠道】")
	assert.Contains(t, body, "#405 B")
	assert.Contains(t, body, "#2 C")
	assert.Contains(t, body, "已切换")
	assert.Less(t, strings.Index(body, "#404"), strings.Index(body, "#405"))
}

func TestRouteFailoverReason(t *testing.T) {
	require.Equal(t, "近 10 分钟，成功 8/10 次", routeRateSummary(10, "分钟", 8, 10, 0))
	first, total := int64(12500), int64(125000)
	h := model.RouteHealth{
		Rate: 65, SuccessLimit: 70, RateTotal: 20, RatePassed: 13, RateProbes: 3, TTFT: &first, LatencyLimit: 10000, TotalMS: &total,
		LongDays: 7, LongRate: 89, LongLimit: 90, LongPassed: 890, LongTotal: 1000, LongProbes: 150,
		RouteIQHealth: model.RouteIQHealth{IQRate: 60, IQSuccess: 90},
	}
	require.Equal(t, routeMailReason{"短期成功率过低", "65.00%", "下限 70%", "近 10 分钟，成功 13/20 次（含 3 次探测）"}, failoverReason("rate", h, 10))
	require.Equal(t, routeMailReason{"长期成功率过低", "89.00%", "下限 90%", "近 7 天，成功 890/1000 次（含 150 次探测）"}, failoverReason("long_rate", h, 10))
	assert.Equal(t, routeMailReason{"首字响应慢", "12.5 秒", "上限 10 秒", "近 10 分钟首字耗时中位数超限"}, failoverReason("latency", h, 10))
	h.LatencyLimit = 120000
	assert.Equal(t, routeMailReason{"生图耗时过长", "125 秒", "上限 120 秒", "近 10 分钟生图耗时中位数超限"}, failoverReason("duration", h, 10))
	assert.Equal(t, routeMailReason{"智商检测通过率", "60.00%", "下限 90%", ""}, failoverReason("iq", h, 10))
	assert.Equal(t, "最近一次智商检测未通过", failoverReason("iq_latest", h, 10).Title)
	assert.Equal(t, "上游余额不足", failoverReason("balance", h, 10).Title)
	assert.Empty(t, failoverReason("restore", h, 10))
}
