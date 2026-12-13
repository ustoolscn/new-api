package model

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"math"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/shopspring/decimal"
	"gorm.io/gorm"
)

const (
	RefundProcessing = "processing"
	RefundReview     = "review"
	RefundSuccess    = "success"
	RefundFailed     = "failed"

	commissionRefundHold = "refund_hold"
	commissionReversed   = "reversed"
)

// One durable attempt per gateway submission. A timeout is not a rejection.
type TopUpRefund struct {
	OutRefundNo string `json:"out_refund_no" gorm:"type:varchar(32);uniqueIndex"`
	RefundNo    string `json:"refund_no" gorm:"type:varchar(128)"`
	Id          int    `json:"id"`
	TopUpId     int    `json:"top_up_id" gorm:"index"`
	UserId      int    `json:"user_id" gorm:"index"`
	TradeNo     string `json:"trade_no" gorm:"type:varchar(255)"`
	FeeCents    int64  `json:"fee_cents" gorm:"not null;default:0"`
	RefundCents int64  `json:"refund_cents"`
	RefundQuota int    `json:"refund_quota"`
	Status      string `json:"status" gorm:"type:varchar(20);index"`
	ReviewedBy  int    `json:"reviewed_by"`
	CreatedAt   int64  `json:"created_at" gorm:"autoCreateTime"`
	UpdatedAt   int64  `json:"updated_at" gorm:"autoUpdateTime"`
}

type RefundQuote struct {
	PaidCents        int64   `json:"paid_cents"`
	UsedCents        int64   `json:"used_cents"`
	GrossRefundCents int64   `json:"gross_refund_cents"`
	FeeCents         int64   `json:"fee_cents"`
	RefundCents      int64   `json:"refund_cents"`
	RefundQuota      int     `json:"refund_quota"`
	UnitPrice        float64 `json:"unit_price"`
	UsedUSD          string  `json:"used_usd"`
	RemainingUSD     string  `json:"remaining_usd"`
}

func refundBlocksInvoice(status string) bool {
	return status != "" && status != RefundFailed
}

func EpayMerchantID(baseURL, pid string) string {
	// Bind the payment to a gateway and merchant without persisting the secret.
	return fmt.Sprintf("%x", sha256.Sum256([]byte(strings.TrimRight(baseURL, "/")+"\n"+pid)))
}

func EpayRefundsEnabled() bool {
	common.OptionMapRWMutex.RLock()
	defer common.OptionMapRWMutex.RUnlock()
	settings := operation_setting.GetPaymentSetting()
	return settings.EpayRefundEnabled && settings.EpayRefundPrivateKey != "" && settings.EpayPlatformPublicKey != "" && !common.BatchUpdateEnabled &&
		operation_setting.IsPaymentComplianceConfirmed() && strings.HasPrefix(operation_setting.PayAddress, "https://") &&
		operation_setting.EpayId != ""
}

// Serialize entry to a billable request with refund reservation on the user
// row. Trusted requests may have zero precharge and settle only after streaming.
func BeginWalletRequest(userID int) error {
	result := DB.Model(&User{}).Where("id = ?", userID).UpdateColumn("wallet_in_flight", gorm.Expr("wallet_in_flight + 1"))
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return errors.New("钱包不存在")
	}
	return nil
}

func EndWalletRequest(userID int) {
	if err := DB.Model(&User{}).Where("id = ? AND wallet_in_flight > 0", userID).
		UpdateColumn("wallet_in_flight", gorm.Expr("wallet_in_flight - 1")).Error; err != nil {
		common.SysError(fmt.Sprintf("释放钱包请求失败 user=%d: %v", userID, err))
	}
}

// FIFO: later deposits (including gifts) cannot replenish an earlier order.
// A later refund has already removed its unused quota from both the available
// balance and those later deposits. Usage reversals do not create deposits.
func (order *TopUp) refundQuote(user *User, laterReturns int64) (*RefundQuote, error) {
	if order.Amount <= 0 || order.CreditedQuota <= 0 || order.CreditedQuota > common.MaxQuota ||
		order.CreditEnd < int64(order.CreditedQuota) || user.WalletCredits < order.CreditEnd ||
		order.EpayUnitPrice <= 0 || math.IsNaN(order.EpayUnitPrice) || math.IsInf(order.EpayUnitPrice, 0) {
		return nil, errors.New("缺少可靠的充值记录，请联系管理员核对")
	}
	paid := order.PaidCents
	if paid <= 0 {
		return nil, errors.New("订单实付金额无效")
	}
	later := user.WalletCredits - order.CreditEnd
	if laterReturns < 0 || laterReturns > later || user.Quota <= 0 {
		return nil, errors.New("该订单无可退余额")
	}
	remaining := min(int64(order.CreditedQuota), int64(user.Quota)-(later-laterReturns))
	if remaining <= 0 {
		return nil, errors.New("该订单额度已用完")
	}
	// The balance is already bounded by the order's checked credited quota.
	refundQuota, clamp := common.QuotaFromDecimalChecked(decimal.NewFromInt(remaining))
	if clamp != nil {
		return nil, clamp
	}
	total := decimal.NewFromInt(order.Amount)
	used := decimal.NewFromInt(int64(order.CreditedQuota) - remaining).Mul(total)
	credited := decimal.NewFromInt(int64(order.CreditedQuota))
	// Round the usage charge up once, to whole fen, before subtraction.
	amount, remainder := used.Mul(decimal.NewFromFloat(order.EpayUnitPrice)).Shift(2).QuoRem(credited, 0)
	if !remainder.IsZero() {
		amount = amount.Add(decimal.NewFromInt(1))
	}
	if amount.IsNegative() || amount.GreaterThanOrEqual(decimal.NewFromInt(paid)) {
		return nil, errors.New("按充值时原价计算的消费金额已达到实付金额，无法退款")
	}
	// Charge 1% of the refundable amount after usage. Round the fee once
	// to the nearest fen (half up). Only the net amount goes to Epay.
	usedCents := amount.IntPart()
	gross := paid - usedCents
	fee := gross / 100
	if gross%100 >= 50 {
		fee++
	}
	usedUSD := used.Div(credited)
	return &RefundQuote{
		PaidCents: paid, UsedCents: usedCents, GrossRefundCents: gross,
		FeeCents: fee, RefundCents: gross - fee,
		RefundQuota: refundQuota, UnitPrice: order.EpayUnitPrice,
		UsedUSD: usedUSD.String(), RemainingUSD: total.Sub(usedUSD).String(),
	}, nil
}

// Use one read for the visible page, including any later refunds outside it.
// This is a display hint only. Submission rechecks the quote under row locks.
func setOrderRefundAvailability(userID int, orders []UserOrder) error {
	rows := make(map[int]*UserOrder)
	ids := make([]int, 0, len(orders))
	for i := range orders {
		order := &orders[i]
		if order.OrderType == UserOrderTypeRecharge && order.PaymentProvider == PaymentProviderEpay && order.InvoiceEligible {
			rows[order.Id] = order
			ids = append(ids, order.Id)
		}
	}
	if len(ids) == 0 {
		return nil
	}
	common.OptionMapRWMutex.RLock()
	merchant := EpayMerchantID(operation_setting.PayAddress, operation_setting.EpayId)
	common.OptionMapRWMutex.RUnlock()
	var snapshots []struct {
		TopUp
		Quota         int
		WalletCredits int64
		LaterReturns  int64
	}
	err := DB.Table("top_ups").
		Select(`top_ups.id, top_ups.amount, top_ups.credited_quota, top_ups.credit_end, top_ups.paid_cents,
			top_ups.epay_unit_price, users.quota, users.wallet_credits,
			(SELECT COALESCE(SUM(later.refund_quota), 0) FROM top_ups AS later
			 WHERE later.user_id = top_ups.user_id AND later.credit_end > top_ups.credit_end) AS later_returns`).
		Joins("JOIN users ON users.id = top_ups.user_id").
		Where("top_ups.user_id = ? AND top_ups.id IN ? AND top_ups.epay_merchant = ?", userID, ids, merchant).
		Where("top_ups.epay_trade_no <> '' AND top_ups.credited_quota > 0 AND top_ups.epay_unit_price > 0").
		Scan(&snapshots).Error
	if err != nil {
		return err
	}
	for _, snapshot := range snapshots {
		user := User{Quota: snapshot.Quota, WalletCredits: snapshot.WalletCredits}
		_, err := snapshot.refundQuote(&user, snapshot.LaterReturns)
		rows[snapshot.Id].RefundAvailable = err == nil
		rows[snapshot.Id].RefundExhausted = err != nil
	}
	return nil
}

func EpayRefundOrder(userID, orderID int, merchant string) (*TopUp, error) {
	var order TopUp
	if userID <= 0 || orderID <= 0 || merchant == "" {
		return nil, ErrTopUpNotFound
	}
	err := DB.Where("id = ? AND user_id = ? AND status = ? AND payment_provider = ?", orderID, userID, common.TopUpStatusSuccess, PaymentProviderEpay).
		Where("amount > 0 AND paid_cents > 0 AND credited_quota > 0").First(&order).Error
	if err != nil || order.EpayMerchant != merchant || order.EpayTradeNo == "" {
		return nil, ErrTopUpNotFound
	}
	return &order, nil
}

func UnresolvedEpayRefund(userID, orderID int) (*TopUpRefund, error) {
	var refund TopUpRefund
	err := DB.Where("user_id = ? AND top_up_id = ?", userID, orderID).
		Where("status = ? OR (status = ? AND created_at < ?)", RefundReview, RefundProcessing, common.GetTimestamp()-300).
		First(&refund).Error
	if err != nil {
		return nil, errors.New("退款仍在处理或已完成，请刷新订单")
	}
	return &refund, nil
}

// A nil confirmation previews the same calculation without reserving funds.
// On confirmation compare BOTH cash and quota: a small debit can change the
// quota removed without changing the rounded amount shown to the user.
func PrepareEpayRefund(userID, orderID int, merchant string, confirmation *RefundQuote) (*RefundQuote, *TopUpRefund, error) {
	if userID <= 0 || orderID <= 0 || merchant == "" {
		return nil, nil, ErrTopUpNotFound
	}
	var quote *RefundQuote
	var attempt *TopUpRefund
	err := DB.Transaction(func(tx *gorm.DB) error {
		var order TopUp
		if err := lockForUpdate(tx).Where("id = ? AND user_id = ?", orderID, userID).First(&order).Error; err != nil {
			return ErrTopUpNotFound
		}
		if order.Status != common.TopUpStatusSuccess || order.PaymentProvider != PaymentProviderEpay ||
			order.Amount <= 0 || order.EpayMerchant != merchant || order.TradeNo == "" || order.EpayTradeNo == "" {
			return errors.New("该订单不支持易支付自助退款")
		}
		if order.InvoiceRequestId != 0 || refundBlocksInvoice(order.RefundStatus) {
			return errors.New("订单已申请开票或退款，请刷新订单")
		}
		var user User
		if err := lockForUpdate(tx).Select("id", "quota", "wallet_credits", "wallet_in_flight").First(&user, userID).Error; err != nil {
			return err
		}
		if user.WalletInFlight != 0 || common.BatchUpdateEnabled {
			return errors.New("钱包仍有请求待结算，请稍后重试")
		}
		var tasks int64
		if err := tx.Model(&Task{}).Where("user_id = ? AND status NOT IN ?", userID, []string{TaskStatusSuccess, TaskStatusFailure}).
			Count(&tasks).Error; err != nil {
			return err
		}
		if tasks > 0 {
			return errors.New("还有异步任务未结算，请在任务结束后退款")
		}
		var laterReturns int64
		if err := tx.Model(&TopUp{}).Select("COALESCE(SUM(refund_quota), 0)").
			Where("user_id = ? AND credit_end > ?", userID, order.CreditEnd).Scan(&laterReturns).Error; err != nil {
			return err
		}
		var err error
		quote, err = order.refundQuote(&user, laterReturns)
		if err != nil {
			return err
		}
		var commission ReferralCommission
		result := lockForUpdate(tx).Where("top_up_id = ?", order.Id).Limit(1).Find(&commission)
		if result.Error != nil {
			return result.Error
		}
		if commission.Id != 0 && commission.Status != ReferralCommissionStatusPending {
			return errors.New("该订单返佣已结算，请联系管理员核对退款")
		}
		if confirmation == nil {
			return nil
		}
		if confirmation.RefundCents != quote.RefundCents || confirmation.RefundQuota != quote.RefundQuota {
			return errors.New("余额已变动，请重新确认退款金额")
		}
		if commission.Id != 0 {
			if err := tx.Model(&commission).Update("status", commissionRefundHold).Error; err != nil {
				return err
			}
		}
		attempt = &TopUpRefund{TopUpId: orderID, UserId: userID, TradeNo: order.TradeNo, OutRefundNo: common.GetUUID(),
			FeeCents: quote.FeeCents, RefundCents: quote.RefundCents, RefundQuota: quote.RefundQuota, Status: RefundProcessing}
		if err := tx.Create(attempt).Error; err != nil {
			return err
		}
		result = tx.Model(&order).Where("refund_status IN ? AND invoice_request_id = 0", []string{"", RefundFailed}).
			Updates(map[string]any{"refund_status": RefundProcessing, "refund_cents": quote.RefundCents, "refund_quota": quote.RefundQuota})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return errors.New("订单状态已变动")
		}
		result = tx.Model(&user).Where("quota >= ? AND wallet_in_flight = 0", quote.RefundQuota).
			Update("quota", gorm.Expr("quota - ?", quote.RefundQuota))
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return errors.New("钱包余额已变动")
		}
		return nil
	})
	if err != nil {
		return nil, nil, err
	}
	if attempt != nil {
		_ = invalidateUserCache(userID)
	}
	return quote, attempt, nil
}

// ResolveEpayRefund never contacts the gateway. Only a confirmed rejection
// releases the hold. A crashed worker's attempt can be reconciled by root.
func ResolveEpayRefund(id int, status, refundNo string, reviewer int) error {
	if id <= 0 || (status != RefundSuccess && status != RefundFailed && status != RefundReview) {
		return errors.New("无效的退款状态")
	}
	var refund TopUpRefund
	err := DB.Transaction(func(tx *gorm.DB) error {
		if err := lockForUpdate(tx).First(&refund, id).Error; err != nil {
			return err
		}
		if reviewer > 0 {
			if status == RefundReview || (refund.Status != RefundReview &&
				!(refund.Status == RefundProcessing && common.GetTimestamp()-refund.CreatedAt > 300)) {
				return errors.New("退款尚在处理或已完成核对")
			}
		} else if refund.Status != RefundProcessing && !(refund.Status == RefundReview && status != RefundReview) {
			return errors.New("该退款已处理")
		}
		var order TopUp
		if err := lockForUpdate(tx).First(&order, refund.TopUpId).Error; err != nil {
			return err
		}
		if order.RefundStatus != refund.Status || order.UserId != refund.UserId || order.RefundQuota != refund.RefundQuota ||
			order.RefundCents != refund.RefundCents || refund.RefundQuota <= 0 || refund.RefundQuota > order.CreditedQuota {
			return errors.New("退款记录与订单不一致")
		}
		updates := map[string]any{"refund_status": status}
		if status == RefundFailed {
			result := tx.Model(&User{}).Where("id = ? AND quota <= ?", refund.UserId, common.MaxQuota-refund.RefundQuota).
				Update("quota", gorm.Expr("quota + ?", refund.RefundQuota))
			if result.Error != nil || result.RowsAffected != 1 {
				return errors.New("未能恢复冻结额度，请人工核对")
			}
			updates["refund_quota"], updates["refund_cents"] = 0, 0
		}
		if status != RefundReview {
			var commission ReferralCommission
			if err := lockForUpdate(tx).Where("top_up_id = ? AND status = ?", order.Id, commissionRefundHold).
				Limit(1).Find(&commission).Error; err != nil {
				return err
			}
			if commission.Id != 0 {
				commission.Status = ReferralCommissionStatusPending
				if status == RefundSuccess {
					used := order.CreditedQuota - refund.RefundQuota
					portion := decimal.NewFromInt(int64(commission.CommissionQuota)).Mul(decimal.NewFromInt(int64(used)))
					retained, clamp := common.QuotaFromDecimalChecked(portion.DivRound(decimal.NewFromInt(int64(order.CreditedQuota)), 12).Truncate(0))
					if clamp != nil {
						return clamp
					}
					commission.RechargeQuota, commission.CommissionQuota = used, retained
					if retained == 0 {
						commission.Status = commissionReversed
					}
				}
				if err := tx.Save(&commission).Error; err != nil {
					return err
				}
			}
		}
		if err := tx.Model(&order).Updates(updates).Error; err != nil {
			return err
		}
		return tx.Model(&refund).Updates(map[string]any{"status": status, "reviewed_by": reviewer, "refund_no": refundNo}).Error
	})
	if err == nil {
		_ = invalidateUserCache(refund.UserId)
		RecordLog(refund.UserId, LogTypeTopup, fmt.Sprintf("易支付退款 订单 %s，退款记录 %d，退款金额 %d 分，手续费 %d 分，额度 %d，状态 %s，核对人 %d", refund.TradeNo, id, refund.RefundCents, refund.FeeCents, refund.RefundQuota, status, reviewer))
	}
	return err
}
