package controller

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

func TestRouteBalanceFormats(t *testing.T) {
	for _, tc := range []struct {
		name, source, body string
		want               float64
		unit               string
	}{
		{"key cap", "newapi", `{"code":true,"data":{"object":"token_usage","total_available":250,"user_quota":{"total_available":700}}}`, 2.5, "USD"},
		{"wallet cap", "newapi", `{"code":true,"data":{"object":"token_usage","total_available":600,"user_quota":{"total_available":0}}}`, 0, "USD"},
		{"hidden wallet", "newapi", `{"code":true,"data":{"object":"token_usage","unlimited_quota":true,"total_available":0}}`, 0, ""},
		{"legacy", "billing", `{"hard_limit_usd":12.5}`, 10, "upstream"},
		{"change2pro available", "change2pro", `{"remaining":99.410123,"unit":"USD","is_active":true,"balance":300}`, 99.410123, "USD"},
		{"change2pro spent", "change2pro", `{"remaining":0,"unit":"USD","is_active":true}`, 0, "USD"},
		{"change2pro hidden", "change2pro", `{"unit":"USD","is_active":true,"balance":5}`, 0, ""},
		{"change2pro inactive", "change2pro", `{"remaining":100,"unit":"USD","is_active":false}`, 0, ""},
		{"change2pro CNY", "change2pro", `{"remaining":35,"unit":"CNY","is_active":true}`, 35, "CNY"},
		{"change2pro invalid unit", "change2pro", `{"remaining":5,"unit":"EUR","is_active":true}`, 0, ""},
		{"sub2api RMB", "sub2api", `{"balance":70,"unit":"rmb"}`, 70, "CNY"},
		{"sub2api yuan", "sub2api", `{"balance":102,"remaining":101.9864511,"unit":"元","isValid":true}`, 101.9864511, "CNY"},
		{"sub2api yuan depleted", "sub2api", `{"remaining":0,"unit":" 人民币 "}`, 0, "CNY"},
		{"sub2api localized USD", "sub2api", `{"remaining":3,"unit":"美元"}`, 3, "USD"},
		{"sub2api unsupported", "sub2api", `{"remaining":3,"unit":"积分"}`, 0, ""},
		{"quota", "sub2api", `{"quota":{"remaining":3.1}}`, 3.1, "USD"},
		{"wallet", "apikeyfan", `{"remaining":0,"balance":2,"unit":"USD"}`, 0, "USD"},
		{"subscription", "sub2api", `{"remaining":-1,"subscription":{}}`, 0, "unlimited"},
		{"invalid", "sub2api", `{"isValid":false,"remaining":0}`, 0, ""},
		{"missing", "apikeyfan", `{"error":"unauthorized"}`, 0, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path == "/api/status" {
					if r.Header.Get("Authorization") != "" {
						t.Error("auth leaked to public status")
					}
					io.WriteString(w, `{"data":{"quota_per_unit":100}}`)
					return
				}
				if r.Header.Get("Authorization") != "Bearer mock" {
					t.Error("missing credential")
				}
				if r.URL.Path == "/v1/dashboard/billing/usage" {
					io.WriteString(w, `{"total_usage":250}`)
					return
				}
				paths := map[string]string{"newapi": "/api/usage/token/", "billing": "/v1/dashboard/billing/subscription", "sub2api": "/v1/usage", "apikeyfan": "/v1/usage", "change2pro": "/v1/usage"}
				if r.URL.Path != paths[tc.source] {
					t.Error("wrong endpoint")
				}
				io.WriteString(w, tc.body)
			}))
			defer server.Close()
			amount, unit, err := readRouteBalance(context.Background(), server.Client(), tc.source, server.URL, "mock")
			if tc.unit == "" {
				require.Error(t, err)
				return
			}
			require.NoError(t, err)
			require.Equal(t, tc.want, amount)
			require.Equal(t, tc.unit, unit)
		})
	}
}

type balanceTestTransport func(*http.Request) (*http.Response, error)

func (fn balanceTestTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	return fn(r)
}

func TestBalanceSourcePreviewUsesDraftWithoutSavingOrLeaking(t *testing.T) {
	oldDB, oldLog, oldRedis := model.DB, model.LOG_DB, common.RedisEnabled
	t.Cleanup(func() { model.DB, model.LOG_DB, common.RedisEnabled = oldDB, oldLog, oldRedis })
	db := setupModelListControllerTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.RouteChannelSettings{}, &model.RouteBalance{}))
	base := "https://balance.example.com/v1/"
	ch := model.Channel{Id: 405, Status: common.ChannelStatusEnabled, BaseURL: &base, Key: "private-credential", Balance: 123}
	require.NoError(t, db.Create(&ch).Error)
	saved := model.RouteChannelSettings{ChannelID: ch.Id, BalanceConfigured: true, RouteBalanceConfig: model.RouteBalanceConfig{BalanceSource: "billing", BalanceCurrency: "USD"}}
	require.NoError(t, db.Create(&saved).Error)
	if service.GetSSRFProtectedHTTPClient() == nil {
		service.InitHttpClient()
	}
	client := service.GetSSRFProtectedHTTPClient()
	original := client.Transport
	t.Cleanup(func() { client.Transport = original })
	body := `{"remaining":70,"unit":"元","isValid":true}`
	status, calls := http.StatusOK, 0
	client.Transport = balanceTestTransport(func(req *http.Request) (*http.Response, error) {
		calls++
		require.Equal(t, http.MethodGet, req.Method)
		require.Equal(t, "https://balance.example.com/v1/usage", req.URL.String())
		require.Equal(t, "Bearer private-credential", req.Header.Get("Authorization"))
		if status == 0 {
			return nil, errors.New("private-network-error")
		}
		return &http.Response{StatusCode: status, Header: http.Header{"Location": {"https://other.example.com/private-redirect"}}, Body: io.NopCloser(strings.NewReader(body))}, nil
	})
	request := func(id, raw string, expected int) gjson.Result {
		t.Helper()
		rec := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(rec)
		c.Params = gin.Params{{Key: "id", Value: id}}
		c.Request = httptest.NewRequest(http.MethodPost, "/", strings.NewReader(raw))
		TestChannelBalanceSource(c)
		require.Equal(t, expected, rec.Code)
		require.Equal(t, "no-store", rec.Header().Get("Cache-Control"))
		require.NotContains(t, rec.Body.String(), "private-")
		require.NotContains(t, rec.Body.String(), "example.com")
		return gjson.Get(rec.Body.String(), "data")
	}
	const payload = `{"balance_source":"sub2api","balance_currency":"CNY","base_url":"https://ignored.example.com","key":"ignored"}`
	request("0", payload, http.StatusBadRequest)
	for _, invalid := range []string{`{}`, `{"balance_source":"arbitrary","balance_currency":"CNY"}`, `{"balance_source":"sub2api","balance_currency":"EUR"}`} {
		request("405", invalid, http.StatusBadRequest)
	}
	require.Zero(t, calls)
	got := request("405", payload, http.StatusOK)
	require.True(t, got.Get("available").Bool())
	require.Equal(t, "CNY", got.Get("unit").Str)
	require.Equal(t, 70.0, got.Get("amount").Float())
	require.Equal(t, 10.0, got.Get("amount_usd").Float())
	for _, test := range []struct {
		status       int
		body, reason string
	}{
		{401, "private-error", "http"},
		{302, "", "http"},
		{200, "<html>private-error</html>", "format"},
		{200, `{"unit":"points","remaining":5}`, "currency"},
		{200, `{"isValid":false,"remaining":5}`, "inactive"},
		{200, `{"error":"private-error"}`, "unavailable"},
		{0, "", "network"},
	} {
		status, body = test.status, test.body
		got = request("405", payload, http.StatusOK)
		require.False(t, got.Get("available").Bool())
		require.Equal(t, test.reason, got.Get("reason").Str)
		if test.reason == "http" {
			require.EqualValues(t, status, got.Get("http_status").Int())
		}
	}
	require.Equal(t, 8, calls)
	var current model.RouteChannelSettings
	require.NoError(t, db.First(&current).Error)
	require.Equal(t, saved, current)
	var polls int64
	require.NoError(t, db.Model(&model.RouteBalance{}).Count(&polls).Error)
	require.Zero(t, polls)
	var stored model.Channel
	require.NoError(t, db.First(&stored).Error)
	require.Equal(t, 123.0, stored.Balance)
}

func TestChange2ProUnavailable(t *testing.T) {
	for _, status := range []int{401, 403, 503} {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(status)
			_, _ = io.WriteString(w, `{"remaining":0,"is_active":true,"unit":"USD"}`)
		}))
		_, _, err := readRouteBalance(context.Background(), server.Client(), "change2pro", server.URL, "mock")
		server.Close()
		require.ErrorIs(t, err, errBalanceUnavailable)
	}
}
