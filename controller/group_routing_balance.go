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

// Expose only a stable category and HTTP status. Upstream response bodies,
// request URLs and transport errors can contain credentials.
type balanceReadError struct {
	reason string
	status int
}

func (e *balanceReadError) Error() string { return errBalanceUnavailable.Error() }
func (e *balanceReadError) Unwrap() error { return errBalanceUnavailable }

// Poll each channel once across bindings. Balances inform routing and the
// dashboard, but a low balance or a short lifetime never sends mail.
func scheduleRouteBalances(states []*model.RouteState, now int64) {
	seen := map[int]bool{}
	poll := func(id int, source string, checkedAt int64) {
		if source == "" || seen[id] {
			return
		}
		seen[id] = true
		if now-checkedAt < model.RouteBalanceInterval {
			return
		}
		select {
		case balanceSlots <- struct{}{}:
		default:
			return
		}
		claimed, err := model.ClaimRouteBalance(id, source, now)
		if err != nil {
			common.SysError(err.Error())
		}
		if !claimed {
			<-balanceSlots
			return
		}
		go func() {
			defer func() {
				<-balanceSlots
				if recover() != nil {
					common.SysError("route balance probe failed")
				}
			}()
			ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
			defer cancel()
			amount, unit, err := channelRouteBalance(ctx, id, source)
			if err := model.StoreRouteBalance(id, source, now, amount, unit, err == nil); err != nil {
				common.SysError(err.Error())
			}
		}()
	}
	for _, s := range states {
		for _, r := range s.Policy.Rules {
			poll(r.ID, r.BalanceSource, s.Health[r.ID].BalanceAt)
		}
	}
	channels, err := model.LoadChannelBalanceSchedules()
	if err != nil {
		common.SysError("load channel balance schedules: " + err.Error())
		return
	}
	for _, c := range channels {
		poll(c.ChannelID, c.BalanceSource, 0)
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
		return 0, "", &balanceReadError{reason: "endpoint"}
	}
	if source == "apikeyfan" {
		if u.Host != "api.apikey.fan" {
			return 0, "", &balanceReadError{reason: "endpoint"}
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
			return 0, "", &balanceReadError{reason: "key"}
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
			return 0, "", &balanceReadError{reason: "currency"}
		}
		minAmount = min(minAmount, amount)
	}
	if unit == "" {
		return 0, "", &balanceReadError{reason: "key"}
	}
	return minAmount, unit, nil
}

func readRouteBalance(ctx context.Context, client *http.Client, source, base, key string) (float64, string, error) {
	get := func(path string, dst any) error {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, base+path, nil)
		if err != nil {
			return &balanceReadError{reason: "endpoint"}
		}
		if path != "/api/status" {
			req.Header.Set("Authorization", "Bearer "+key)
		}
		req.Header.Set("Accept", "application/json")
		resp, err := client.Do(req)
		if err != nil {
			if errors.Is(err, context.DeadlineExceeded) {
				return &balanceReadError{reason: "timeout"}
			}
			return &balanceReadError{reason: "network"}
		}
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			return &balanceReadError{reason: "http", status: resp.StatusCode}
		}
		body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20+1))
		if err != nil || len(body) > 1<<20 || common.Unmarshal(body, dst) != nil {
			return &balanceReadError{reason: "format"}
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
		if err := get("/api/usage/token/", &token); err != nil {
			return 0, "", err
		}
		if !token.Code || token.Data.Object != "token_usage" {
			return 0, "", errBalanceUnavailable
		}
		remaining := token.Data.Remaining
		if token.Data.Unlimited {
			remaining = nil
		}
		if user := token.Data.User.Remaining; user != nil && (remaining == nil || *user < *remaining) {
			remaining = user
		}
		if remaining == nil {
			return 0, "", errBalanceUnavailable
		}
		if err := get("/api/status", &status); err != nil {
			return 0, "", err
		}
		if status.Data.Rate <= 0 {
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
		if err := get("/v1/dashboard/billing/subscription", &sub); err != nil {
			return 0, "", err
		}
		if sub.Limit == nil || *sub.Limit == 100000000 {
			return 0, "", errBalanceUnavailable
		}
		if err := get("/v1/dashboard/billing/usage", &usage); err != nil {
			return 0, "", err
		}
		if usage.Total == nil || *usage.Total < 0 {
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
		if err := get("/v1/usage", &resp); err != nil {
			return 0, "", err
		}
		if (resp.Valid != nil && !*resp.Valid) || (resp.Active != nil && !*resp.Active) {
			return 0, "", &balanceReadError{reason: "inactive"}
		}
		resp.Unit = strings.ToUpper(strings.TrimSpace(resp.Unit))
		switch resp.Unit {
		case "RMB", "元", "人民币", "人民币元":
			resp.Unit = "CNY"
		case "美元", "美金":
			resp.Unit = "USD"
		case "", "USD", "CNY":
		default:
			return 0, "", &balanceReadError{reason: "currency"}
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
