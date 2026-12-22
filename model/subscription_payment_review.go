package model

import (
	"errors"
	"fmt"
	"strings"

	"github.com/Calcium-Ion/go-epay/epay"
	"github.com/QuantumNous/new-api/common"
	"github.com/shopspring/decimal"
	"gorm.io/gorm"
)

// Old subscription cycles could be reset without keeping the preceding total.
// Neither the current allowance nor retained logs prove the lifetime spend.
type HistoricalSubscriptionPayment struct {
	TradeNo   string  `json:"trade_no"`
	Money     float64 `json:"money"`
	Completed int64   `json:"complete_time" gorm:"column:complete_time"`
}

type SubscriptionPaymentHistory struct {
	Orders       []HistoricalSubscriptionPayment `json:"orders"`
	Balance      bool                            `json:"balance"`
	KnownUsage   int64                           `json:"known_usage"`
	Cycle        int64                           `json:"cycle"`
	QuotaPerUnit float64                         `json:"quota_per_unit"`
}

type SubscriptionPaymentReview struct {
	TradeNo         string  `json:"trade_no"`
	PlatformTradeNo string  `json:"platform_trade_no"`
	MerchantID      string  `json:"merchant_id"`
	UnitPrice       float64 `json:"unit_price"`
	QuotaPerUnit    float64 `json:"quota_per_unit"`
	UsedUSD         string  `json:"used_usd"`
	KnownUsage      int64   `json:"known_usage"`
	Cycle           int64   `json:"cycle"`
	Confirmed       bool    `json:"confirmed"`
}

// CreatedAt and CompleteTime came from the same process in one transaction.
// Use them to narrow candidates only. An operator must confirm the trade.
func historicalPaymentOrders(tx *gorm.DB, sub *UserSubscription) (*gorm.DB, error) {
	if sub.Id <= 0 || sub.UserId <= 0 || sub.CreatedAt <= 0 || sub.BillingUnit != SubscriptionUnitQuota || sub.UsageTracked || (sub.Status != "active" && sub.Status != "expired") {
		return nil, errSubscriptionPayment
	}
	q := tx.Model(&SubscriptionOrder{}).Where("user_id = ? AND plan_id = ? AND status = ? AND user_subscription_id IN ? AND paid_quota = 0 AND reviewed_at = 0 AND refunded_at = 0", sub.UserId, sub.PlanId, common.TopUpStatusSuccess, []int{0, sub.Id}).
		Where("complete_time BETWEEN ? AND ?", sub.CreatedAt, sub.CreatedAt+60)
	switch sub.Source {
	case PaymentMethodBalance:
		q = q.Where("payment_provider = ? AND payment_method = ?", PaymentProviderBalance, PaymentMethodBalance)
	case "order":
		q = q.Where("payment_provider = ?", PaymentProviderEpay)
	default:
		return nil, errSubscriptionPayment
	}
	return q, nil
}

func HistoricalSubscriptionPayments(subscriptionID int) (*SubscriptionPaymentHistory, error) {
	var sub UserSubscription
	if subscriptionID <= 0 || DB.First(&sub, subscriptionID).Error != nil {
		return nil, errSubscriptionPayment
	}
	q, err := historicalPaymentOrders(DB, &sub)
	if err != nil {
		return nil, err
	}
	history := &SubscriptionPaymentHistory{Balance: sub.Source == PaymentMethodBalance, KnownUsage: max(sub.LifetimeUsed, sub.AmountUsed), Cycle: sub.UsageCycle, QuotaPerUnit: common.QuotaPerUnit}
	if err := q.Select("trade_no", "money", "complete_time").Order("complete_time, id").Find(&history.Orders).Error; err != nil {
		return nil, err
	}
	if len(history.Orders) == 0 {
		return nil, errors.New("没有可核对的易支付或余额订阅订单")
	}
	return history, nil
}

// This operation links historical records only. It never sends money or
// changes wallet or plan balances. Refunds still require a fresh quote.
func ReviewSubscriptionPayment(operatorID, subscriptionID int, review SubscriptionPaymentReview, merchant string) error {
	if operatorID <= 0 || subscriptionID <= 0 || !review.Confirmed || review.TradeNo == "" || !positiveFinite(review.QuotaPerUnit) ||
		len(review.UsedUSD) == 0 || len(review.UsedUSD) > 30 || strings.ContainsAny(review.UsedUSD, "eE") {
		return errSubscriptionPayment
	}
	usd, err := decimal.NewFromString(review.UsedUSD)
	if err != nil || usd.IsNegative() {
		return errSubscriptionPayment
	}
	scale := decimal.NewFromFloat(review.QuotaPerUnit)
	units := usd.Mul(scale)
	if !units.IsInteger() || !units.BigInt().IsInt64() || units.IntPart() < review.KnownUsage {
		return errors.New("累计消费不能低于已记账的用量，且须对应整数额度")
	}
	used := units.IntPart()
	var sub UserSubscription
	if DB.First(&sub, subscriptionID).Error != nil {
		return errSubscriptionPayment
	}
	err = DB.Transaction(func(tx *gorm.DB) error {
		var payment TopUp
		if sub.Source == "order" {
			if merchant == "" || !positiveFinite(review.UnitPrice) || review.PlatformTradeNo == "" {
				return errSubscriptionPayment
			}
			if err := lockForUpdate(tx).Where("trade_no = ? AND user_id = ? AND amount = 0 AND payment_provider = ? AND status = ?", review.TradeNo, sub.UserId, PaymentProviderEpay, common.TopUpStatusSuccess).Take(&payment).Error; err != nil {
				return errSubscriptionPayment
			}
			if payment.InvoiceRequestId != 0 || payment.RefundStatus != "" || payment.CreditedQuota != 0 || payment.CreditEnd != 0 || payment.PaidCents != 0 || payment.EpayMerchant != "" || payment.EpayTradeNo != "" {
				return errors.New("支付记录已变动或已关联开票、退款")
			}
		}
		var user User
		if err := lockForUpdate(tx).Select("id", "wallet_in_flight").First(&user, sub.UserId).Error; err != nil {
			return err
		}
		if err := checkRefundActivity(tx, &user); err != nil {
			return err
		}
		if err := lockForUpdate(tx).Where("user_id = ? AND source = ?", user.Id, sub.Source).First(&sub, subscriptionID).Error; err != nil {
			return errSubscriptionPayment
		}
		if max(sub.AmountUsed, sub.LifetimeUsed) != review.KnownUsage || sub.UsageCycle != review.Cycle {
			return errors.New("用量已变动，请重新核对")
		}
		if err := checkSubscriptionSettled(tx, sub.Id); err != nil {
			return err
		}
		q, err := historicalPaymentOrders(lockForUpdate(tx), &sub)
		if err != nil {
			return err
		}
		var order SubscriptionOrder
		if err := q.Where("trade_no = ?", review.TradeNo).Take(&order).Error; err != nil || order.TradeNo != review.TradeNo || !positiveFinite(order.Money) || order.EpayMerchant != "" {
			return errSubscriptionPayment
		}
		order.QuotaPerUnit = review.QuotaPerUnit
		if sub.Source == PaymentMethodBalance {
			quota, err := topUpQuotaFromDecimal(decimal.NewFromFloat(order.Money).Mul(scale).Ceil())
			if err != nil || order.ProviderPayload != fmt.Sprintf("charged_quota=%d", quota) {
				return errSubscriptionPayment
			}
			order.PaidQuota = quota
		} else {
			var callback epay.VerifyRes
			if common.UnmarshalJsonStr(order.ProviderPayload, &callback) != nil || !callback.VerifyStatus || callback.TradeStatus != epay.StatusTradeSuccess ||
				callback.ServiceTradeNo != order.TradeNo || callback.TradeNo != review.PlatformTradeNo || callback.Type != order.PaymentMethod ||
				payment.TradeNo != order.TradeNo || payment.Money != order.Money || payment.PaymentMethod != order.PaymentMethod {
				return errSubscriptionPayment
			}
			p := subscriptionPayment{money: callback.Money, merchant: merchant, tradeNo: callback.TradeNo}
			if err := p.verify(&order); err != nil {
				return err
			}
			order.EpayUnitPrice, order.EpayMerchant = review.UnitPrice, merchant
			if err := p.snapshot(tx, &order, &payment); err != nil {
				return err
			}
		}
		if used >= int64(order.PaidQuota) {
			return errors.New("累计消费已达到实付金额，无法退款")
		}
		order.UserSubscriptionId = sub.Id
		order.ReviewedBy, order.ReviewedAt, order.ReviewedUsage = operatorID, common.GetTimestamp(), used
		if err := tx.Save(&order).Error; err != nil {
			return err
		}
		res := tx.Model(&sub).Where("usage_tracked = ?", false).Updates(map[string]any{"lifetime_used": used, "usage_tracked": true})
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected != 1 {
			return errSubscriptionPayment
		}
		return nil
	})
	if err == nil {
		RecordLog(sub.UserId, LogTypeSystem, fmt.Sprintf("历史订阅 %d 已核对订单 %s，累计消费 %d 额度，操作人 %d，未发起退款", sub.Id, review.TradeNo, used, operatorID))
	}
	return err
}
