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
		"payment_setting.epay_refund_private_key": "test-merchant-secret",
		"EpayKey":                             "test-v1-merchant-key",
		"payment_setting.epay_refund_enabled": "true",
	}
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	GetOptions(c)
	assert.Equal(t, http.StatusOK, recorder.Code)
	assert.NotContains(t, recorder.Body.String(), "test-merchant-secret")
	assert.NotContains(t, recorder.Body.String(), "epay_refund_private_key")
	assert.NotContains(t, recorder.Body.String(), "test-v1-merchant-key")
	assert.Contains(t, recorder.Body.String(), "epay_refund_enabled")
}

func TestEpayPaymentNotificationBindsRefundToOriginalTrade(t *testing.T) {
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

func TestEpayRefundRequiresAdminForPreviewAndSubmit(t *testing.T) {
	for _, handler := range []gin.HandlerFunc{AdminPreviewEpayRefund, AdminSubmitEpayRefund, AdminRefundSubscription} {
		recorder := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(recorder)
		c.Set("role", common.RoleCommonUser)
		c.Set("id", 71)
		c.Params = gin.Params{{Key: "id", Value: "19"}}
		handler(c)
		assert.Contains(t, recorder.Body.String(), "仅管理员可操作退款")
		assert.Contains(t, recorder.Body.String(), `"success":false`)
	}
}

func TestAdminOrdersFilterByUserAndTrade(t *testing.T) {
	db, logs := model.DB, model.LOG_DB
	t.Cleanup(func() { model.DB, model.LOG_DB = db, logs })
	testDB := openTokenControllerTestDB(t)
	require.NoError(t, testDB.AutoMigrate(&model.User{}, &model.TopUp{}))
	for id, username := range map[int]string{71: "buyer_01", 72: "71"} {
		require.NoError(t, testDB.Create(&model.User{Id: id, Username: username, AffCode: username}).Error)
	}
	for i, id := range []int{71, 72, 71} {
		require.NoError(t, testDB.Create(&model.TopUp{UserId: id, TradeNo: []string{"first", "second", "third"}[i], Amount: 100, Status: common.TopUpStatusSuccess}).Error)
	}
	for _, tc := range []struct {
		query, username, trade string
		total                  int
	}{
		{"user_id=71", "buyer_01", "third", 2},
		{"username=buyer_01&p=2", "buyer_01", "first", 2},
		{"username=71", "71", "second", 1},
		{"username=buyer_01&user_id=72", "", "", 0},
		{"keyword=second&user_id=71", "", "", 0},
		{"keyword=first&username=buyer_01", "buyer_01", "first", 1},
		{"keyword=second", "71", "second", 1},
		{"user_id=0", "", "", -1},
		{"user_id=invalid", "", "", -1},
	} {
		t.Run(tc.query, func(t *testing.T) {
			recorder := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(recorder)
			c.Set("id", 10)
			c.Set("role", common.RoleAdminUser)
			c.Request = httptest.NewRequest(http.MethodGet, "/api/user/topup?page_size=1&"+tc.query, nil)
			GetAllTopUps(c)
			var result struct {
				Success bool `json:"success"`
				Data    struct {
					Items []model.AdminTopUp `json:"items"`
					Total int                `json:"total"`
				} `json:"data"`
			}
			require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &result))
			require.Equal(t, tc.total >= 0, result.Success, recorder.Body.String())
			if tc.total < 0 {
				return
			}
			assert.Equal(t, tc.total, result.Data.Total)
			if tc.total == 0 {
				require.Empty(t, result.Data.Items)
				return
			}
			require.Len(t, result.Data.Items, 1)
			assert.Equal(t, tc.username, result.Data.Items[0].Username)
			assert.Equal(t, tc.trade, result.Data.Items[0].TradeNo)
			assert.NotContains(t, recorder.Body.String(), "wallet_credits")
		})
	}
}

func TestInvoiceConflictOnlyReportsUnavailableOwnedOrders(t *testing.T) {
	db, logs := model.DB, model.LOG_DB
	t.Cleanup(func() { model.DB, model.LOG_DB = db, logs })
	testDB := openTokenControllerTestDB(t)
	require.NoError(t, testDB.AutoMigrate(&model.TopUp{}))
	orders := []model.TopUp{
		{Id: 1, TradeNo: "valid", UserId: 71, Amount: 100, Money: 600, Status: common.TopUpStatusSuccess},
		{Id: 2, TradeNo: "refunded", UserId: 71, Amount: 100, Money: 600, Status: common.TopUpStatusSuccess, RefundStatus: model.RefundSuccess},
		{Id: 3, TradeNo: "invoiced", UserId: 71, Amount: 100, Money: 600, Status: common.TopUpStatusSuccess, InvoiceRequestId: 15},
		{Id: 4, TradeNo: "foreign", UserId: 72, Amount: 100, Money: 600, Status: common.TopUpStatusSuccess, RefundStatus: model.RefundSuccess},
	}
	require.NoError(t, testDB.Create(&orders).Error)
	for _, tc := range []struct {
		ids  string
		want []int
	}{
		{"[1,2,3]", []int{2, 3}},
		{"[2,4]", nil},
	} {
		recorder := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(recorder)
		c.Set("id", 71)
		c.Request = httptest.NewRequest(http.MethodPost, "/api/user/invoices", strings.NewReader(`{"invoice_title":"Test","top_up_ids":`+tc.ids+`}`))
		CreateInvoiceRequest(c)
		var result struct {
			Success     bool  `json:"success"`
			Unavailable []int `json:"unavailable_top_up_ids"`
		}
		require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &result))
		require.False(t, result.Success)
		assert.Equal(t, tc.want, result.Unavailable)
	}
}

func TestEpaySubscriptionVerifyAndQuoteAtCheckoutRate(t *testing.T) {
	address, pid, key, methods := operation_setting.PayAddress, operation_setting.EpayId, operation_setting.EpayKey, operation_setting.PayMethods
	db, logs, scale, price := model.DB, model.LOG_DB, common.QuotaPerUnit, operation_setting.Price
	t.Cleanup(func() {
		operation_setting.PayAddress, operation_setting.EpayId, operation_setting.EpayKey, operation_setting.PayMethods = address, pid, key, methods
		model.DB, model.LOG_DB, common.QuotaPerUnit, operation_setting.Price = db, logs, scale, price
	})
	operation_setting.PayAddress, operation_setting.EpayId, operation_setting.EpayKey = "https://merchant.example/", "9753", "test-only"
	operation_setting.PayMethods = []map[string]string{{"type": "alipay"}}
	operation_setting.Price, common.QuotaPerUnit = 7, 1000
	testDB := openTokenControllerTestDB(t)
	require.NoError(t, testDB.AutoMigrate(&model.Log{}, &model.User{}, &model.SubscriptionOrder{}, &model.UserSubscription{}, &model.UserSubscriptionWindow{}, &model.SubscriptionPlan{}, &model.SubscriptionPreConsumeRecord{}, &model.Task{}, &model.TopUp{}, &model.ReferralCommission{}))
	require.NoError(t, testDB.Create(&model.User{Id: 102, Username: "subscriber", Group: "default", Quota: 500}).Error)
	plan := &model.SubscriptionPlan{Id: 983, Title: "Example", PriceAmount: 100, TotalAmount: 150000, Enabled: true, DurationUnit: model.SubscriptionDurationMonth, DurationValue: 1}
	require.NoError(t, testDB.Create(plan).Error)
	model.InvalidateSubscriptionPlanCache(plan.Id)
	t.Cleanup(func() { model.InvalidateSubscriptionPlanCache(plan.Id) })
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	c.Set("id", 102)
	c.Request = httptest.NewRequest(http.MethodPost, "/api/subscription/epay/pay", strings.NewReader(`{"plan_id":983,"payment_method":"alipay"}`))
	SubscriptionRequestEpay(c)
	require.Contains(t, rec.Body.String(), `"message":"success"`)
	var order model.SubscriptionOrder
	require.NoError(t, testDB.First(&order).Error)
	assert.InDelta(t, 700, order.Money, 0.001)
	assert.NotEmpty(t, order.EpayMerchant)
	operation_setting.Price, common.QuotaPerUnit = 8, 2000
	for _, tt := range []struct{ pid, money, want string }{
		{"2222", "700.00", "fail"},
		{"9753", "600.00", "fail"},
		{"9753", "700.00", "success"},
		{"9753", "700.00", "success"},
	} {
		params := epay.GenerateParams(map[string]string{"pid": tt.pid, "out_trade_no": order.TradeNo, "trade_no": "external-payment", "type": "alipay", "money": tt.money, "trade_status": epay.StatusTradeSuccess}, operation_setting.EpayKey)
		form := url.Values{}
		for k, v := range params {
			form.Set(k, v)
		}
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Request = httptest.NewRequest(http.MethodPost, "/api/subscription/epay/notify", strings.NewReader(form.Encode()))
		c.Request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		SubscriptionEpayNotify(c)
		require.Equal(t, tt.want, w.Body.String())
	}
	var subs []model.UserSubscription
	require.NoError(t, testDB.Find(&subs).Error)
	require.Len(t, subs, 1)
	sid := subs[0].Id
	orderID, balance, err := model.SubscriptionRefundPayment(sid)
	require.NoError(t, err)
	assert.False(t, balance)
	require.NoError(t, model.PostConsumeUserSubscriptionDelta(sid, 10000))
	quote, _, err := model.PrepareEpayRefund(2, orderID, model.EpayMerchantID(operation_setting.PayAddress, "9753"), nil)
	require.NoError(t, err)
	assert.EqualValues(t, 62370, quote.RefundCents)
	assert.Equal(t, "10", quote.UsedUSD)
	var user model.User
	require.NoError(t, testDB.First(&user, 102).Error)
	assert.Equal(t, 500, user.Quota)
	assert.Zero(t, user.WalletCredits)
}

func TestSubscriptionPaymentReviewRequiresRoot(t *testing.T) {
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	c.Set("role", common.RoleAdminUser)
	c.Set("id", 11)
	c.Params = gin.Params{{Key: "id", Value: "13"}}
	AdminReviewSubscriptionPayment(c)
	assert.Contains(t, rec.Body.String(), "仅超级管理员")
}
