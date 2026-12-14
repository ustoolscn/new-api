package controller

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/types"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestChannelErrorLogUsesSelectedGroup(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	t.Cleanup(func() { _ = sqlDB.Close() })
	require.NoError(t, db.AutoMigrate(&model.Log{}))
	oldDB, enabled := model.LOG_DB, constant.ErrorLogEnabled
	t.Cleanup(func() { model.LOG_DB, constant.ErrorLogEnabled = oldDB, enabled })
	model.LOG_DB, constant.ErrorLogEnabled = db, true

	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", nil)
	for _, tc := range []struct{ group, selected, want string }{
		{"direct", "", "direct"},
		{"auto", "", "auto"},
		{"auto", "GPT【图】", "GPT【图】"},
		{"auto", "fallback", "fallback"},
	} {
		common.SetContextKey(c, constant.ContextKeyUsingGroup, tc.group)
		common.SetContextKey(c, constant.ContextKeyAutoGroup, tc.selected)
		processChannelError(c, types.ChannelError{}, types.WithOpenAIError(types.OpenAIError{
			Code: "upstream_error", Type: "server_error", Message: "The prompt may violate our guardrails around violence.",
		}, http.StatusBadRequest))
		var log model.Log
		require.NoError(t, db.Last(&log).Error)
		require.Equal(t, tc.want, log.Group)
		var other struct {
			AdminInfo map[string]any `json:"admin_info"`
		}
		require.NoError(t, common.UnmarshalJsonStr(log.Other, &other))
		require.Equal(t, "server_error", other.AdminInfo["upstream_error_type"])
		require.Equal(t, tc.group, c.GetString("group"))
	}
}

func TestShouldRetryStopsAfterClientCancellation(t *testing.T) {
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	requestCtx, cancel := context.WithCancel(context.Background())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", nil).WithContext(requestCtx)
	cancel()

	err := types.NewOpenAIError(errors.New("upstream unavailable"), types.ErrorCodeBadResponseStatusCode, http.StatusBadGateway)
	require.False(t, shouldRetry(c, err, 2))
}

func TestKeepLastRelayErrorOnChannelExhausted(t *testing.T) {
	lastErr := types.NewOpenAIError(errors.New("upstream real error"), types.ErrorCodeBadResponseStatusCode, http.StatusBadGateway)
	channelErr := types.NewError(errors.New("group has no available channel"), types.ErrorCodeGetChannelFailed, types.ErrOptionWithSkipRetry())

	got := keepLastRelayErrorOnChannelExhausted(lastErr, channelErr)
	if got != lastErr {
		t.Fatalf("expected last relay error to be preserved, got %v", got)
	}
}

func TestKeepLastRelayErrorOnChannelExhaustedReturnsChannelErrorWithoutLastError(t *testing.T) {
	channelErr := types.NewError(errors.New("group has no available channel"), types.ErrorCodeGetChannelFailed, types.ErrOptionWithSkipRetry())

	got := keepLastRelayErrorOnChannelExhausted(nil, channelErr)
	if got != channelErr {
		t.Fatalf("expected channel error when no previous relay error exists, got %v", got)
	}
}
