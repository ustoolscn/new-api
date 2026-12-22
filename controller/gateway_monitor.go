package controller

import (
	"net/http"
	"strconv"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/pkg/gatewaymetrics"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
)

func GatewayMonitorReport(c *gin.Context) {
	c.Header("Cache-Control", "private, no-store")
	minutes, err := strconv.Atoi(c.DefaultQuery("minutes", "60"))
	if err != nil || (minutes != 15 && minutes != 60 && minutes != 360 && minutes != 1440) {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "Invalid monitor window"})
		return
	}
	report, err := gatewaymetrics.Read(minutes)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, report)
}

// A small authenticated request measures this browser's round trip,
// including proxying and authentication. It never downloads a test file.
func GatewayMonitorPing(c *gin.Context) {
	c.Header("Cache-Control", "private, no-store")
	c.Status(http.StatusNoContent)
}

func GatewayMonitorResources(c *gin.Context) {
	c.Header("Cache-Control", "private, no-store")
	resources, err := service.MonitorSystemResources(c.GetInt("role") == common.RoleRootUser)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, resources)
}
