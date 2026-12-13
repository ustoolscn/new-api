package service

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestEpayV1Refund(t *testing.T) {
	for _, tc := range []struct {
		name   string
		body   string
		status string
	}{
		{"success", `{"code":0,"msg":"退款成功"}`, model.RefundSuccess},
		{"quoted code", `{"code":"0","msg":"退款成功"}`, model.RefundSuccess},
		{"rejected", `{"code":-1,"msg":"不支持部分退款"}`, model.RefundFailed},
		{"positive failure code", `{"code":1,"msg":"失败"}`, model.RefundFailed},
		{"missing code", `{"msg":"退款成功"}`, model.RefundReview},
		{"null code", `{"code":null}`, model.RefundReview},
		{"malformed code", `{"code":false}`, model.RefundReview},
		{"incomplete reply", `{"code":0`, model.RefundReview},
		{"lost response", "", model.RefundReview},
		{"redirect", "", model.RefundReview},
		{"spent", "", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			truncate(t)
			require.NoError(t, model.DB.AutoMigrate(&model.TopUpRefund{}, &model.ReferralCommission{}, &model.SubscriptionOrder{}, &model.InvoiceRequest{}, &model.SystemInstance{}, &model.Option{}))
			original := *operation_setting.GetPaymentSetting()
			address, pid, key := operation_setting.PayAddress, operation_setting.EpayId, operation_setting.EpayKey
			previousClient := epayRefundHTTP
			t.Cleanup(func() {
				*operation_setting.GetPaymentSetting() = original
				operation_setting.PayAddress, operation_setting.EpayId, operation_setting.EpayKey = address, pid, key
				epayRefundHTTP = previousClient
				require.NoError(t, model.DB.Exec("DELETE FROM top_up_refunds").Error)
				require.NoError(t, model.DB.Where(&model.Option{Key: "payment_setting.epay_refund_enabled"}).Delete(&model.Option{}).Error)
				require.NoError(t, model.DB.Where("node_name IN ?", []string{"node-1", "node-2"}).Delete(&model.SystemInstance{}).Error)
			})
			const testKey = "synthetic-test-key+&=?%"
			var calls atomic.Int32
			server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if calls.Add(1) != 1 {
					t.Error("refund must not be resubmitted or redirected")
					w.WriteHeader(http.StatusConflict)
					return
				}
				assert.Equal(t, http.MethodPost, r.Method)
				assert.Equal(t, "/merchant/api.php?act=refund", r.RequestURI)
				assert.Equal(t, "application/x-www-form-urlencoded", r.Header.Get("Content-Type"))
				assert.NoError(t, r.ParseForm())
				assert.Equal(t, url.Values{
					"pid": {"1234"}, "key": {testKey}, "out_trade_no": {"topup-1"}, "money": {"524.70"},
				}, r.PostForm)
				quota, err := model.GetUserQuota(71, true)
				assert.NoError(t, err)
				assert.Zero(t, quota, "unused credits must be held before sending the refund")
				switch tc.name {
				case "lost response":
					w.WriteHeader(http.StatusBadGateway)
				case "redirect":
					w.Header().Set("Location", "/forward")
					w.WriteHeader(http.StatusTemporaryRedirect)
				default:
					fmt.Fprint(w, tc.body)
				}
			}))
			defer server.Close()
			client := *previousClient
			client.Transport = server.Client().Transport
			epayRefundHTTP = &client
			operation_setting.PayAddress, operation_setting.EpayId, operation_setting.EpayKey = server.URL+"/merchant/", "1234", testKey
			settings := operation_setting.GetPaymentSetting()
			settings.ComplianceConfirmed = true
			settings.ComplianceTermsVersion = operation_setting.CurrentComplianceTermsVersion
			settings.EpayRefundEnabled = false
			seedUser(t, 71, 0)
			order := &model.TopUp{UserId: 71, TradeNo: "topup-1", PaymentProvider: model.PaymentProviderEpay, Status: common.TopUpStatusPending,
				Amount: 100, Money: 600, EpayUnitPrice: 7, EpayMerchant: model.EpayMerchantID(operation_setting.PayAddress, "1234")}
			require.NoError(t, order.Insert())
			require.NoError(t, model.RechargeEpay(order.TradeNo, "alipay", "", "600.00", order.EpayMerchant, "platform-1"))
			require.NoError(t, model.DecreaseUserQuota(71, common.QuotaFromFloat(10*common.QuotaPerUnit), true))
			_, err := PreviewEpayRefund(10, order.Id)
			require.Error(t, err)
			settings.EpayRefundEnabled = true
			if tc.name == "success" {
				batch := common.BatchUpdateEnabled
				common.BatchUpdateEnabled = true
				t.Cleanup(func() {
					model.FlushBatchUpdates()
					model.DisarmWalletGuards()
					common.BatchUpdateEnabled = batch
				})
				require.True(t, model.ArmWalletGuards())
			}
			require.NoError(t, model.DB.Create(&model.Option{Key: "payment_setting.epay_refund_enabled", Value: "true"}).Error)
			ready := SystemInstanceInfo{Runtime: SystemInstanceRuntimeInfo{RefundGuardReady: true}}
			require.NoError(t, model.UpsertSystemInstance("node-1", ready, 1, common.GetTimestamp()))
			require.NoError(t, model.UpsertSystemInstance("node-2", SystemInstanceInfo{}, 1, common.GetTimestamp()))
			_, err = PreviewEpayRefund(10, order.Id)
			require.ErrorContains(t, err, "各节点")
			require.NoError(t, model.UpsertSystemInstance("node-2", ready, 1, common.GetTimestamp()))
			if tc.name == "spent" {
				require.NoError(t, model.DecreaseUserQuota(71, common.QuotaFromFloat(80*common.QuotaPerUnit), true))
			}
			orders, err := model.GetUserOrders(71, "", &common.PageInfo{Page: 1, PageSize: 20})
			require.NoError(t, err)
			userOrder := orders.Items.([]model.UserOrder)[0]
			assert.Empty(t, userOrder.RefundStatus)
			adminOrder := model.GetTopUpById(order.Id)
			require.NotNil(t, adminOrder)
			adminRows := []model.AdminTopUp{{TopUp: *adminOrder}}
			model.MarkAdminRefundOptions(adminRows)
			assert.True(t, adminRows[0].RefundAvailable)
			quote, err := PreviewEpayRefund(10, order.Id)
			if tc.name == "spent" {
				require.Error(t, err)
				assert.Zero(t, calls.Load())
				return
			}
			require.NoError(t, err)
			ctx := context.Background()
			if tc.name == "success" {
				end, err := model.TrackWalletRequest(71)
				require.NoError(t, err)
				end()
				_, err = SubmitEpayRefund(ctx, 10, order.Id, *quote)
				require.ErrorContains(t, err, "待结算")
				require.True(t, model.FlushBatchUpdates())
				assert.Zero(t, calls.Load())
			}
			modified := *quote
			modified.RefundCents = quote.GrossRefundCents
			modified.FeeCents = 0
			_, err = SubmitEpayRefund(ctx, 10, order.Id, modified)
			require.Error(t, err)
			_, err = SubmitEpayRefund(ctx, 0, order.Id, *quote)
			require.Error(t, err)
			modified = *quote
			modified.TradeNo = "not-the-previewed-order"
			_, err = SubmitEpayRefund(ctx, 10, order.Id, modified)
			require.Error(t, err)
			operation_setting.EpayId = "9999"
			_, err = SubmitEpayRefund(ctx, 10, order.Id, *quote)
			require.Error(t, err)
			operation_setting.EpayId = "1234"
			assert.Zero(t, calls.Load())

			status, err := SubmitEpayRefund(ctx, 10, order.Id, *quote)
			require.NoError(t, err)
			require.Equal(t, tc.status, status)
			var record model.TopUpRefund
			require.NoError(t, model.DB.Where("top_up_id = ?", order.Id).First(&record).Error)
			assert.Equal(t, tc.status, record.Status)
			assert.Equal(t, 10, record.ReviewedBy)
			assert.Equal(t, 71, record.UserId)
			orders, err = model.GetUserOrders(71, "", &common.PageInfo{Page: 1, PageSize: 20})
			require.NoError(t, err)
			userOrder = orders.Items.([]model.UserOrder)[0]
			if tc.status == model.RefundSuccess {
				assert.Equal(t, model.RefundSuccess, userOrder.RefundStatus)
				assert.Equal(t, int64(52470), userOrder.RefundCents)
				assert.False(t, userOrder.InvoiceEligible)
			} else {
				assert.Empty(t, userOrder.RefundStatus)
				assert.Zero(t, userOrder.RefundCents)
			}
			assert.Equal(t, int64(530), record.FeeCents)
			assert.Equal(t, int64(52470), record.RefundCents)
			quota, err := model.GetUserQuota(71, true)
			require.NoError(t, err)
			if status == model.RefundFailed {
				assert.Equal(t, quote.RefundQuota, quota)
			} else {
				assert.Zero(t, quota)
				_, err = SubmitEpayRefund(ctx, 10, order.Id, *quote)
				require.Error(t, err)
			}
			if status == model.RefundReview {
				require.Error(t, model.ResolveEpayRefund(record.Id, model.RefundFailed, 0))
				require.NoError(t, model.ResolveEpayRefund(record.Id, model.RefundSuccess, 10))
			}
			assert.Equal(t, int32(1), calls.Load())
		})
	}
}

func TestEpayV1RefundConfig(t *testing.T) {
	address, pid, key := operation_setting.PayAddress, operation_setting.EpayId, operation_setting.EpayKey
	t.Cleanup(func() {
		operation_setting.PayAddress, operation_setting.EpayId, operation_setting.EpayKey = address, pid, key
	})
	operation_setting.PayAddress, operation_setting.EpayId = "https://epay.ustools.cn", "1001"
	operation_setting.EpayKey = ""
	require.Error(t, ValidateEpayRefundConfig())
	operation_setting.EpayKey = "test-only"
	gateway, err := currentEpayRefundGateway()
	require.NoError(t, err)
	assert.Equal(t, "https://epay.ustools.cn/api.php?act=refund", gateway.endpoint)
	for _, endpoint := range []string{"http://example.org", "https://user@example.org", "https://example.org?key=foo", "https://example.org#fragment"} {
		operation_setting.PayAddress = endpoint
		err = ValidateEpayRefundConfig()
		require.Error(t, err)
		assert.False(t, strings.Contains(err.Error(), operation_setting.EpayKey))
	}
}
