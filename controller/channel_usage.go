package controller

import (
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
)

func parseChannelUsageTimeRange(c *gin.Context) (int64, int64, bool) {
	startTimestamp, err := strconv.ParseInt(strings.TrimSpace(c.Query("start_timestamp")), 10, 64)
	if err != nil || startTimestamp <= 0 {
		common.ApiErrorMsg(c, "invalid start_timestamp")
		return 0, 0, false
	}
	endTimestamp, err := strconv.ParseInt(strings.TrimSpace(c.Query("end_timestamp")), 10, 64)
	if err != nil || endTimestamp <= 0 {
		common.ApiErrorMsg(c, "invalid end_timestamp")
		return 0, 0, false
	}
	if err := model.ValidateChannelUsageRange(startTimestamp, endTimestamp); err != nil {
		common.ApiErrorMsg(c, err.Error())
		return 0, 0, false
	}
	return startTimestamp, endTimestamp, true
}

func GetChannelUsage(c *gin.Context) {
	channelID, err := strconv.Atoi(c.Param("id"))
	if err != nil || channelID <= 0 {
		common.ApiErrorMsg(c, "invalid channel id")
		return
	}
	startTimestamp, endTimestamp, ok := parseChannelUsageTimeRange(c)
	if !ok {
		return
	}

	report, err := model.GetChannelUsageReport(channelID, startTimestamp, endTimestamp)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, report)
}

func GetTagChannelUsage(c *gin.Context) {
	tag := strings.TrimSpace(c.Query("tag"))
	if tag == "" {
		common.ApiErrorMsg(c, "tag is required")
		return
	}
	startTimestamp, endTimestamp, ok := parseChannelUsageTimeRange(c)
	if !ok {
		return
	}

	report, err := model.GetTagChannelUsageReport(tag, startTimestamp, endTimestamp)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, report)
}
