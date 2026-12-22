package controller

import (
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"

	"github.com/gin-gonic/gin"
)

type createInvoiceRequestRequest struct {
	InvoiceTitle string `json:"invoice_title"`
	TopUpIds     []int  `json:"top_up_ids"`
}

type reviewInvoiceRequestRequest struct {
	Action     string `json:"action"`
	Remark     string `json:"remark"`
	InvoiceURL string `json:"invoice_url"`
}

type issueInvoiceRequestRequest struct {
	InvoiceURL string `json:"invoice_url"`
}

func GetUserOrders(c *gin.Context) {
	pageInfo := common.GetPageQuery(c)
	result, err := model.GetUserOrders(c.GetInt("id"), c.Query("keyword"), pageInfo)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, result)
}

func GetUserInvoiceRequests(c *gin.Context) {
	pageInfo := common.GetPageQuery(c)
	result, err := model.GetUserInvoiceRequests(c.GetInt("id"), c.Query("status"), pageInfo)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, result)
}

func CreateInvoiceRequest(c *gin.Context) {
	var request createInvoiceRequestRequest
	if err := common.DecodeJson(c.Request.Body, &request); err != nil {
		common.ApiErrorMsg(c, "发票申请参数无效")
		return
	}
	invoiceRequest, err := model.CreateInvoiceRequest(c.GetInt("id"), request.InvoiceTitle, request.TopUpIds)
	if err != nil {
		var conflict *model.InvoiceOrderConflict
		if errors.As(err, &conflict) {
			c.JSON(http.StatusOK, gin.H{
				"success":                false,
				"message":                conflict.Error(),
				"unavailable_top_up_ids": conflict.TopUpIDs,
			})
			return
		}
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, invoiceRequest)
}

func AdminGetInvoiceRequests(c *gin.Context) {
	pageInfo := common.GetPageQuery(c)
	result, err := model.GetAdminInvoiceRequests(c.Query("status"), pageInfo)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, result)
}

func AdminReviewInvoiceRequest(c *gin.Context) {
	requestId, err := strconv.Atoi(c.Param("id"))
	if err != nil || requestId <= 0 {
		common.ApiErrorMsg(c, "发票申请编号无效")
		return
	}

	var request reviewInvoiceRequestRequest
	if err := common.DecodeJson(c.Request.Body, &request); err != nil {
		common.ApiErrorMsg(c, "审核参数无效")
		return
	}
	action := strings.ToLower(strings.TrimSpace(request.Action))
	if action != "approve" && action != "reject" {
		common.ApiErrorMsg(c, "审核操作必须为 approve 或 reject")
		return
	}
	if action == "approve" {
		err = model.DeliverInvoice(requestId, c.GetInt("id"), model.InvoiceDelivery{Approve: true, URL: request.InvoiceURL, Remark: request.Remark})
	} else {
		err = model.ReviewInvoiceRequest(requestId, c.GetInt("id"), false, request.Remark)
	}
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, nil)
}

func AdminSetInvoiceURL(c *gin.Context) {
	requestId, err := strconv.Atoi(c.Param("id"))
	if err != nil || requestId <= 0 {
		common.ApiErrorMsg(c, "发票申请编号无效")
		return
	}

	var request issueInvoiceRequestRequest
	if err := common.DecodeJson(c.Request.Body, &request); err != nil {
		common.ApiErrorMsg(c, "发票下载地址参数无效")
		return
	}

	if err := model.SetInvoiceURL(requestId, c.GetInt("id"), request.InvoiceURL); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, nil)
}

func AdminUploadInvoice(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "发票申请编号无效")
		return
	}
	const limit = model.MaxInvoicePDFBytes + 64<<10
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, limit)
	if err := c.Request.ParseMultipartForm(limit); err != nil {
		common.ApiErrorMsg(c, "请上传不超过 10 MB 的 PDF 文件")
		return
	}
	form := c.Request.MultipartForm
	defer form.RemoveAll()
	action := form.Value["action"]
	files := form.File["file"]
	if len(action) != 1 || (action[0] != "approve" && action[0] != "issue") || len(form.File) != 1 || len(files) != 1 || len(form.Value["invoice_url"]) != 0 ||
		files[0].Size <= 0 || files[0].Size > model.MaxInvoicePDFBytes || !strings.HasSuffix(strings.ToLower(files[0].Filename), ".pdf") {
		common.ApiErrorMsg(c, "请选择一份不超过 10 MB 的 PDF 发票")
		return
	}
	file, err := files[0].Open()
	if err != nil {
		common.ApiErrorMsg(c, "无法读取发票文件")
		return
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, model.MaxInvoicePDFBytes+1))
	if err != nil {
		common.ApiErrorMsg(c, "无法读取发票文件")
		return
	}
	err = model.DeliverInvoice(id, c.GetInt("id"), model.InvoiceDelivery{
		Approve: action[0] == "approve", Remark: c.Request.PostFormValue("remark"), PDF: data,
	})
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, nil)
}

func GetInvoiceDocument(c *gin.Context) {
	downloadInvoice(c, false)
}

func AdminGetInvoiceDocument(c *gin.Context) {
	downloadInvoice(c, true)
}

func downloadInvoice(c *gin.Context, admin bool) {
	c.Header("Cache-Control", "private, no-store")
	id, _ := strconv.Atoi(c.Param("id"))
	data, err := model.ReadInvoiceDocument(id, c.GetInt("id"), admin)
	if err != nil {
		c.AbortWithStatus(http.StatusNotFound)
		return
	}
	c.Header("Content-Disposition", fmt.Sprintf(`attachment; filename="invoice-%d.pdf"`, id))
	c.Header("X-Content-Type-Options", "nosniff")
	c.Header("Content-Security-Policy", "sandbox")
	c.Data(http.StatusOK, "application/pdf", data)
}
