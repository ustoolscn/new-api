package service

import (
	"context"
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/pem"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"sync/atomic"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestEpayV2Refund(t *testing.T) {
	merchant, err := rsa.GenerateKey(rand.Reader, 2048)
	require.NoError(t, err)
	platform, err := rsa.GenerateKey(rand.Reader, 2048)
	require.NoError(t, err)
	public, err := x509.MarshalPKIXPublicKey(&platform.PublicKey)
	require.NoError(t, err)
	private, err := x509.MarshalPKCS8PrivateKey(merchant)
	require.NoError(t, err)
	for _, mode := range []string{"success", "rejected", "bad signature", "bad amount", "lost response", "refunded outside", "query failed", "spent"} {
		t.Run(mode, func(t *testing.T) {
			truncate(t)
			require.NoError(t, model.DB.AutoMigrate(&model.TopUpRefund{}, &model.ReferralCommission{}, &model.SubscriptionOrder{}, &model.InvoiceRequest{}))
			original := *operation_setting.GetPaymentSetting()
			address, pid := operation_setting.PayAddress, operation_setting.EpayId
			previousClient := epayRefundHTTP
			t.Cleanup(func() {
				*operation_setting.GetPaymentSetting() = original
				operation_setting.PayAddress, operation_setting.EpayId = address, pid
				epayRefundHTTP = previousClient
				model.DB.Exec("DELETE FROM top_up_refunds")
			})
			var calls, queries atomic.Int32
			var refundID atomic.Value
			server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				assert.Equal(t, "POST", r.Method)
				assert.Empty(t, r.URL.RawQuery)
				assert.NoError(t, r.ParseForm())
				form := r.PostForm
				assert.Equal(t, "1234", form.Get("pid"))
				assert.Equal(t, "RSA", form.Get("sign_type"))
				assert.Empty(t, form.Get("key"))
				assert.Empty(t, form.Get("private_key"))
				timestamp := form.Get("timestamp")
				ref := form.Get("out_refund_no")
				reply := map[string]string{"code": "0", "timestamp": timestamp, "sign_type": "RSA", "trade_no": "platform-1"}
				var signed string
				switch r.URL.Path {
				case "/merchant/api/pay/query":
					signed = "out_trade_no=topup-1&pid=1234&timestamp=" + timestamp
					reply["pid"], reply["status"], reply["out_trade_no"], reply["money"] = "1234", "1", "topup-1", "600.00"
					if mode == "refunded outside" {
						reply["refundmoney"] = "100.00"
					}
				case "/merchant/api/pay/refund":
					calls.Add(1)
					assert.Len(t, ref, 32)
					refundID.Store(ref)
					signed = "money=524.70&out_refund_no=" + ref + "&out_trade_no=topup-1&pid=1234&timestamp=" + timestamp
					assert.Equal(t, "524.70", form.Get("money"))
					quota, err := model.GetUserQuota(71, true)
					assert.NoError(t, err)
					assert.Zero(t, quota)
					reply["refund_no"], reply["out_refund_no"], reply["money"] = "gateway-1", ref, "524.70"
					switch mode {
					case "rejected":
						reply = map[string]string{"code": "-1", "msg": "不支持部分退款", "sign_type": "RSA", "timestamp": timestamp}
					case "bad amount":
						reply["money"] = "530.00"
					case "lost response", "query failed":
						w.WriteHeader(http.StatusBadGateway)
						return
					}
				case "/merchant/api/pay/refundquery":
					count := queries.Add(1)
					assert.Equal(t, refundID.Load(), ref)
					signed = "out_refund_no=" + ref + "&pid=1234&timestamp=" + timestamp
					reply["refund_no"], reply["out_refund_no"], reply["money"] = "gateway-1", ref, "524.70"
					reply["out_trade_no"], reply["status"] = "topup-1", "1"
					if mode == "query failed" {
						reply["status"] = "0"
					}
					if mode == "bad amount" || (mode == "bad signature" && count == 1) {
						reply["code"] = "-1"
					}
				default:
					t.Errorf("unexpected path %s", r.URL.Path)
					return
				}
				hash := sha256.Sum256([]byte(signed))
				sig, err := base64.StdEncoding.DecodeString(form.Get("sign"))
				assert.NoError(t, err)
				assert.NoError(t, rsa.VerifyPKCS1v15(&merchant.PublicKey, crypto.SHA256, hash[:], sig))
				digest := epayDigest(reply)
				signature, err := rsa.SignPKCS1v15(rand.Reader, platform, crypto.SHA256, digest[:])
				assert.NoError(t, err)
				data := map[string]any{}
				for k, v := range reply {
					data[k] = v
				}
				data["code"], _ = strconv.Atoi(reply["code"])
				data["sign"] = base64.StdEncoding.EncodeToString(signature)
				if mode == "bad signature" && r.URL.Path == "/merchant/api/pay/refund" {
					data["sign"] = "invalid"
				}
				payload, err := common.Marshal(data)
				assert.NoError(t, err)
				_, _ = w.Write(payload)
			}))
			defer server.Close()
			client := *previousClient
			client.Transport = server.Client().Transport
			epayRefundHTTP = &client
			operation_setting.PayAddress, operation_setting.EpayId = server.URL+"/merchant/", "1234"
			settings := operation_setting.GetPaymentSetting()
			settings.ComplianceConfirmed = true
			settings.ComplianceTermsVersion = operation_setting.CurrentComplianceTermsVersion
			settings.EpayRefundPrivateKey = string(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: private}))
			settings.EpayPlatformPublicKey = base64.StdEncoding.EncodeToString(public)
			settings.EpayRefundEnabled = false
			seedUser(t, 71, 0)
			order := &model.TopUp{UserId: 71, TradeNo: "topup-1", PaymentProvider: model.PaymentProviderEpay, Status: common.TopUpStatusPending,
				Amount: 100, Money: 600, EpayUnitPrice: 7, EpayMerchant: model.EpayMerchantID(operation_setting.PayAddress, "1234")}
			require.NoError(t, order.Insert())
			require.NoError(t, model.RechargeEpay(order.TradeNo, "alipay", "", "600.00", order.EpayMerchant, "platform-1"))
			require.NoError(t, model.DecreaseUserQuota(71, common.QuotaFromFloat(10*common.QuotaPerUnit), true))
			_, err := PreviewEpayRefund(71, order.Id)
			require.Error(t, err)
			settings.EpayRefundEnabled = true
			if mode == "spent" {
				// A positive balance remains, but $90 at list price exceeds the ¥600 payment.
				require.NoError(t, model.DecreaseUserQuota(71, common.QuotaFromFloat(80*common.QuotaPerUnit), true))
			}
			orders, err := model.GetUserOrders(71, "", &common.PageInfo{Page: 1, PageSize: 20})
			require.NoError(t, err)
			row := orders.Items.([]model.UserOrder)[0]
			assert.Equal(t, mode != "spent", row.RefundAvailable)
			assert.Equal(t, mode == "spent", row.RefundExhausted)
			quote, err := PreviewEpayRefund(71, order.Id)
			if mode == "spent" {
				require.Error(t, err)
				assert.Zero(t, calls.Load())
				return
			}
			require.NoError(t, err)
			modified := *quote
			modified.RefundCents = quote.GrossRefundCents
			modified.FeeCents = 0
			ctx := context.Background()
			_, err = SubmitEpayRefund(ctx, 71, order.Id, modified)
			require.Error(t, err)
			assert.Zero(t, calls.Load())
			status, err := SubmitEpayRefund(ctx, 71, order.Id, *quote)
			if mode == "refunded outside" {
				require.Error(t, err)
				assert.Zero(t, calls.Load())
				return
			}
			require.NoError(t, err)
			if mode == "bad signature" {
				require.Equal(t, model.RefundReview, status)
				_, err = CheckEpayRefund(ctx, 72, order.Id)
				require.Error(t, err)
				status, err = CheckEpayRefund(ctx, 71, order.Id)
				require.NoError(t, err)
			}
			quota, err := model.GetUserQuota(71, true)
			require.NoError(t, err)
			switch mode {
			case "rejected", "query failed":
				assert.Equal(t, model.RefundFailed, status)
				assert.Equal(t, quote.RefundQuota, quota)
			case "bad amount":
				assert.Equal(t, model.RefundReview, status)
				assert.Zero(t, quota)
			default:
				assert.Equal(t, model.RefundSuccess, status)
				assert.Zero(t, quota)
				_, err = SubmitEpayRefund(ctx, 71, order.Id, *quote)
				require.Error(t, err)
				var record model.TopUpRefund
				require.NoError(t, model.DB.Where("out_refund_no = ?", refundID.Load()).First(&record).Error)
				assert.Equal(t, "gateway-1", record.RefundNo)
				assert.Equal(t, int64(530), record.FeeCents)
				assert.Equal(t, int64(52470), record.RefundCents)
			}
			assert.Equal(t, int32(1), calls.Load())
		})
	}
}

func TestEpayRejectsExpiredSignedResponse(t *testing.T) {
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	require.NoError(t, err)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		timestamp := strconv.FormatInt(time.Now().Unix()-3600, 10)
		digest := sha256.Sum256([]byte("code=0&timestamp=" + timestamp))
		signature, err := rsa.SignPKCS1v15(rand.Reader, key, crypto.SHA256, digest[:])
		assert.NoError(t, err)
		fmt.Fprintf(w, `{"code":0,"timestamp":"%s","sign_type":"RSA","sign":"%s"}`, timestamp, base64.StdEncoding.EncodeToString(signature))
	}))
	defer server.Close()
	gateway := epayRefundGateway{endpoint: server.URL, privateKey: key, platformKey: &key.PublicKey}
	_, err = gateway.post(context.Background(), "refundquery", map[string]string{})
	require.Error(t, err)
}
