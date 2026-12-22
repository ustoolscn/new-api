package controller

import (
	"bytes"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestInvoiceReviewDeliversOnePrivateDocument(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	old := model.DB
	model.DB = db
	t.Cleanup(func() { model.DB = old; _ = sqlDB.Close() })
	require.NoError(t, db.AutoMigrate(&model.InvoiceRequest{}, &model.InvoiceRequestItem{}, &model.InvoiceDocument{}, &model.TopUp{}))
	const owner, admin = 44, 77
	for i := 1; i <= 2; i++ {
		require.NoError(t, db.Create(&model.InvoiceRequest{Id: i, UserId: owner, Status: model.InvoiceRequestStatusPending}).Error)
		require.NoError(t, db.Create(&model.TopUp{Id: i, UserId: owner, TradeNo: common.GetUUID(), InvoiceRequestId: i, Status: common.TopUpStatusSuccess}).Error)
		require.NoError(t, db.Create(&model.InvoiceRequestItem{InvoiceRequestId: i, TopUpId: i}).Error)
	}
	route := gin.New()
	route.Use(func(c *gin.Context) {
		c.Set("id", admin)
		if c.Param("role") == "owner" {
			c.Set("id", owner)
		}
	})
	route.POST("/review/:id", AdminReviewInvoiceRequest)
	route.POST("/upload/:id", AdminUploadInvoice)
	route.GET("/:role/:id/file", GetInvoiceDocument)
	route.GET("/admin/:id/file", AdminGetInvoiceDocument)
	submit := func(req *http.Request) bool {
		t.Helper()
		w := httptest.NewRecorder()
		route.ServeHTTP(w, req)
		require.Equal(t, http.StatusOK, w.Code)
		var res struct {
			Success bool `json:"success"`
		}
		require.NoError(t, common.Unmarshal(w.Body.Bytes(), &res))
		return res.Success
	}
	upload := func(name, content, action string) bool {
		t.Helper()
		var body bytes.Buffer
		writer := multipart.NewWriter(&body)
		require.NoError(t, writer.WriteField("action", action))
		require.NoError(t, writer.WriteField("remark", "checked"))
		part, err := writer.CreateFormFile("file", name)
		require.NoError(t, err)
		_, err = part.Write([]byte(content))
		require.NoError(t, err)
		require.NoError(t, writer.Close())
		req := httptest.NewRequest(http.MethodPost, "/upload/1", &body)
		req.Header.Set("Content-Type", writer.FormDataContentType())
		return submit(req)
	}
	read := func(role string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		route.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/"+role+"/1/file", nil))
		return w
	}
	const pdf = "%PDF-1.7\n%%EOF\n"
	assert.False(t, upload("fake.pdf", "html", "approve"))
	assert.False(t, upload("file.html", pdf, "approve"))
	assert.False(t, upload("invoice.pdf", pdf, "issue"))
	assert.False(t, submit(httptest.NewRequest(http.MethodPost, "/review/1", strings.NewReader(`{"action":"approve"}`))))
	assert.Equal(t, http.StatusNotFound, read("owner").Code)
	require.True(t, upload("invoice.PDF", pdf, "approve"))
	var saved model.InvoiceRequest
	require.NoError(t, db.First(&saved, 1).Error)
	assert.Equal(t, model.InvoiceRequestStatusIssued, saved.Status)
	assert.True(t, saved.HasFile)
	assert.Equal(t, admin, saved.ReviewedBy)
	assert.Equal(t, "checked", saved.ReviewRemark)
	assert.Positive(t, saved.ReviewedAt)
	assert.Equal(t, saved.ReviewedAt, saved.IssuedAt)
	assert.False(t, upload("other.pdf", "%PDF-1.5\n%%EOF", "approve"))
	assert.Equal(t, http.StatusNotFound, read("other").Code)
	for _, role := range []string{"owner", "admin"} {
		w := read(role)
		assert.Equal(t, http.StatusOK, w.Code)
		assert.Equal(t, pdf, w.Body.String())
		assert.Contains(t, w.Header().Get("Content-Disposition"), "attachment")
		assert.Contains(t, w.Header().Get("Cache-Control"), "no-store")
		assert.Equal(t, "application/pdf", w.Header().Get("Content-Type"))
	}
	require.NoError(t, model.SetInvoiceURL(1, admin, "https://example.org/a.pdf"))
	assert.Equal(t, http.StatusNotFound, read("owner").Code)
	var count int64
	require.NoError(t, db.Model(&model.InvoiceDocument{}).Count(&count).Error)
	assert.Zero(t, count)
	require.True(t, upload("next.pdf", pdf, "issue"))
	require.NoError(t, db.First(&saved, 1).Error)
	assert.Empty(t, saved.InvoiceURL)

	const approve = `{"action":"approve","invoice_url":"https://example.org/b.pdf"}`
	require.NoError(t, db.Model(&model.TopUp{}).Where("id = ?", 2).Update("refund_status", model.RefundProcessing).Error)
	assert.False(t, submit(httptest.NewRequest(http.MethodPost, "/review/2", strings.NewReader(approve))))
	require.NoError(t, db.Model(&model.TopUp{}).Where("id = ?", 2).Update("refund_status", model.RefundFailed).Error)
	require.True(t, submit(httptest.NewRequest(http.MethodPost, "/review/2", strings.NewReader(approve))))
	var linked model.InvoiceRequest
	require.NoError(t, db.First(&linked, 2).Error)
	assert.Equal(t, model.InvoiceRequestStatusIssued, linked.Status)
	assert.Equal(t, "https://example.org/b.pdf", linked.InvoiceURL)
	assert.False(t, linked.HasFile)
}
