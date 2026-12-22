package model

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"math"
	"strings"
	"sync"
	"sync/atomic"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/shopspring/decimal"
	"gorm.io/gorm"
)

const (
	RefundProcessing  = "processing"
	RefundReview      = "review"
	RefundSuccess     = "success"
	RefundFailed      = "failed"
	RefundTransferred = "transferred"

	commissionRefundHold = "refund_hold"
	commissionReversed   = "reversed"
)

// One durable attempt per gateway submission. A timeout is not a rejection.
type TopUpRefund struct {
	SubscriptionID int    `json:"subscription_id,omitempty" gorm:"not null;default:0"`
	PreviousStatus string `json:"-" gorm:"type:varchar(32)"`
	OutRefundNo    string `json:"out_refund_no" gorm:"type:varchar(32);uniqueIndex"`
	RefundNo       string `json:"refund_no" gorm:"type:varchar(128)"`
	Id             int    `json:"id"`
	TopUpId        int    `json:"top_up_id" gorm:"index"`
	UserId         int    `json:"user_id" gorm:"index"`
	TradeNo        string `json:"trade_no" gorm:"type:varchar(255)"`
	FeeCents       int64  `json:"fee_cents" gorm:"not null;default:0"`
	RefundCents    int64  `json:"refund_cents"`
	RefundQuota    int    `json:"refund_quota"`
	Status         string `json:"status" gorm:"type:varchar(20);index"`
	ReviewedBy     int    `json:"reviewed_by"`
	CreatedAt      int64  `json:"created_at" gorm:"autoCreateTime"`
	UpdatedAt      int64  `json:"updated_at" gorm:"autoUpdateTime"`
}

type RefundQuote struct {
	SubscriptionID          int     `json:"subscription_id,omitempty"`
	SubscriptionUsedQuota   int64   `json:"subscription_used_quota,omitempty"`
	SubscriptionBillingUnit string  `json:"subscription_billing_unit,omitempty"`
	SubscriptionTotalUnits  int64   `json:"subscription_total_units,omitempty"`
	BalanceRefund           bool    `json:"balance_refund,omitempty"`
	WalletTransfer          bool    `json:"wallet_transfer,omitempty"`
	PaidUSD                 string  `json:"paid_usd,omitempty"`
	FeeUSD                  string  `json:"fee_usd,omitempty"`
	RefundUSD               string  `json:"refund_usd,omitempty"`
	TradeNo                 string  `json:"trade_no"`
	PaidCents               int64   `json:"paid_cents"`
	UsedCents               int64   `json:"used_cents"`
	GrossRefundCents        int64   `json:"gross_refund_cents"`
	FeeCents                int64   `json:"fee_cents"`
	RefundCents             int64   `json:"refund_cents"`
	RefundQuota             int     `json:"refund_quota"`
	UnitPrice               float64 `json:"unit_price"`
	UsedUSD                 string  `json:"used_usd"`
	RemainingUSD            string  `json:"remaining_usd"`
}

func (q *RefundQuote) matches(confirmation *RefundQuote) bool {
	return confirmation != nil && confirmation.TradeNo == q.TradeNo && confirmation.RefundCents == q.RefundCents &&
		confirmation.RefundQuota == q.RefundQuota && confirmation.SubscriptionID == q.SubscriptionID &&
		confirmation.BalanceRefund == q.BalanceRefund && confirmation.WalletTransfer == q.WalletTransfer &&
		confirmation.SubscriptionUsedQuota == q.SubscriptionUsedQuota &&
		confirmation.SubscriptionBillingUnit == q.SubscriptionBillingUnit && confirmation.SubscriptionTotalUnits == q.SubscriptionTotalUnits
}

func refundFee(gross int64) int64 {
	fee := gross / 100
	if gross%100 >= 50 {
		fee++
	}
	return fee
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
	return settings.EpayRefundEnabled && operation_setting.EpayKey != "" &&
		strings.HasPrefix(operation_setting.PayAddress, "https://") &&
		operation_setting.EpayId != ""
}

// Option propagation is asynchronous. A node must drain requests started
// before activation and their last batch before advertising readiness.
var walletGuards struct {
	armed       atomic.Bool
	unprotected atomic.Int64
	ready       atomic.Bool
}

// Called by the instance reporter. After publishing "not ready" the
// reporter can disarm, never before the update has reached the shared DB.
func ArmWalletGuards() bool {
	walletGuards.armed.Store(true)
	if walletGuards.ready.Load() {
		return true
	}
	if walletGuards.unprotected.Load() != 0 {
		return false
	}
	if common.BatchUpdateEnabled && !FlushBatchUpdates() {
		return false
	}
	walletGuards.ready.Store(true)
	return true
}

func DisarmWalletGuards() {
	walletGuards.ready.Store(false)
	walletGuards.armed.Store(false)
}

func TrackWalletRequest(userID int) (func(), error) {
	if !walletGuards.armed.Load() {
		walletGuards.unprotected.Add(1)
		if !walletGuards.armed.Load() {
			return func() { walletGuards.unprotected.Add(-1) }, nil
		}
		walletGuards.unprotected.Add(-1)
	}
	if err := BeginWalletRequest(userID); err != nil {
		return nil, err
	}
	return func() { EndWalletRequest(userID) }, nil
}

// In batch mode each node holds one durable guard per busy wallet, shared by
// concurrent requests. A completed request can still have uncommitted charges.
// Only the batch writing the last charges can release that node's guard.
var walletBatches [256]struct {
	sync.Mutex
	active map[int]int
}

func BeginWalletRequest(userID int) error {
	if common.BatchUpdateEnabled {
		shard := &walletBatches[uint(userID)%uint(len(walletBatches))]
		shard.Lock()
		defer shard.Unlock()
		if _, exists := shard.active[userID]; exists {
			shard.active[userID]++
			return nil
		}
		if err := acquireWalletGuard(userID); err != nil {
			return err
		}
		if shard.active == nil {
			shard.active = make(map[int]int)
		}
		shard.active[userID] = 1
		return nil
	}
	return acquireWalletGuard(userID)
}

func acquireWalletGuard(userID int) error {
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
	if common.BatchUpdateEnabled {
		shard := &walletBatches[uint(userID)%uint(len(walletBatches))]
		shard.Lock()
		defer shard.Unlock()
		if shard.active[userID] > 0 {
			shard.active[userID]--
		}
		return
	}
	if err := DB.Model(&User{}).Where("id = ? AND wallet_in_flight > 0", userID).
		UpdateColumn("wallet_in_flight", gorm.Expr("wallet_in_flight - 1")).Error; err != nil {
		common.SysError(fmt.Sprintf("释放钱包请求失败 user=%d: %v", userID, err))
	}
}

// Detach BEFORE snapshotting the quota deltas. Subsequent requests must
// acquire a separate database guard even while this batch is in flight.
func detachIdleWallets() map[int]bool {
	idle := make(map[int]bool)
	for i := range walletBatches {
		shard := &walletBatches[i]
		shard.Lock()
		for id, count := range shard.active {
			if count == 0 {
				idle[id] = true
				delete(shard.active, id)
			}
		}
		shard.Unlock()
	}
	return idle
}

// Background billing adjustments can run outside the HTTP request lifetime.
// Join the same durable guard before exposing the delta to the batch writer.
func queueWalletDelta(id, delta int) error {
	end, err := TrackWalletRequest(id)
	if err != nil {
		return err
	}
	defer end()
	addNewRecord(BatchUpdateTypeUserQuota, id, delta)
	return nil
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
	fee := refundFee(gross)
	usedUSD := used.Div(credited)
	return &RefundQuote{
		TradeNo: order.TradeNo, PaidCents: paid, UsedCents: usedCents, GrossRefundCents: gross,
		FeeCents: fee, RefundCents: gross - fee,
		RefundQuota: refundQuota, UnitPrice: order.EpayUnitPrice,
		UsedUSD: usedUSD.String(), RemainingUSD: total.Sub(usedUSD).String(),
	}, nil
}

// MarkAdminRefundOptions exposes the action only on the admin billing list.
// The authoritative remaining balance is checked under lock in the preview.
func MarkAdminRefundOptions(orders []AdminTopUp) {
	if !EpayRefundsEnabled() {
		return
	}
	common.OptionMapRWMutex.RLock()
	merchant := EpayMerchantID(operation_setting.PayAddress, operation_setting.EpayId)
	common.OptionMapRWMutex.RUnlock()
	for i := range orders {
		order := &orders[i]
		order.RefundAvailable = order.PaymentProvider == PaymentProviderEpay && order.Status == common.TopUpStatusSuccess &&
			order.Amount >= 0 && order.PaidCents > 0 && order.CreditedQuota > 0 && order.EpayUnitPrice > 0 &&
			order.EpayTradeNo != "" && order.EpayMerchant == merchant && order.InvoiceRequestId == 0 && !refundBlocksInvoice(order.RefundStatus)
	}
}

func checkRefundActivity(tx *gorm.DB, user *User) error {
	if user.WalletInFlight != 0 {
		return errors.New("钱包仍有请求待结算，请稍后重试")
	}
	var tasks int64
	if err := tx.Model(&Task{}).Where("user_id = ? AND status NOT IN ?", user.Id, []string{TaskStatusSuccess, TaskStatusFailure}).
		Count(&tasks).Error; err != nil {
		return err
	}
	if tasks > 0 {
		return errors.New("还有异步任务未结算，请在任务结束后退款")
	}

	return nil
}

// A nil confirmation previews the same calculation without reserving funds.
// On confirmation compare BOTH cash and quota: a small debit can change the
// quota removed without changing the rounded amount shown to the user.
func PrepareEpayRefund(operatorID, orderID int, merchant string, confirmation *RefundQuote) (*RefundQuote, *TopUpRefund, error) {
	if operatorID <= 0 || orderID <= 0 || merchant == "" {
		return nil, nil, ErrTopUpNotFound
	}
	var quote *RefundQuote
	var attempt *TopUpRefund
	err := DB.Transaction(func(tx *gorm.DB) error {
		var order TopUp
		if err := lockForUpdate(tx).First(&order, orderID).Error; err != nil {
			return ErrTopUpNotFound
		}
		userID := order.UserId
		if userID <= 0 || order.Status != common.TopUpStatusSuccess || order.PaymentProvider != PaymentProviderEpay ||
			order.Amount < 0 || order.EpayMerchant != merchant || order.TradeNo == "" || order.EpayTradeNo == "" {
			return errors.New("该订单不支持易支付退款")
		}
		if order.InvoiceRequestId != 0 {
			return errors.New("开票中或已开票的订单不能退款")
		}
		if refundBlocksInvoice(order.RefundStatus) {
			return errors.New("订单正在退款或已退款，请刷新订单")
		}
		var user User
		if err := lockForUpdate(tx).Select("id", "quota", "wallet_credits", "wallet_in_flight").First(&user, userID).Error; err != nil {
			return err
		}
		if err := checkRefundActivity(tx, &user); err != nil {
			return err
		}
		var sub *UserSubscription
		var err error
		if order.Amount == 0 {
			quote, sub, err = subscriptionEpayRefundQuote(tx, &order)
		} else {
			var laterReturns int64
			if err := tx.Model(&TopUp{}).Select("COALESCE(SUM(refund_quota), 0)").
				Where("user_id = ? AND credit_end > ?", userID, order.CreditEnd).Scan(&laterReturns).Error; err != nil {
				return err
			}
			quote, err = order.refundQuote(&user, laterReturns)
		}
		if err != nil {
			return err
		}
		var commission ReferralCommission
		result := lockForUpdate(tx).Where("top_up_id = ?", order.Id).Limit(1).Find(&commission)
		if result.Error != nil {
			return result.Error
		}
		if commission.Id != 0 && ((commission.Status != ReferralCommissionStatusPending && commission.Status != ReferralCommissionStatusClaimed) ||
			commission.ClawbackQuota != 0 || commission.CommissionQuota <= 0 || commission.CommissionQuota > common.MaxQuota) {
			return errors.New("该订单返佣记录异常，请联系管理员核对退款")
		}
		if confirmation == nil {
			return nil
		}
		if !quote.matches(confirmation) {
			return errors.New("余额已变动，请重新确认退款金额")
		}
		// Claimed rewards cannot be claimed again. Leave the payout intact
		// while the gateway result is unknown.
		if commission.Status == ReferralCommissionStatusPending {
			if err := tx.Model(&commission).Update("status", commissionRefundHold).Error; err != nil {
				return err
			}
		}
		attempt = &TopUpRefund{TopUpId: orderID, UserId: userID, ReviewedBy: operatorID, TradeNo: order.TradeNo, OutRefundNo: common.GetUUID(),
			FeeCents: quote.FeeCents, RefundCents: quote.RefundCents, RefundQuota: quote.RefundQuota, Status: RefundProcessing}
		if sub != nil {
			attempt.SubscriptionID, attempt.PreviousStatus = sub.Id, sub.Status
			held := tx.Model(sub).Where("status = ? AND lifetime_used = ?", sub.Status, quote.SubscriptionUsedQuota).Update("status", subscriptionRefundPending)
			if held.Error != nil {
				return held.Error
			}
			if held.RowsAffected != 1 {
				return errors.New("订阅状态已变动")
			}
		}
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
		if sub != nil {
			return nil
		}
		result = tx.Model(&user).Where("quota >= ? AND wallet_in_flight = 0", quote.RefundQuota).
			Update("quota", gorm.Expr("quota - ?", quote.RefundQuota))
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return errors.New("钱包余额已变动")
		}
		// Invalidate before releasing the user row lock. An incoming request
		// must acquire that same lock before its wallet precheck.
		return invalidateUserCache(userID)
	})
	if err != nil {
		return nil, nil, err
	}
	if attempt != nil {
		_ = invalidateUserCache(attempt.UserId)
	}
	return quote, attempt, nil
}

// resolveReferralRefund runs under the same payment lock as refund settlement.
// Pending and previously paid commissions retain the same share of the original
// award, independent of later changes to the rate or the gateway fee.
func resolveReferralRefund(tx *gorm.DB, order *TopUp, status string) error {
	var commission ReferralCommission
	if err := lockForUpdate(tx).Where("top_up_id = ?", order.Id).Limit(1).Find(&commission).Error; err != nil {
		return err
	}
	if commission.Id == 0 {
		return nil
	}
	claimed := commission.Status == ReferralCommissionStatusClaimed
	if !claimed && commission.Status != commissionRefundHold {
		return errors.New("退款返佣记录状态异常")
	}
	if status == RefundFailed {
		if claimed {
			return nil
		}
		return tx.Model(&commission).Update("status", ReferralCommissionStatusPending).Error
	}
	if status != RefundSuccess || commission.ClawbackQuota != 0 || commission.CommissionQuota <= 0 ||
		commission.CommissionQuota > common.MaxQuota || order.CreditedQuota > common.MaxQuota {
		return errors.New("退款返佣记录异常")
	}
	used := order.CreditedQuota - order.RefundQuota
	portion := decimal.NewFromInt(int64(commission.CommissionQuota)).Mul(decimal.NewFromInt(int64(used)))
	retainedQuota, _ := portion.QuoRem(decimal.NewFromInt(int64(order.CreditedQuota)), 0)
	retained, clamp := common.QuotaFromDecimalChecked(retainedQuota)
	if clamp != nil {
		return clamp
	}
	commission.Status = ReferralCommissionStatusPending
	if claimed {
		commission.ClawbackQuota = commission.CommissionQuota - retained
		commission.Status = commissionClawback
	} else if retained == 0 {
		commission.Status = commissionReversed
	}
	commission.RechargeQuota, commission.CommissionQuota = used, retained
	return tx.Save(&commission).Error
}

// ResolveEpayRefund never contacts the gateway. Only a confirmed rejection
// releases the hold. A crashed worker's attempt can be reconciled by root.
func ResolveEpayRefund(id int, status string, reviewer int) error {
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
		} else if refund.Status != RefundProcessing {
			return errors.New("该退款已处理")
		}
		var order TopUp
		if err := lockForUpdate(tx).First(&order, refund.TopUpId).Error; err != nil {
			return err
		}
		if (order.Amount == 0) != (refund.SubscriptionID > 0) || order.TradeNo != refund.TradeNo || order.RefundStatus != refund.Status || order.UserId != refund.UserId || order.RefundQuota != refund.RefundQuota ||
			order.RefundCents != refund.RefundCents || refund.RefundQuota <= 0 || refund.RefundQuota > order.CreditedQuota {
			return errors.New("退款记录与订单不一致")
		}
		updates := map[string]any{"refund_status": status}
		if refund.SubscriptionID > 0 {
			if err := resolveSubscriptionRefund(tx, &refund, status); err != nil {
				return err
			}
		} else if status == RefundFailed {
			result := tx.Model(&User{}).Where("id = ? AND quota <= ?", refund.UserId, common.MaxQuota-refund.RefundQuota).
				Update("quota", gorm.Expr("quota + ?", refund.RefundQuota))
			if result.Error != nil || result.RowsAffected != 1 {
				return errors.New("未能恢复冻结额度，请人工核对")
			}
		}
		if status == RefundFailed {
			updates["refund_quota"], updates["refund_cents"] = 0, 0
		}
		if status != RefundReview {
			if err := resolveReferralRefund(tx, &order, status); err != nil {
				return err
			}
		}
		if err := tx.Model(&order).Updates(updates).Error; err != nil {
			return err
		}
		// Preserve the administrator who initiated the payment. A separate
		// reconciliation operator is recorded in the audit log.
		return tx.Model(&refund).Update("status", status).Error
	})
	if err == nil {
		_ = invalidateUserCache(refund.UserId)
		RecordLog(refund.UserId, LogTypeTopup, fmt.Sprintf("易支付退款 订单 %s，退款记录 %d，发起人 %d，退款金额 %d 分，手续费 %d 分，额度 %d，状态 %s，核对人 %d", refund.TradeNo, id, refund.ReviewedBy, refund.RefundCents, refund.FeeCents, refund.RefundQuota, status, reviewer))
	}
	return err
}
