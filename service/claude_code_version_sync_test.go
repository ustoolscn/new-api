package service

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestFetchLatestClaudeCodeVersionPrimaryAndFallback(t *testing.T) {
	officialSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte("2.1.399\n"))
	}))
	defer officialSrv.Close()

	npmSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"version":"2.1.388"}`))
	}))
	defer npmSrv.Close()

	ver, source, err := fetchLatestClaudeCodeVersion(context.Background(), officialSrv.URL, npmSrv.URL)
	require.NoError(t, err)
	require.Equal(t, "2.1.399", ver)
	require.Equal(t, "official", source)

	// When official fails, falls back to npm
	failingOfficial := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusBadGateway)
	}))
	defer failingOfficial.Close()

	ver, source, err = fetchLatestClaudeCodeVersion(context.Background(), failingOfficial.URL, npmSrv.URL)
	require.NoError(t, err)
	require.Equal(t, "2.1.388", ver)
	require.Equal(t, "npm", source)
}
