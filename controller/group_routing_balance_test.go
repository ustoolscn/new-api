package controller

import (
	"context"
	"github.com/stretchr/testify/require"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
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
