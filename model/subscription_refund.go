package model

import (
	"errors"
	"fmt"
	"math"

	"github.com/QuantumNous/new-api/common"
	"github.com/shopspring/decimal"
	"gorm.io/gorm"
)

var errSubscriptionPayment = errors.New("无法核对订阅与实付订单，请核对历史支付和累计消费记录")

// Look up the original payment on the server. Confirmation rechecks the
// binding under lock, including the exact subscription and cumulative usage.
func SubscriptionRefundPayment(subscriptionID int) (topUpID int, balance bool, err error) {
	if subscriptionID <= 0 {
		return 0, false, errSubscriptionPayment
	}
	var orders []SubscriptionOrder
	if err = DB.Select("trade_no", "payment_provider", "payment_method", "user_id").Where("user_subscription_id = ? AND status = ?", subscriptionID, common.TopUpStatusSuccess).Limit(2).Find(&orders).Error; err != nil {
		return
	}
	if len(orders) != 1 {
		return 0, false, errSubscriptionPayment
	}
	order := orders[0]
	if order.PaymentProvider == PaymentProviderBalance && order.PaymentMethod == PaymentMethodBalance {
		return 0, true, nil
	}
	if order.PaymentProvider != PaymentProviderEpay {
		return 0, false, errors.New("该支付渠道尚不支持原路退款")
	}
	var payment TopUp
	err = DB.Select("id").Where("trade_no = ? AND user_id = ? AND amount = 0 AND payment_provider = ?", order.TradeNo, order.UserId, PaymentProviderEpay).Take(&payment).Error
	return payment.Id, false, err
}

func lockSubscriptionForRefund(tx *gorm.DB, order *SubscriptionOrder, source string) (*UserSubscription, error) {
	if order.UserSubscriptionId <= 0 || order.PaidQuota <= 0 || order.PaidQuota > common.MaxQuota || !positiveFinite(order.QuotaPerUnit) || order.Status != common.TopUpStatusSuccess || order.TradeNo == "" {
		return nil, errSubscriptionPayment
	}
	var sub UserSubscription
	if err := lockForUpdate(tx).Where("id = ? AND user_id = ? AND plan_id = ? AND source = ?", order.UserSubscriptionId, order.UserId, order.PlanId, source).Take(&sub).Error; err != nil {
		return nil, errSubscriptionPayment
	}
	if sub.Status != "active" && sub.Status != "expired" && sub.Status != SubscriptionStatusScheduled {
		return nil, errors.New("该订阅已取消、退款或正在退款")
	}
	if !sub.UsageTracked || sub.LifetimeUsed < sub.AmountUsed || sub.AmountUsed < 0 {
		return nil, errSubscriptionPayment
	}
	switch sub.BillingUnit {
	case SubscriptionUnitQuota:
		if sub.LifetimeUsed >= int64(order.PaidQuota) {
			return nil, errors.New("累计消费已达到实付金额，无法退款")
		}
	case SubscriptionUnitRequests, SubscriptionUnitTokens:
		if sub.PurchasedUnits <= 0 {
			return nil, errSubscriptionPayment
		}
		if sub.LifetimeUsed >= sub.PurchasedUnits {
			return nil, errors.New("套餐用量已耗尽，无法退款")
		}
	default:
		return nil, errSubscriptionPayment
	}
	if err := checkSubscriptionSettled(tx, sub.Id); err != nil {
		return nil, err
	}
	return &sub, nil
}

// Round down the refundable part of the actual payment once, in its own
// smallest unit. The product can exceed int64 even for valid token packs.
func (s *UserSubscription) unusedPayment(paid int64) int64 {
	if s.BillingUnit == SubscriptionUnitQuota {
		return paid - s.LifetimeUsed
	}
	return unusedSubscriptionShare(paid, s.PurchasedUnits, s.LifetimeUsed)
}

func (s *UserSubscription) refundQuote(tradeNo string) *RefundQuote {
	q := &RefundQuote{TradeNo: tradeNo, SubscriptionID: s.Id, SubscriptionUsedQuota: s.LifetimeUsed}
	if s.BillingUnit != SubscriptionUnitQuota {
		q.SubscriptionBillingUnit = s.BillingUnit
		q.SubscriptionTotalUnits = s.PurchasedUnits
	}
	return q
}

func checkSubscriptionSettled(tx *gorm.DB, subscriptionID int) error {
	var outstanding SubscriptionPreConsumeRecord
	res := lockForUpdate(tx).Select("id").Where("user_subscription_id = ? AND status = ?", subscriptionID, "reserved").Limit(1).Find(&outstanding)
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected > 0 {
		return errors.New("该订阅还有请求待结算，请稍后再退")
	}
	return nil
}

func subscriptionEpayRefundQuote(tx *gorm.DB, topUp *TopUp) (*RefundQuote, *UserSubscription, error) {
	var order SubscriptionOrder
	if err := lockForUpdate(tx).Where("trade_no = ? AND user_id = ? AND payment_provider = ?", topUp.TradeNo, topUp.UserId, PaymentProviderEpay).Take(&order).Error; err != nil {
		return nil, nil, errSubscriptionPayment
	}
	paid, err := subscriptionEpayOrderCents(order.Money)
	if err != nil || paid != topUp.PaidCents || topUp.CreditEnd != 0 || order.PaidQuota != topUp.CreditedQuota || order.EpayMerchant != topUp.EpayMerchant ||
		!positiveFinite(order.EpayUnitPrice) || order.EpayUnitPrice != topUp.EpayUnitPrice {
		return nil, nil, errSubscriptionPayment
	}
	sub, err := lockSubscriptionForRefund(tx, &order, "order")
	if err != nil {
		return nil, nil, err
	}
	scale := decimal.NewFromFloat(order.QuotaPerUnit)
	price := decimal.NewFromFloat(order.EpayUnitPrice)
	var gross int64
	if sub.BillingUnit == SubscriptionUnitQuota {
		// Monetary plans retain the original checkout exchange rate.
		amount, remainder := decimal.NewFromInt(sub.LifetimeUsed).Mul(price).Shift(2).QuoRem(scale, 0)
		if !remainder.IsZero() {
			amount = amount.Add(decimal.NewFromInt(1))
		}
		if amount.IsNegative() || amount.GreaterThanOrEqual(decimal.NewFromInt(paid)) {
			return nil, nil, errors.New("累计消费已达到实付金额，无法退款")
		}
		gross = paid - amount.IntPart()
	} else {
		gross = sub.unusedPayment(paid)
	}
	remaining, clamp := common.QuotaFromDecimalChecked(decimal.NewFromInt(sub.unusedPayment(int64(order.PaidQuota))))
	if clamp != nil {
		return nil, nil, clamp
	}
	if gross <= 0 || remaining <= 0 {
		return nil, nil, errors.New("剩余用量折算后无可退金额")
	}
	quote := sub.refundQuote(order.TradeNo)
	quote.PaidCents, quote.UsedCents = paid, paid-gross
	quote.GrossRefundCents, quote.FeeCents = gross, refundFee(gross)
	quote.RefundCents = gross - quote.FeeCents
	quote.RefundQuota, quote.UnitPrice = remaining, order.EpayUnitPrice
	quote.UsedUSD = decimal.NewFromInt(int64(order.PaidQuota - remaining)).Div(scale).String()
	quote.RemainingUSD = decimal.NewFromInt(gross).Shift(-2).Div(price).String()
	return quote, sub, nil
}

func finishSubscriptionRefund(tx *gorm.DB, sub *UserSubscription, now int64) error {
	wasExpired := sub.Status == "expired" || sub.Status == SubscriptionStatusScheduled
	if err := tx.Model(sub).Updates(map[string]any{"status": subscriptionRefunded, "end_time": min(now, sub.EndTime), "updated_at": now}).Error; err != nil {
		return err
	}
	InvalidateUserSubscriptionGroupCache(sub.UserId)
	if wasExpired {
		return nil
	}
	return restoreGroupAfterRefund(tx, sub, now)
}

// Each purchase records the group that it replaced. When an earlier purchase
// is refunded, its direct successor must no longer restore that entitlement.
// A pending refund can still fail, so preserve its original upgrade until
// there is a definitive outcome.
func restoreGroupAfterRefund(tx *gorm.DB, sub *UserSubscription, now int64) error {
	if sub.UpgradeGroup == "" && sub.DowngradeGroup == "" {
		return nil
	}
	var remaining []UserSubscription
	err := lockForUpdate(tx).Select("id", "upgrade_group", "prev_user_group").
		Where("user_id = ? AND id <> ? AND status IN ? AND end_time > ? AND upgrade_group <> ''", sub.UserId, sub.Id, []string{"active", subscriptionRefundPending}, now).
		Order("id ASC").Find(&remaining).Error
	if err != nil {
		return err
	}
	if len(remaining) == 0 {
		_, err = downgradeUserGroupForSubscriptionTx(tx, sub, now)
		return err
	}
	if sub.UpgradeGroup == "" {
		return nil
	}
	for i := range remaining {
		next := &remaining[i]
		if next.Id < sub.Id {
			continue
		}
		sameUpgrade := next.UpgradeGroup == sub.UpgradeGroup && next.PrevUserGroup == ""
		if sub.PrevUserGroup != "" && (sameUpgrade || next.PrevUserGroup == sub.UpgradeGroup) {
			return tx.Model(next).Update("prev_user_group", sub.PrevUserGroup).Error
		}
		return nil
	}
	// The most recent purchase is ending. Keep any manual group change.
	previous := remaining[len(remaining)-1].UpgradeGroup
	if previous != sub.UpgradeGroup && sub.PrevUserGroup == previous {
		return tx.Model(&User{}).Where(&User{Id: sub.UserId, Group: sub.UpgradeGroup}).Update("group", previous).Error
	}
	return nil
}

func resolveSubscriptionRefund(tx *gorm.DB, refund *TopUpRefund, status string) error {
	if refund.SubscriptionID <= 0 || (refund.PreviousStatus != "active" && refund.PreviousStatus != "expired" && refund.PreviousStatus != SubscriptionStatusScheduled) {
		return errSubscriptionPayment
	}
	var user User
	if err := lockForUpdate(tx).Select("id").First(&user, refund.UserId).Error; err != nil {
		return err
	}
	var sub UserSubscription
	if err := lockForUpdate(tx).Where("id = ? AND user_id = ? AND status = ?", refund.SubscriptionID, refund.UserId, subscriptionRefundPending).Take(&sub).Error; err != nil {
		return errSubscriptionPayment
	}
	switch status {
	case RefundFailed:
		now := common.GetTimestamp()
		if refund.PreviousStatus == "active" && sub.EndTime > 0 && sub.EndTime <= now {
			if err := tx.Model(&sub).Update("status", "expired").Error; err != nil {
				return err
			}
			return restoreGroupAfterRefund(tx, &sub, now)
		}
		return tx.Model(&sub).Update("status", refund.PreviousStatus).Error
	case RefundSuccess:
		sub.Status = refund.PreviousStatus
		return finishSubscriptionRefund(tx, &sub, common.GetTimestamp())
	}
	return nil
}

// Balance purchases are reversed locally. This credits only the unused
// payment less the fee and does not create a fresh FIFO wallet deposit.
func RefundBalanceSubscription(operatorID, subscriptionID int, confirmation *RefundQuote) (*RefundQuote, error) {
	if operatorID <= 0 || subscriptionID <= 0 {
		return nil, errSubscriptionPayment
	}
	var order SubscriptionOrder
	if err := DB.Where("user_subscription_id = ? AND payment_method = ? AND payment_provider = ?", subscriptionID, PaymentMethodBalance, PaymentProviderBalance).Take(&order).Error; err != nil {
		return nil, errSubscriptionPayment
	}
	return order.creditRemainingToWallet(operatorID, false, confirmation)
}

// TransferSubscriptionToWallet returns unused value without a cash payout or fee.
// Resolve ownership before looking up any provider or payment information.
func TransferSubscriptionToWallet(userID, orderID int, confirmation *RefundQuote) (*RefundQuote, error) {
	var order SubscriptionOrder
	if userID <= 0 || orderID <= 0 || DB.Where("id = ? AND user_id = ?", orderID, userID).Take(&order).Error != nil {
		return nil, errSubscriptionPayment
	}
	return order.creditRemainingToWallet(userID, true, confirmation)
}

func (original *SubscriptionOrder) creditRemainingToWallet(operatorID int, transfer bool, confirmation *RefundQuote) (*RefundQuote, error) {
	var quote *RefundQuote
	var order SubscriptionOrder
	external := original.PaymentProvider != PaymentProviderBalance
	subscriptionID := original.UserSubscriptionId
	err := DB.Transaction(func(tx *gorm.DB) error {
		// Match the external refund lock order. The companion also excludes invoices.
		source := PaymentMethodBalance
		var payment TopUp
		if external {
			source = "order"
			if !transfer || (original.PaymentProvider != PaymentProviderEpay && original.PaymentProvider != PaymentProviderStripe) {
				return errSubscriptionPayment
			}
			if err := lockForUpdate(tx).Where("trade_no = ? AND user_id = ? AND amount = 0 AND payment_provider = ?", original.TradeNo, original.UserId, original.PaymentProvider).Take(&payment).Error; err != nil {
				return errSubscriptionPayment
			}
			if payment.Status != common.TopUpStatusSuccess || payment.InvoiceRequestId != 0 || refundBlocksInvoice(payment.RefundStatus) {
				return errors.New("开票中、已开票、退款中或已退回的订单无法转入余额")
			}
		} else if original.PaymentMethod != PaymentMethodBalance {
			return errSubscriptionPayment
		}
		var user User
		if err := lockForUpdate(tx).Select("id", "quota", "wallet_credits", "wallet_in_flight").First(&user, original.UserId).Error; err != nil {
			return err
		}
		if err := checkRefundActivity(tx, &user); err != nil {
			return err
		}
		if err := lockForUpdate(tx).Where("id = ? AND user_id = ? AND trade_no = ? AND user_subscription_id = ? AND payment_provider = ? AND payment_method = ?",
			original.Id, user.Id, original.TradeNo, subscriptionID, original.PaymentProvider, original.PaymentMethod).Take(&order).Error; err != nil {
			return errSubscriptionPayment
		}
		if order.BalanceRefundQuota != 0 || order.RefundedAt != 0 || order.TransferredQuota != 0 {
			return errors.New("该订阅已退回")
		}
		if external && (payment.CreditEnd != 0 || payment.CreditedQuota != order.PaidQuota || payment.Money != order.Money) {
			return errSubscriptionPayment
		}
		sub, err := lockSubscriptionForRefund(tx, &order, source)
		if err != nil {
			return err
		}
		paid := int64(order.PaidQuota)
		gross := sub.unusedPayment(paid)
		if gross <= 0 {
			return errors.New("剩余用量折算后无可退金额")
		}
		fee := refundFee(gross)
		if transfer {
			fee = 0
		}
		net, clamp := common.QuotaFromDecimalChecked(decimal.NewFromInt(gross - fee))
		if clamp != nil {
			return clamp
		}
		if net <= 0 || user.Quota > common.MaxQuota-net || (external && user.WalletCredits > math.MaxInt64-int64(net)) {
			return errors.New("退款后余额超出上限")
		}
		usd := func(quota int64) string {
			return decimal.NewFromInt(quota).Div(decimal.NewFromFloat(order.QuotaPerUnit)).String()
		}
		quote = sub.refundQuote(order.TradeNo)
		quote.BalanceRefund, quote.RefundQuota, quote.WalletTransfer = true, net, transfer
		quote.PaidUSD, quote.UsedUSD, quote.RemainingUSD = usd(paid), usd(paid-gross), usd(gross)
		quote.FeeUSD, quote.RefundUSD = usd(fee), usd(gross-fee)
		if confirmation == nil {
			return nil
		}
		if !quote.matches(confirmation) {
			return errors.New("消费已变动，请重新确认退款金额")
		}
		now := common.GetTimestamp()
		updates := map[string]any{"refunded_by": operatorID, "refunded_at": now}
		if transfer {
			updates["transferred_quota"] = net
		} else {
			updates["balance_refund_quota"] = net
		}
		result := tx.Model(&order).Where("balance_refund_quota = 0 AND transferred_quota = 0 AND refunded_at = 0").Updates(updates)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return errors.New("该订阅已退款")
		}
		if err := finishSubscriptionRefund(tx, sub, now); err != nil {
			return err
		}
		credit := map[string]any{"quota": gorm.Expr("quota + ?", net)}
		if external {
			// Fresh funds must not replenish an older refundable wallet deposit.
			// No cash left the site. Retain the original payment exactly once.
			credit = walletCreditUpdates(net)
			result = tx.Model(&payment).Where("invoice_request_id = 0 AND refund_status IN ?", []string{"", RefundFailed}).
				Update("refund_status", RefundTransferred)
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected != 1 {
				return errSubscriptionPayment
			}
		}
		result = tx.Model(&user).Where("quota <= ? AND wallet_in_flight = 0", common.MaxQuota-net).Updates(credit)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return errors.New("钱包余额已变动")
		}
		return invalidateUserCache(user.Id)
	})
	if err != nil {
		return nil, err
	}
	if confirmation != nil {
		_ = invalidateUserCache(order.UserId)
		action := "余额订阅退款"
		if transfer {
			action = "订阅转余额"
		}
		RecordLog(order.UserId, LogTypeTopup, fmt.Sprintf("%s 订单 %s，订阅 %d，操作人 %d，实付 $%s，累计消费 $%s，手续费 $%s，退回 $%s", action, order.TradeNo, subscriptionID, operatorID, quote.PaidUSD, quote.UsedUSD, quote.FeeUSD, quote.RefundUSD))
	}
	return quote, nil
}
