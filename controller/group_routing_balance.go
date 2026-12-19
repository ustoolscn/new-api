package controller

import (
	"context"
	"errors"
	"io"
	"math"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
)

var balanceSlots = make(chan struct{}, 8)
var errBalanceUnavailable = errors.New("upstream balance unavailable")

// Both poll and low-balance alert are shared by every binding.
func scheduleRouteBalances(states []*model.RouteState, now int64) {
	seen := map[int]bool{}
	var allIDs []int
	for _, s := range states {
		for _, r := range s.Policy.Rules {
			allIDs = append(allIDs, r.ID)
		}
		for _, ids := range s.CurrentPreferred() {
			allIDs = append(allIDs, ids...)
		}
	}
	standaloneChannels, err := model.LoadChannelBalanceSchedules()
	if err != nil {
		common.SysError("load channel balance schedules: " + err.Error())
	}
	for _, sc := range standaloneChannels {
		allIDs = append(allIDs, sc.ChannelID)
	}
	metas := loadRouteChannelMetaMap(allIDs)

	var lowItems []routeBalanceAlertItem
	pollChannel := func(ruleCopy model.RouteRule, balanceAt int64) {
		if now-balanceAt < model.RouteBalanceInterval {
			return
		}
		select {
		case balanceSlots <- struct{}{}:
		default:
			return
		}
		claimed, err := model.ClaimRouteBalance(ruleCopy.ID, ruleCopy.BalanceSource, now)
		if err != nil {
			common.SysError(err.Error())
		}
		if !claimed {
			<-balanceSlots
			return
		}
		channelName := metas[ruleCopy.ID].Name
		groupsSnapshot, takeoverSnapshot := buildChannelTakeoverSummary(ruleCopy.ID, states, metas)
		go func() {
			defer func() {
				<-balanceSlots
				if recover() != nil {
					common.SysError("route balance probe failed")
				}
			}()
			ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
			defer cancel()
			amount, unit, err := channelRouteBalance(ctx, ruleCopy.ID, ruleCopy.BalanceSource)
			if seconds, saveErr := model.StoreBalanceEstimate(ruleCopy.ID, ruleCopy.BalanceSource, now, amount, unit, err == nil); saveErr != nil {
				common.SysError(saveErr.Error())
			} else if seconds != nil {
				minutes := *seconds / 60
				displayUnit := unit
				if strings.EqualFold(ruleCopy.BalanceCurrency, "CNY") {
					displayUnit = "CNY"
				}
				sendBalanceAlertItems([]routeBalanceAlertItem{{
					ChannelID:        ruleCopy.ID,
					ChannelName:      channelName,
					BalanceUSD:       ruleCopy.BalanceUSD(amount),
					RawAmount:        amount,
					RawUnit:          displayUnit,
					FloorUSD:         ruleCopy.BalanceFloor,
					EstimatedMinutes: &minutes,
					Source:           ruleCopy.BalanceSource,
					Groups:           groupsSnapshot,
					RouteTakeover:    takeoverSnapshot,
					Kind:             "lifetime",
				}})
			}
		}()
	}

	for _, s := range states {
		for _, r := range s.Policy.Rules {
			if r.BalanceSource == "" {
				continue
			}
			if seen[r.ID] {
				continue
			}
			seen[r.ID] = true
			h := s.Health[r.ID]
			if h.BalanceLow && h.Balance != nil {
				claimed, err := model.ClaimLowBalanceAlert(r.ID, r.BalanceSource, h.BalanceAt, now)
				if err != nil {
					common.SysError(err.Error())
				} else if claimed {
					groups, takeover := buildChannelTakeoverSummary(r.ID, states, metas)
					rawAmt := *h.Balance
					rawUnit := h.BalanceUnit
					if strings.EqualFold(r.BalanceCurrency, "CNY") && strings.EqualFold(rawUnit, "USD") {
						rawAmt = *h.Balance * 7
						rawUnit = "CNY"
					}
					var estMin *float64
					if h.BalanceSeconds != nil {
						m := *h.BalanceSeconds / 60
						estMin = &m
					}
					lowItems = append(lowItems, routeBalanceAlertItem{
						ChannelID:        r.ID,
						ChannelName:      metas[r.ID].Name,
						BalanceUSD:       *h.Balance,
						RawAmount:        rawAmt,
						RawUnit:          rawUnit,
						FloorUSD:         r.BalanceFloor,
						EstimatedMinutes: estMin,
						Source:           r.BalanceSource,
						Groups:           groups,
						RouteTakeover:    takeover,
						Kind:             "floor",
					})
				}
			}
			pollChannel(r, h.BalanceAt)
		}
	}
	for _, sc := range standaloneChannels {
		if sc.BalanceSource == "" || seen[sc.ChannelID] {
			continue
		}
		seen[sc.ChannelID] = true
		pollChannel(model.RouteRule{
			ID:              sc.ChannelID,
			BalanceSource:   sc.BalanceSource,
			BalanceCurrency: sc.BalanceCurrency,
			BalanceFloor:    sc.BalanceFloor,
		}, 0)
	}
	if len(lowItems) > 0 {
		go sendBalanceAlertItems(lowItems)
	}
}

func sendBalanceAlertItems(items []routeBalanceAlertItem) {
	if len(items) == 0 {
		return
	}
	root := model.GetRootUser()
	if root == nil || root.Email == "" {
		common.SysError("route balance: missing root email")
		return
	}
	subject, body := buildBalanceAlertEmail(items)
	if err := common.SendEmail(subject, root.Email, body); err != nil {
		common.SysError("route balance email: " + err.Error())
	}
}

func sendBalanceAlert(lines []string) {
	root := model.GetRootUser()
	if root == nil || root.Email == "" {
		common.SysError("route balance: missing root email")
		return
	}
	body := common.WrapPlainEmailHTML("渠道余额预警", strings.Join(lines, "\n"), common.EmailSeverityWarning)
	if err := common.SendEmail("【渠道余额预警】", root.Email, body); err != nil {
		common.SysError("route balance email: " + err.Error())
	}
}

func channelRouteBalance(ctx context.Context, id int, source string) (float64, string, error) {
	ch, err := model.GetChannelById(id, true)
	if err != nil {
		return 0, "", err
	}
	base := strings.TrimSuffix(strings.TrimRight(strings.TrimSpace(ch.GetBaseURL()), "/"), "/v1")
	u, err := url.Parse(base)
	if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return 0, "", errBalanceUnavailable
	}
	if source == "apikeyfan" {
		if u.Host != "api.apikey.fan" {
			return 0, "", errBalanceUnavailable
		}
		base = "https://api.apikey.fan"
	}
	client := *service.GetSSRFProtectedHTTPClient()
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	keys := []string{ch.Key}
	if ch.ChannelInfo.IsMultiKey {
		keys = nil
		var automatic []string
		for i, key := range ch.GetKeys() {
			status, ok := ch.ChannelInfo.MultiKeyStatusList[i]
			if !ok || status == common.ChannelStatusEnabled {
				keys = append(keys, key)
			} else if status == common.ChannelStatusAutoDisabled {
				automatic = append(automatic, key)
			}
		}
		if len(keys) == 0 && ch.Status != common.ChannelStatusEnabled {
			keys = automatic
		}
	}
	// Do not add balances: several keys may share the same wallet.
	minAmount, unit := 0.0, ""
	for _, key := range keys {
		if strings.TrimSpace(key) == "" {
			return 0, "", errBalanceUnavailable
		}
		amount, currency, err := readRouteBalance(ctx, &client, source, base, key)
		if err != nil {
			return 0, "", err
		}
		if unit == "" || unit == "unlimited" {
			minAmount, unit = amount, currency
			continue
		}
		if currency == "unlimited" {
			continue
		}
		if currency != unit {
			return 0, "", errBalanceUnavailable
		}
		minAmount = min(minAmount, amount)
	}
	if unit == "" {
		return 0, "", errBalanceUnavailable
	}
	return minAmount, unit, nil
}

func readRouteBalance(ctx context.Context, client *http.Client, source, base, key string) (float64, string, error) {
	get := func(path string, dst any) error {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, base+path, nil)
		if err != nil {
			return errBalanceUnavailable
		}
		if path != "/api/status" {
			req.Header.Set("Authorization", "Bearer "+key)
		}
		req.Header.Set("Accept", "application/json")
		resp, err := client.Do(req)
		if err != nil {
			return errBalanceUnavailable
		}
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			return errBalanceUnavailable
		}
		body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20+1))
		if err != nil || len(body) > 1<<20 || common.Unmarshal(body, dst) != nil {
			return errBalanceUnavailable
		}
		return nil
	}
	switch source {
	case "newapi":
		var token struct {
			Code bool `json:"code"`
			Data struct {
				Object    string   `json:"object"`
				Remaining *float64 `json:"total_available"`
				Unlimited bool     `json:"unlimited_quota"`
				User      struct {
					Remaining *float64 `json:"total_available"`
				} `json:"user_quota"`
			} `json:"data"`
		}
		var status struct {
			Data struct {
				Rate float64 `json:"quota_per_unit"`
			} `json:"data"`
		}
		if get("/api/usage/token/", &token) != nil || !token.Code || token.Data.Object != "token_usage" {
			return 0, "", errBalanceUnavailable
		}
		remaining := token.Data.Remaining
		if token.Data.Unlimited {
			remaining = nil
		}
		if user := token.Data.User.Remaining; user != nil && (remaining == nil || *user < *remaining) {
			remaining = user
		}
		if remaining == nil || get("/api/status", &status) != nil || status.Data.Rate <= 0 {
			return 0, "", errBalanceUnavailable
		}
		amount := *remaining / status.Data.Rate
		if math.IsInf(amount, 0) {
			return 0, "", errBalanceUnavailable
		}
		return amount, "USD", nil
	case "billing":
		var sub struct {
			Limit *float64 `json:"hard_limit_usd"`
		}
		var usage struct {
			Total *float64 `json:"total_usage"`
		}
		if get("/v1/dashboard/billing/subscription", &sub) != nil || sub.Limit == nil || get("/v1/dashboard/billing/usage", &usage) != nil || usage.Total == nil || *usage.Total < 0 {
			return 0, "", errBalanceUnavailable
		}
		if *sub.Limit == 100000000 {
			return 0, "", errBalanceUnavailable
		}
		amount := *sub.Limit - *usage.Total/100
		if math.IsInf(amount, 0) {
			return 0, "", errBalanceUnavailable
		}
		return amount, "upstream", nil
	case "sub2api", "apikeyfan", "change2pro":
		var resp struct {
			Valid        *bool          `json:"isValid"`
			Active       *bool          `json:"is_active"`
			Remaining    *float64       `json:"remaining"`
			Balance      *float64       `json:"balance"`
			Subscription map[string]any `json:"subscription"`
			Quota        struct {
				Remaining *float64 `json:"remaining"`
			} `json:"quota"`
			Unit string `json:"unit"`
		}
		if get("/v1/usage", &resp) != nil {
			return 0, "", errBalanceUnavailable
		}
		resp.Unit = strings.ToUpper(strings.TrimSpace(resp.Unit))
		if resp.Unit == "RMB" {
			resp.Unit = "CNY"
		}
		if resp.Unit != "" && resp.Unit != "USD" && resp.Unit != "CNY" {
			return 0, "", errBalanceUnavailable
		}
		if (resp.Valid != nil && !*resp.Valid) || (resp.Active != nil && !*resp.Active) {
			return 0, "", errBalanceUnavailable
		}
		// Change2Pro already deducts holds and applies both wallet and key caps.
		if source == "change2pro" {
			if resp.Active == nil || !*resp.Active || resp.Unit == "" || resp.Remaining == nil || *resp.Remaining < 0 {
				return 0, "", errBalanceUnavailable
			}
			return *resp.Remaining, resp.Unit, nil
		}
		if resp.Subscription != nil && resp.Remaining != nil && *resp.Remaining == -1 {
			return 0, "unlimited", nil
		}
		if resp.Unit == "" {
			resp.Unit = "USD"
		}
		for _, v := range []*float64{resp.Remaining, resp.Quota.Remaining, resp.Balance} {
			if v != nil {
				return *v, resp.Unit, nil
			}
		}
	}
	return 0, "", errBalanceUnavailable
}
