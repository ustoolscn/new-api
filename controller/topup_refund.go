package controller

import (
	"strconv"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"

	"github.com/gin-gonic/gin"
)

func AdminPreviewEpayRefund(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	if c.GetInt("role") < common.RoleAdminUser || !model.IsAdmin(c.GetInt("id")) {
		common.ApiErrorMsg(c, "仅管理员可操作退款")
		return
	}
	orderID, _ := strconv.Atoi(c.Param("id"))
	quote, err := service.PreviewEpayRefund(c.GetInt("id"), orderID)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, quote)
}

func AdminSubmitEpayRefund(c *gin.Context) {
	if c.GetInt("role") < common.RoleAdminUser || !model.IsAdmin(c.GetInt("id")) {
		common.ApiErrorMsg(c, "仅管理员可操作退款")
		return
	}
	orderID, _ := strconv.Atoi(c.Param("id"))
	var confirmation model.RefundQuote
	if err := common.DecodeJson(c.Request.Body, &confirmation); err != nil || confirmation.TradeNo == "" || confirmation.RefundCents <= 0 || confirmation.RefundQuota <= 0 {
		common.ApiErrorMsg(c, "请先确认退款金额和收回额度")
		return
	}
	status, err := service.SubmitEpayRefund(c.Request.Context(), c.GetInt("id"), orderID, confirmation)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"status": status})
}

func PendingEpayRefunds(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	page := common.GetPageQuery(c)
	var rows []model.TopUpRefund
	var count int64
	query := model.DB.Model(&model.TopUpRefund{}).Where("status IN ?", []string{model.RefundProcessing, model.RefundReview})
	if err := query.Count(&count).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	if err := query.Order("id ASC").Offset(page.GetStartIdx()).Limit(page.GetPageSize()).Find(&rows).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	page.SetTotal(int(count))
	page.SetItems(rows)
	common.ApiSuccess(c, page)
}

func ReconcileEpayRefund(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	var input struct {
		Status string `json:"status"`
	}
	if err := common.DecodeJson(c.Request.Body, &input); err != nil || (input.Status != model.RefundSuccess && input.Status != model.RefundFailed) || c.GetInt("id") <= 0 {
		common.ApiErrorMsg(c, "请确认网关最终退款结果")
		return
	}
	if err := model.ResolveEpayRefund(id, input.Status, c.GetInt("id")); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, nil)
}
