package controller

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/Calcium-Ion/go-epay/epay"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestEpayRefundKeyIsWriteOnly(t *testing.T) {
	previous := common.OptionMap
	t.Cleanup(func() { common.OptionMap = previous })
	common.OptionMap = map[string]string{
		"payment_setting.epay_refund_private_key":  "test-merchant-secret",
		"payment_setting.epay_platform_public_key": "test-platform-key",
		"payment_setting.epay_refund_enabled":      "true",
	}
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	GetOptions(c)
	assert.Equal(t, http.StatusOK, recorder.Code)
	assert.NotContains(t, recorder.Body.String(), "test-merchant-secret")
	assert.NotContains(t, recorder.Body.String(), "epay_refund_private_key")
	assert.Contains(t, recorder.Body.String(), "test-platform-key")
	assert.Contains(t, recorder.Body.String(), "epay_refund_enabled")
}

func TestEpayPaymentNotificationBindsRefundToOriginalTrade(t *testing.T) {
	confirmPaymentComplianceForTest(t)
	address, pid, secret, methods := operation_setting.PayAddress, operation_setting.EpayId, operation_setting.EpayKey, operation_setting.PayMethods
	db, logs := model.DB, model.LOG_DB
	t.Cleanup(func() {
		operation_setting.PayAddress, operation_setting.EpayId, operation_setting.EpayKey, operation_setting.PayMethods = address, pid, secret, methods
		model.DB, model.LOG_DB = db, logs
	})
	operation_setting.PayAddress, operation_setting.EpayId, operation_setting.EpayKey = "https://merchant.example/", "1234", "test-only"
	operation_setting.PayMethods = []map[string]string{{"type": "alipay"}}
	testDB := openTokenControllerTestDB(t)
	require.NoError(t, testDB.AutoMigrate(&model.User{}, &model.TopUp{}, &model.ReferralCommission{}, &model.Log{}))
	require.NoError(t, testDB.Create(&model.User{Id: 102, Username: "payer"}).Error)
	order := &model.TopUp{
		UserId: 102, Amount: 100, Money: 600, TradeNo: "order", Status: common.TopUpStatusPending,
		PaymentProvider: model.PaymentProviderEpay, EpayUnitPrice: 7,
		EpayMerchant: model.EpayMerchantID(operation_setting.PayAddress, "1234"),
	}
	require.NoError(t, order.Insert())
	for _, tc := range []struct{ pid, money, want string }{
		{"9999", "600.00", "fail"},
		{"1234", "0.01", "fail"},
		{"1234", "600.00", "success"},
		{"1234", "600.00", "success"},
	} {
		params := epay.GenerateParams(map[string]string{
			"pid": tc.pid, "out_trade_no": "order", "trade_no": "platform-order", "type": "alipay",
			"money": tc.money, "trade_status": epay.StatusTradeSuccess,
		}, operation_setting.EpayKey)
		form := url.Values{}
		for key, value := range params {
			form.Set(key, value)
		}
		recorder := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(recorder)
		c.Request = httptest.NewRequest(http.MethodPost, "/api/user/epay/notify", strings.NewReader(form.Encode()))
		c.Request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		EpayNotify(c)
		assert.Equal(t, tc.want, recorder.Body.String())
	}
	paid := model.GetTopUpById(order.Id)
	require.NotNil(t, paid)
	assert.Equal(t, int64(60000), paid.PaidCents)
	assert.Equal(t, "platform-order", paid.EpayTradeNo)
	var user model.User
	require.NoError(t, testDB.First(&user, 102).Error)
	assert.Equal(t, common.QuotaFromFloat(100*common.QuotaPerUnit), user.Quota)
	assert.Equal(t, int64(user.Quota), user.WalletCredits)
}
