package model

import (
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/shopspring/decimal"
	"gorm.io/gorm"
)

// External checkout holds a purchase slot while the user is paying. A late
// payment still goes through the normal locked fulfillment check.
const subscriptionCheckoutHold = 30 * time.Minute
const SubscriptionOrderPaymentReview = "payment_review"

var (
	errPurchaseLimit             = errors.New("已达到该套餐历史购买上限")
	errActiveLimit               = errors.New("已达到该套餐同时生效数量上限")
	ErrSubscriptionPaymentReview = errors.New("订阅付款待核对")
)

func (o *SubscriptionOrder) ReserveCheckout(plan *SubscriptionPlan) error {
	if plan == nil || o.PlanId != plan.Id || o.UserId <= 0 || o.Status != common.TopUpStatusPending {
		return ErrSubscriptionOrderStatusInvalid
	}
	if o.PaymentProvider == PaymentProviderStripe && (!positiveFinite(o.Money) ||
		!decimal.NewFromFloat(o.Money).Shift(2).IsInteger()) {
		return errors.New("Stripe 订阅金额必须为正数且最多保留两位小数")
	}
	if o.PaymentProvider == PaymentProviderStripe {
		o.QuotaPerUnit = common.QuotaPerUnit
		if _, err := subscriptionPaidQuota(decimal.NewFromFloat(o.Money), 1, o.QuotaPerUnit); err != nil {
			return err
		}
	}
	err := DB.Transaction(func(tx *gorm.DB) error {
		if err := lockForUpdate(tx).Select("id").First(&User{}, o.UserId).Error; err != nil {
			return err
		}
		plan.NormalizeDefaults()
		if err := plan.verifyPurchaseUnit(tx); err != nil {
			return err
		}
		if plan.BillingUnit != SubscriptionUnitQuota {
			rules := plan.EffectiveQuotaWindows()
			if len(rules) == 0 {
				return errors.New("缺少套餐用量上限")
			}
			encoded, err := common.Marshal(rules)
			if err != nil {
				return err
			}
			o.MeterWindowsJSON = string(encoded)
		}
		o.CreateTime = GetDBTimestampTx(tx)
		if err := checkPurchaseLimitsTx(tx, o.UserId, plan, o.CreateTime, true); err != nil {
			return err
		}
		return tx.Create(o).Error
	})
	if err != nil && !errors.Is(err, errPurchaseLimit) && !errors.Is(err, errActiveLimit) {
		common.SysError(fmt.Sprintf("subscription checkout %s: %v", o.TradeNo, err))
		return errors.New("创建订单失败")
	}
	return err
}

// A verified payment that cannot be fulfilled must remain identifiable and
// must not generate an entitlement, wallet deposit or referral commission.
func (o *SubscriptionOrder) flagPaymentReview(tx *gorm.DB, payload string, reason error) error {
	o.Status = SubscriptionOrderPaymentReview
	o.CompleteTime = common.GetTimestamp()
	o.ProviderPayload = payload
	o.ReviewReason = reason.Error()
	return tx.Save(o).Error
}

func CompleteStripeSubscriptionOrder(tradeNo, payload, total, currency string) error {
	return completeSubscriptionOrder(tradeNo, payload, PaymentProviderStripe, "", &subscriptionPayment{
		money: total, currency: currency,
	})
}

// CheckStripeAmount compares the provider's integer cents with the USD
// checkout snapshot. The Stripe SDK may format large totals in scientific notation.
func (order *SubscriptionOrder) CheckStripeAmount(amount, currency string) error {
	total, err := decimal.NewFromString(amount)
	if err != nil || !total.IsPositive() || !total.IsInteger() || !strings.EqualFold(currency, "USD") ||
		!positiveFinite(order.Money) || !decimal.NewFromFloat(order.Money).Shift(2).Equal(total) {
		return fmt.Errorf("Stripe 实付金额或币种与订阅订单不符，订单金额 USD %.2f", order.Money)
	}
	return nil
}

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

type subscriptionPayment struct{ money, merchant, tradeNo, currency string }

// Call only after signature, PID and TRADE_SUCCESS checks in the controller.
func CompleteEpaySubscriptionOrder(tradeNo, payload, method, paid, merchant, platformTradeNo string) error {
	return completeSubscriptionOrder(tradeNo, payload, PaymentProviderEpay, method, &subscriptionPayment{money: paid, merchant: merchant, tradeNo: platformTradeNo})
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
