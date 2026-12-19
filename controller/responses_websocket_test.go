package controller

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/types"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestResponsesWSRequestRunner_AuthAndHeaderSanitization(t *testing.T) {
	gin.SetMode(gin.TestMode)

	prevDB := model.DB
	prevRedis := common.RedisEnabled
	common.RedisEnabled = false
	db, err := gorm.Open(sqlite.Open("file:ws_runner_test?mode=memory&cache=shared"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.Token{}))
	model.DB = db
	defer func() {
		model.DB = prevDB
		common.RedisEnabled = prevRedis
	}()

	require.NoError(t, db.Create(&model.User{
		Id:       7,
		Username: "ws_user",
		Status:   common.UserStatusEnabled,
		Quota:    10_000_000,
		Group:    "default",
	}).Error)
	require.NoError(t, db.Create(&model.Token{
		Id:             7,
		UserId:         7,
		Key:            "validwstokenkey123456",
		Status:         common.TokenStatusEnabled,
		Name:           "ws-key",
		UnlimitedQuota: true,
		Group:          "default",
	}).Error)

	t.Run("invalid token returns 401", func(t *testing.T) {
		rec := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(rec)
		req := httptest.NewRequest(http.MethodGet, "/v1/responses", nil)
		req.Header.Set("Authorization", "Bearer sk-nonexistent")
		c.Request = req

		runner := newResponsesWSRequestRunner(c)
		apiErr := runner(httptest.NewRequest(http.MethodPost, "/v1/responses", nil), "req-invalid", func(turnCtx *gin.Context) *types.NewAPIError {
			t.Fatal("handler should not run for invalid token")
			return nil
		})
		require.NotNil(t, apiErr)
		require.Equal(t, http.StatusUnauthorized, apiErr.StatusCode)
	})

	t.Run("valid token passes auth and strips websocket upgrade headers", func(t *testing.T) {
		rec := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(rec)
		req := httptest.NewRequest(http.MethodGet, "/v1/responses", nil)
		req.Header.Set("Authorization", "Bearer sk-validwstokenkey123456")
		req.Header.Set("Upgrade", "websocket")
		req.Header.Set("Connection", "Upgrade")
		req.Header.Set("Sec-WebSocket-Key", "dGhlIHNhbXBsZSBub25jZQ==")
		req.Header.Set("OpenAI-Beta", "responses_websockets=2026-02-06")
		c.Request = req

		runner := newResponsesWSRequestRunner(c)
		called := false
		apiErr := runner(httptest.NewRequest(http.MethodPost, "/v1/responses", nil), "req-valid", func(turnCtx *gin.Context) *types.NewAPIError {
			called = true
			require.Equal(t, 7, turnCtx.GetInt("id"))
			require.Empty(t, turnCtx.Request.Header.Get("Upgrade"))
			require.Empty(t, turnCtx.Request.Header.Get("Connection"))
			require.Empty(t, turnCtx.Request.Header.Get("Sec-WebSocket-Key"))
			require.Equal(t, "responses_websockets=2026-02-06", turnCtx.Request.Header.Get("OpenAI-Beta"))
			return nil
		})
		require.Nil(t, apiErr)
		require.True(t, called)
	})
}
