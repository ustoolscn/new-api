package router

import (
	"net/http"
	"reflect"
	"testing"

	"github.com/QuantumNous/new-api/controller"
	"github.com/QuantumNous/new-api/service/authz"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestGroupRoutingPermissions(t *testing.T) {
	assertChannelRoutePermission(t, http.MethodGet, "/group-routing", authz.RoutingRead, controller.GetGroupRouting)
	assertChannelRoutePermission(t, http.MethodPut, "/group-routing", authz.RoutingWrite, controller.SaveGroupRouting)
	assertChannelRoutePermission(t, http.MethodGet, "/group-routing/strategies", authz.RoutingRead, controller.GetRouteStrategies)
	assertChannelRoutePermission(t, http.MethodPut, "/group-routing/strategies", authz.RoutingWrite, controller.SaveRouteStrategy)
	assertChannelRoutePermission(t, http.MethodDelete, "/group-routing/strategies", authz.RoutingWrite, controller.DeleteRouteStrategy)
	assertChannelRoutePermission(t, http.MethodGet, "/:id/probe-settings", authz.ChannelRead, controller.GetChannelProbeSettings)
	assertChannelRoutePermission(t, http.MethodPut, "/:id/probe-settings", authz.RoutingWrite, controller.SaveChannelProbeSettings)
	assertChannelRoutePermission(t, http.MethodPost, "/:id/probe-settings/test-balance", authz.ChannelOperate, controller.TestChannelBalanceSource)
	assertChannelRoutePermission(t, http.MethodGet, "/iq-questions", authz.ChannelRead, controller.GetIQQuestionBank)
	assertChannelRoutePermission(t, http.MethodPut, "/iq-questions", authz.RoutingWrite, controller.SaveIQQuestionBank)
	assertChannelRoutePermission(t, http.MethodPost, "/iq-probe/test", authz.ChannelOperate, controller.TestChannelIQProbe)
}

func TestChannelStatusRoutesUseOperatePermission(t *testing.T) {
	assertChannelRoutePermission(t, http.MethodGet, "/iq-test", authz.IQRead, controller.GetPelicanSchedule)
	assertChannelRoutePermission(t, http.MethodPut, "/iq-test", authz.IQWrite, controller.UpdatePelicanSchedule)
	assertChannelRoutePermission(t, http.MethodPost, "/iq-test/run", authz.IQWrite, controller.RunPelicanNow)
	assertChannelRoutePermission(t, http.MethodGet, "/iq-test/results", authz.IQRead, controller.GetAdminPelicanResults)
	assertChannelRoutePermission(t, http.MethodPost, "/iq-test/results/:id/:action", authz.IQWrite, controller.ModeratePelicanResult)
	assertChannelRoutePermission(t, http.MethodPost, "/:id/status", authz.ChannelOperate, controller.UpdateChannelStatus)
	assertChannelRoutePermission(t, http.MethodPost, "/status/batch", authz.ChannelOperate, controller.BatchUpdateChannelStatus)
	assertChannelRoutePermission(t, http.MethodPut, "/", authz.ChannelWrite, controller.UpdateChannel)
}

func TestChannelUsageRoutesUseReadPermission(t *testing.T) {
	assertChannelRoutePermission(t, http.MethodGet, "/:id/usage", authz.ChannelRead, controller.GetChannelUsage)
	assertChannelRoutePermission(t, http.MethodGet, "/tag/usage", authz.ChannelRead, controller.GetTagChannelUsage)
}

func TestChannelDeleteRoutesUseSensitiveWritePermission(t *testing.T) {
	assertChannelRoutePermission(t, http.MethodDelete, "/:id", authz.ChannelSensitiveWrite, controller.DeleteChannel)
	assertChannelRoutePermission(t, http.MethodPost, "/batch", authz.ChannelSensitiveWrite, controller.DeleteChannelBatch)
	assertChannelRoutePermission(t, http.MethodDelete, "/disabled", authz.ChannelSensitiveWrite, controller.DeleteDisabledChannel)
	assertChannelRoutePermission(t, http.MethodPut, "/", authz.ChannelWrite, controller.UpdateChannel)
	assertChannelRoutePermission(t, http.MethodPut, "/tag", authz.ChannelWrite, controller.EditTagChannels)
	assertChannelRoutePermission(t, http.MethodPost, "/batch/tag", authz.ChannelWrite, controller.BatchSetChannelTag)
}

func TestChannelStatusRoutesRegisterWithoutConflict(t *testing.T) {
	gin.SetMode(gin.TestMode)
	engine := gin.New()
	api := engine.Group("/api")

	require.NotPanics(t, func() {
		registerChannelRoutes(api)
	})
}

func assertChannelRoutePermission(t *testing.T, method string, path string, permission authz.Permission, handler any) {
	t.Helper()
	for _, route := range channelPermissionRoutes {
		if route.method == method && route.path == path {
			assert.Equal(t, permission, route.permission)
			assert.Equal(t, reflect.ValueOf(handler).Pointer(), reflect.ValueOf(route.handler).Pointer())
			return
		}
	}
	t.Fatalf("route %s %s not found", method, path)
}
