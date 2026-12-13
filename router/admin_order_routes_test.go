package router

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/require"
)

func TestAdminOrderRoutesRejectCustomer(t *testing.T) {
	router, _ := setupOAuthTokenRoutes(t)
	login := httptest.NewRecorder()
	router.ServeHTTP(login, httptest.NewRequest(http.MethodGet, "/test-login", nil))
	require.Equal(t, http.StatusNoContent, login.Code)
	cookies := login.Result().Cookies()
	require.NotEmpty(t, cookies)

	for _, tc := range []struct {
		method, path string
		removed      bool
	}{
		{http.MethodGet, "/api/user/orders/1/refund", true},
		{http.MethodPost, "/api/user/orders/1/refund", true},
		{http.MethodGet, "/api/user/topup?user_id=1", false},
		{http.MethodGet, "/api/user/topup/1/refund", false},
		{http.MethodPost, "/api/user/topup/1/refund", false},
	} {
		t.Run(tc.method+tc.path, func(t *testing.T) {
			request := httptest.NewRequest(tc.method, tc.path, nil)
			request.Header.Set("New-Api-User", "2")
			for _, cookie := range cookies {
				request.AddCookie(cookie)
			}
			response := httptest.NewRecorder()
			router.ServeHTTP(response, request)
			if tc.removed {
				require.Equal(t, http.StatusNotFound, response.Code)
				return
			}
			var result map[string]any
			require.NoError(t, common.Unmarshal(response.Body.Bytes(), &result))
			require.Equal(t, false, result["success"])
			require.Empty(t, response.Header().Get("Auth-Version"))
			require.Nil(t, result["data"])
		})
	}
}
