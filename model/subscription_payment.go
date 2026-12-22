package model

import (
	"errors"
	"strconv"
	"strings"

	"github.com/shopspring/decimal"
	"gorm.io/gorm"
)

// Capture the price and quota scale used to create the purchase. An edit to
// the plan or the exchange rate after checkout must not change a refund.
func SubscriptionEpayPurchaseAmount(usd, price, scale float64) (float64, error) {
	if !positiveFinite(usd) || !positiveFinite(price) || !positiveFinite(scale) {
		return 0, errors.New("订阅价格或额度单位无效")
	}
	original := decimal.NewFromFloat(usd).Mul(decimal.NewFromFloat(price)).InexactFloat64()
	cents, err := subscriptionEpayOrderCents(original)
	if err != nil {
		return 0, err
	}
	paid := decimal.NewFromInt(cents).Shift(-2)
	if _, err := subscriptionPaidQuota(paid, price, scale); err != nil {
		return 0, err
	}
	return paid.InexactFloat64(), nil
}

func subscriptionPaidQuota(paid decimal.Decimal, price, scale float64) (int, error) {
	if !positiveFinite(price) || !positiveFinite(scale) {
		return 0, errors.New("缺少订阅购买时的价格记录")
	}
	return topUpQuotaFromDecimal(paid.Mul(decimal.NewFromFloat(scale)).Div(decimal.NewFromFloat(price)).Ceil())
}

type subscriptionPayment struct{ money, merchant, tradeNo string }

// Call only after signature, PID and TRADE_SUCCESS checks in the controller.
func CompleteEpaySubscriptionOrder(tradeNo, payload, method, paid, merchant, platformTradeNo string) error {
	return completeSubscriptionOrder(tradeNo, payload, PaymentProviderEpay, method, &subscriptionPayment{paid, merchant, platformTradeNo})
}

// Older orders stored the unrounded conversion. Reproduce the two-decimal
// amount sent to the gateway, including its rounding at half-cent boundaries.
func subscriptionEpayOrderCents(money float64) (int64, error) {
	paid, err := decimal.NewFromString(strconv.FormatFloat(money, 'f', 2, 64))
	if err != nil || !paid.IsPositive() || !paid.Shift(2).BigInt().IsInt64() {
		return 0, errors.New("易支付订阅订单金额无效")
	}
	return paid.Shift(2).IntPart(), nil
}

func (p *subscriptionPayment) verify(order *SubscriptionOrder) error {
	if p.merchant == "" || (order.EpayMerchant != "" && order.EpayMerchant != p.merchant) ||
		strings.TrimSpace(p.tradeNo) == "" || len(p.tradeNo) > 100 || len(p.money) > 24 || strings.ContainsAny(p.money, "eE") {
		return errors.New("易支付订阅回调商户或交易信息不匹配")
	}
	want, e := subscriptionEpayOrderCents(order.Money)
	got, err := decimal.NewFromString(p.money)
	if err != nil || e != nil || !got.Shift(2).Equal(decimal.NewFromInt(want)) {
		return errors.New("易支付订阅回调金额不匹配")
	}
	return nil
}

func (p *subscriptionPayment) snapshot(tx *gorm.DB, order *SubscriptionOrder, topUp *TopUp) error {
	paid, err := decimal.NewFromString(p.money)
	if err != nil || !paid.Shift(2).BigInt().IsInt64() {
		return errors.New("订阅金额超出范围")
	}
	quota, err := subscriptionPaidQuota(paid, order.EpayUnitPrice, order.QuotaPerUnit)
	if err != nil {
		return err
	}
	order.PaidQuota = quota
	// This is a payment companion, never a wallet credit. Its FIFO position
	// stays zero. Quota here measures only the original paid portion.
	topUp.CreditedQuota = quota
	topUp.PaidCents = paid.Shift(2).IntPart()
	topUp.EpayUnitPrice = order.EpayUnitPrice
	topUp.EpayMerchant = order.EpayMerchant
	topUp.EpayTradeNo = p.tradeNo
	return tx.Save(topUp).Error
}
