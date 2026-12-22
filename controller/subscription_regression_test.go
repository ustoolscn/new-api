package controller

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/stripe/stripe-go/v81"
)

func TestReviewStripeOptionPrice(t *testing.T) {
	oldDB, oldLog, oldRedis := model.DB, model.LOG_DB, common.RedisEnabled
	oldMain, oldLogType, oldMode := common.MainDatabaseType(), common.LogDatabaseType(), gin.Mode()
	t.Cleanup(func() {
		model.DB, model.LOG_DB, common.RedisEnabled = oldDB, oldLog, oldRedis
		common.SetDatabaseTypes(oldMain, oldLogType)
		gin.SetMode(oldMode)
	})
	db := openTokenControllerTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.SubscriptionPlan{}, &model.SubscriptionOrder{}, &model.UserSubscription{}, &model.UserSubscriptionWindow{}, &model.TopUp{}, &model.Log{}, &model.ReferralCommission{}))
	require.NoError(t, db.Create(&model.User{Id: 189, Username: "payer"}).Error)
	p := &model.SubscriptionPlan{Id: 886, Title: "PRO", Enabled: true, BillingOptions: []model.SubscriptionBillingOption{
		{Key: "monthly", PriceAmount: 20, DurationUnit: "month", DurationValue: 1, Enabled: true, StripePriceId: "price_month"},
		{Key: "annual", PriceAmount: 192, DurationUnit: "year", DurationValue: 1, Enabled: true},
	}}
	require.NoError(t, db.Create(p).Error)
	model.InvalidateSubscriptionPlanCache(p.Id)
	oldB, oldK, oldA, oldW := stripe.GetBackend(stripe.APIBackend), stripe.Key, setting.StripeApiSecret, setting.StripeWebhookSecret
	t.Cleanup(func() {
		stripe.SetBackend(stripe.APIBackend, oldB)
		stripe.Key, setting.StripeApiSecret, setting.StripeWebhookSecret = oldK, oldA, oldW
		model.InvalidateSubscriptionPlanCache(p.Id)
	})
	setting.StripeApiSecret = "sk_test_mock"
	setting.StripeWebhookSecret = "mock"
	lineItem := make(chan string, 4)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		price := r.FormValue("line_items[0][price]")
		lineItem <- price
		total := 19200
		if price == "price_month" {
			total = 2000
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, common.GetJsonString(map[string]any{
			"id": "cs_mock", "url": "https://checkout.example/mock", "currency": "usd", "amount_total": total,
		}))
	}))
	defer server.Close()
	stripe.SetBackend(stripe.APIBackend, stripe.GetBackendWithConfig(stripe.APIBackend, &stripe.BackendConfig{URL: stripe.String(server.URL), HTTPClient: server.Client()}))
	checkout := func() string {
		recorder := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(recorder)
		c.Set("id", 189)
		c.Request = httptest.NewRequest("POST", "/api/subscription/stripe/pay", strings.NewReader(`{"plan_id":886,"billing_option_key":"annual"}`))
		c.Request.Header.Set("Content-Type", "application/json")
		SubscriptionRequestStripePay(c)
		return recorder.Body.String()
	}
	// Never use the monthly price when the annual option has no price ID.
	require.NotContains(t, checkout(), "pay_link")
	require.Empty(t, lineItem)
	var count int64
	require.NoError(t, db.Model(&model.SubscriptionOrder{}).Count(&count).Error)
	require.Zero(t, count)

	p.BillingOptions[1].StripePriceId = "price_year"
	require.NoError(t, db.Save(p).Error)
	model.InvalidateSubscriptionPlanCache(p.Id)
	for _, test := range []struct {
		total    float64
		currency string
		success  bool
	}{{2000, "usd", false}, {19200, "eur", false}, {19200, "usd", true}} {
		require.Contains(t, checkout(), "pay_link")
		require.Len(t, lineItem, 1)
		require.Equal(t, "price_year", <-lineItem)
		var order model.SubscriptionOrder
		require.NoError(t, db.Last(&order).Error)
		require.Equal(t, float64(192), order.Money)
		require.Equal(t, "year", order.DurationUnit)
		evt := stripe.Event{Type: "checkout.session.completed", Data: &stripe.EventData{Object: map[string]interface{}{
			"amount_total": test.total, "currency": test.currency,
		}}}
		for i := 0; i < 2; i++ {
			fulfillOrder(context.Background(), evt, order.TradeNo, "test", "127.0.0.1")
		}
		saved := model.GetSubscriptionOrderByTradeNo(order.TradeNo)
		require.NotNil(t, saved)
		require.NoError(t, db.Model(&model.UserSubscription{}).Where("user_id = ?", 189).Count(&count).Error)
		if !test.success {
			assert.Zero(t, count)
			assert.Equal(t, model.SubscriptionOrderPaymentReview, saved.Status)
			assert.NotEmpty(t, saved.ReviewReason)
			assert.Zero(t, saved.UserSubscriptionId)
			continue
		}
		require.EqualValues(t, 1, count)
		require.Equal(t, common.TopUpStatusSuccess, saved.Status)
		var sub model.UserSubscription
		require.NoError(t, db.First(&sub, saved.UserSubscriptionId).Error)
		assert.Equal(t, "annual", sub.BillingOptionKey)
		assert.GreaterOrEqual(t, sub.EndTime-sub.StartTime, int64(365*86400))
	}
}
