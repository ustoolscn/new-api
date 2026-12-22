package model

import (
	"errors"
	"fmt"
	"math"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/shopspring/decimal"
	"gorm.io/gorm"
)

const (
	ReferralCommissionStatusPending = "pending"
	ReferralCommissionStatusClaimed = "claimed"
	commissionClawback              = "clawback"
)

// CommissionQuota is the net earned amount. Until a claim offsets a refund,
// the original payout still counts as claimed and its reversal reduces pending.
const referralCommissionTotalsSQL = `
	COALESCE(SUM(CASE status
		WHEN '` + ReferralCommissionStatusPending + `' THEN commission_quota
		WHEN '` + commissionClawback + `' THEN -clawback_quota
		ELSE 0 END), 0) AS pending_quota,
	COALESCE(SUM(CASE status
		WHEN '` + ReferralCommissionStatusClaimed + `' THEN commission_quota
		WHEN '` + commissionClawback + `' THEN commission_quota + clawback_quota
		ELSE 0 END), 0) AS claimed_quota,
	COALESCE(SUM(commission_quota), 0) AS total_quota`

type referralCommissionTotals struct {
	InviterId    int
	PendingQuota int64
	ClaimedQuota int64
	TotalQuota   int64
}

type ReferralCommission struct {
	Id              int     `json:"id"`
	InviterId       int     `json:"inviter_id" gorm:"index;index:idx_referral_commission_inviter_status,priority:1"`
	InviteeId       int     `json:"invitee_id" gorm:"index"`
	TopUpId         int     `json:"topup_id" gorm:"uniqueIndex"`
	RechargeQuota   int     `json:"recharge_quota"`
	CommissionQuota int     `json:"commission_quota"`
	ClawbackQuota   int     `json:"-" gorm:"not null;default:0"` // Retain the reversal on the original payment after it is offset.
	Rate            float64 `json:"rate"`
	Status          string  `json:"status" gorm:"type:varchar(20);index:idx_referral_commission_inviter_status,priority:2"`
	CreatedAt       int64   `json:"created_at" gorm:"autoCreateTime"`
	ClaimedAt       int64   `json:"claimed_at"`
}

type ReferralInvitedUser struct {
	Id                   int    `json:"id"`
	Username             string `json:"username"`
	DisplayName          string `json:"display_name"`
	CreatedAt            int64  `json:"created_at"`
	TopUpCount           int64  `json:"top_up_count"`
	RechargeQuotaTotal   int64  `json:"recharge_quota_total"`
	CommissionQuotaTotal int64  `json:"commission_quota_total"`
	LastCommissionAt     int64  `json:"last_commission_at"`
	UsedQuota            int64  `json:"used_quota"`
}

type ReferralOverview struct {
	CommissionRate           float64          `json:"commission_rate"`
	ClaimEnabled             bool             `json:"claim_enabled"`
	PendingQuota             int64            `json:"pending_quota"`
	ClaimedQuota             int64            `json:"claimed_quota"`
	TotalQuota               int64            `json:"total_quota"`
	InviteCount              int64            `json:"invite_count"`
	RewardedInviteCount      int              `json:"rewarded_invite_count"`
	InviteRewardQuota        int              `json:"invite_reward_quota"`
	InviteRewardPendingQuota int              `json:"invite_reward_pending_quota"`
	InviteRewardTotalQuota   int              `json:"invite_reward_total_quota"`
	InviteeConsumeTotal      int64            `json:"invitee_consume_total"`
	InvitedUsers             *common.PageInfo `json:"invited_users"`
}

// ReferralInviteeConsumeUser is one invited user's metrics for a query range.
// Top-up, commission, and consumption values are all filtered by the same range.
// Consumption uses quota_data (dashboard aggregates), not request logs.
type ReferralInviteeConsumeUser struct {
	Id                   int    `json:"id"`
	Username             string `json:"username"`
	DisplayName          string `json:"display_name"`
	CreatedAt            int64  `json:"created_at"`
	TopUpCount           int64  `json:"top_up_count"`
	RechargeQuotaTotal   int64  `json:"recharge_quota_total"`
	CommissionQuotaTotal int64  `json:"commission_quota_total"`
	LastCommissionAt     int64  `json:"last_commission_at"`
	RangeConsumeQuota    int64  `json:"range_consume_quota"`
	LifetimeConsumeQuota int64  `json:"lifetime_consume_quota"`
}

// ReferralInviteeConsumeReport is a date-filtered invitee activity report.
type ReferralInviteeConsumeReport struct {
	StartTimestamp       int64            `json:"start_timestamp"`
	EndTimestamp         int64            `json:"end_timestamp"`
	TopUpCountTotal      int64            `json:"top_up_count_total"`
	RechargeQuotaTotal   int64            `json:"recharge_quota_total"`
	CommissionQuotaTotal int64            `json:"commission_quota_total"`
	RangeConsumeTotal    int64            `json:"range_consume_total"`
	LifetimeConsumeTotal int64            `json:"lifetime_consume_total"`
	Users                *common.PageInfo `json:"users"`
}

type ReferralInviterSummary struct {
	Id                       int    `json:"id"`
	Username                 string `json:"username"`
	DisplayName              string `json:"display_name"`
	InviteCount              int64  `json:"invite_count"`
	RewardedInviteCount      int    `json:"rewarded_invite_count"`
	InviteRewardQuota        int    `json:"invite_reward_quota"`
	InviteRewardPendingQuota int    `json:"invite_reward_pending_quota"`
	InviteRewardTotalQuota   int    `json:"invite_reward_total_quota"`
	InviteeConsumeTotal      int64  `json:"invitee_consume_total"`
	PendingQuota             int64  `json:"pending_quota"`
	ClaimedQuota             int64  `json:"claimed_quota"`
	TotalQuota               int64  `json:"total_quota"`
}

type referralTopUpAggregate struct {
	UserId           int
	PaymentProvider  string
	PaymentMethod    string
	TopUpCount       int64
	AmountTotal      int64
	NetCreditedQuota int64
	MoneyTotal       float64
}

// referralNonBalancePaymentCondition excludes wallet-balance payments so that
// balance-paid subscriptions are never double-counted after a prior recharge.
func referralNonBalancePaymentCondition(tableAlias string) (string, []any) {
	prefix := ""
	if tableAlias != "" {
		prefix = tableAlias + "."
	}
	return fmt.Sprintf("(%spayment_method IS NULL OR %spayment_method <> ?) AND (%spayment_provider IS NULL OR %spayment_provider <> ?)",
			prefix, prefix, prefix, prefix),
		[]any{PaymentMethodBalance, PaymentProviderBalance}
}

// isReferralCNYMoneyPayment reports whether money is stored in CNY.
// Epay subscription/top-up money is CNY (USD price * operation_setting.Price).
// Stripe/Creem/Waffo money is USD. Historical subscription companion rows may have
// empty payment_provider and only wxpay/alipay method.
func isReferralCNYMoneyPayment(paymentProvider string, paymentMethod string) bool {
	provider := strings.TrimSpace(paymentProvider)
	method := strings.TrimSpace(paymentMethod)
	if provider == PaymentProviderEpay {
		return true
	}
	// Historical subscription companion top-ups often omit provider and only store epay method.
	if provider == "" {
		switch method {
		case "wxpay", "alipay", "qqpay":
			return true
		}
		if method != "" && operation_setting.ContainsPayMethod(method) {
			return true
		}
	}
	switch provider {
	case "wxpay", "alipay", "qqpay":
		return true
	}
	return false
}

// referralSubscriptionMoneyUSD converts subscription paid money to USD.
// Epay stores CNY; overseas gateways store USD plan price.
func referralSubscriptionMoneyUSD(money float64, paymentProvider string, paymentMethod string) (decimal.Decimal, error) {
	if money < 0 {
		return decimal.Zero, errors.New("invalid referral subscription money")
	}
	usd := decimal.NewFromFloat(money)
	if isReferralCNYMoneyPayment(paymentProvider, paymentMethod) {
		price := operation_setting.Price
		if price <= 0 {
			return decimal.Zero, errors.New("invalid USD to CNY price")
		}
		usd = usd.Div(decimal.NewFromFloat(price))
	}
	return usd, nil
}

// referralCreditedQuotaFromAggregate converts successful payments to system quota.
// External subscription companion top-ups store paid money with amount=0.
// Subscription money is normalized to USD before multiplying QuotaPerUnit.
func referralCreditedQuotaFromAggregate(isSubscription bool, amountTotal int64, moneyTotal float64, paymentProvider string, paymentMethod string) (decimal.Decimal, error) {
	quotaPerUnit := decimal.NewFromFloat(common.QuotaPerUnit)
	if isSubscription {
		usd, err := referralSubscriptionMoneyUSD(moneyTotal, paymentProvider, paymentMethod)
		if err != nil {
			return decimal.Zero, err
		}
		creditedQuota := usd.Mul(quotaPerUnit)
		if creditedQuota.IsNegative() {
			return decimal.Zero, errors.New("invalid referral top-up quota")
		}
		return creditedQuota, nil
	}
	provider := paymentProvider
	if provider == "" {
		provider = paymentMethod
	}
	creditedQuota := decimal.NewFromInt(amountTotal).Mul(quotaPerUnit)
	switch provider {
	case PaymentProviderStripe:
		creditedQuota = decimal.NewFromFloat(moneyTotal).Mul(quotaPerUnit)
	}
	if creditedQuota.IsNegative() {
		return decimal.Zero, errors.New("invalid referral top-up quota")
	}
	return creditedQuota, nil
}

func queryReferralTopUpAggregates(base *gorm.DB, tableAlias string, includeUserId bool, isSubscription bool, startTimestamp int64, endTimestamp int64) ([]referralTopUpAggregate, error) {
	prefix := ""
	if tableAlias != "" {
		prefix = tableAlias + "."
	}
	// Never convert a snapshotted payment twice. Only older rows need
	// provider-specific conversion at the current exchange rate.
	selectCols := fmt.Sprintf(`%[1]spayment_provider, %[1]spayment_method, COUNT(*) AS top_up_count,
		COALESCE(SUM(CASE WHEN %[1]scredited_quota > 0 THEN 0 ELSE %[1]samount END), 0) AS amount_total,
		COALESCE(SUM(CASE WHEN %[1]scredited_quota > 0 THEN 0 ELSE %[1]smoney END), 0) AS money_total,
		COALESCE(SUM(%[1]scredited_quota - CASE WHEN %[1]srefund_status = 'success' THEN %[1]srefund_quota ELSE 0 END), 0) AS net_credited_quota`, prefix)
	if includeUserId {
		selectCols = prefix + "user_id, " + selectCols
	}
	nonBalanceCondition, nonBalanceArgs := referralNonBalancePaymentCondition(tableAlias)
	query := base.Select(selectCols).Where(nonBalanceCondition, nonBalanceArgs...).
		Where(prefix+"refund_status <> ? OR "+prefix+"refund_quota < "+prefix+"credited_quota", RefundSuccess)
	if isSubscription {
		query = query.Where(prefix + "amount = 0 AND " + prefix + "money > 0")
	} else {
		query = query.Where(prefix + "amount > 0")
	}
	if endTimestamp > 0 {
		condition, args := referralTopUpInRangeCondition(startTimestamp, endTimestamp)
		if tableAlias != "" {
			condition = strings.ReplaceAll(condition, "complete_time", tableAlias+".complete_time")
			condition = strings.ReplaceAll(condition, "create_time", tableAlias+".create_time")
		}
		query = query.Where(condition, args...)
	}
	if includeUserId {
		query = query.Group(prefix + "user_id, " + prefix + "payment_provider, " + prefix + "payment_method")
	} else {
		query = query.Group(prefix + "payment_provider, " + prefix + "payment_method")
	}
	var aggregates []referralTopUpAggregate
	if err := query.Scan(&aggregates).Error; err != nil {
		return nil, err
	}
	return aggregates, nil
}

func roundReferralQuotaTotal(total decimal.Decimal) (int64, error) {
	rounded := total.Round(0).BigInt()
	if !rounded.IsInt64() || rounded.Sign() < 0 {
		return 0, errors.New("referral top-up quota exceeds limit")
	}
	return rounded.Int64(), nil
}

func accumulateReferralTopUpAggregates(aggregates []referralTopUpAggregate, isSubscription bool, add func(userId int, count int64, credited decimal.Decimal) error) error {
	for _, aggregate := range aggregates {
		credited, err := referralCreditedQuotaFromAggregate(isSubscription, aggregate.AmountTotal, aggregate.MoneyTotal, aggregate.PaymentProvider, aggregate.PaymentMethod)
		if err != nil {
			return err
		}
		credited = credited.Add(decimal.NewFromInt(aggregate.NetCreditedQuota))
		if err := add(aggregate.UserId, aggregate.TopUpCount, credited); err != nil {
			return err
		}
	}
	return nil
}

func createReferralCommissionTx(tx *gorm.DB, topUp *TopUp, rechargeQuota int) error {
	if tx == nil || topUp == nil || topUp.Id == 0 || topUp.UserId == 0 || rechargeQuota <= 0 {
		return nil
	}
	rate := operation_setting.GetPaymentSetting().ReferralCommissionRate
	if rate <= 0 {
		return nil
	}
	if rate > 100 || math.IsNaN(rate) || math.IsInf(rate, 0) {
		return fmt.Errorf("invalid referral commission rate")
	}

	var invitee User
	if err := tx.Select("id", "inviter_id").Where("id = ?", topUp.UserId).First(&invitee).Error; err != nil {
		return err
	}
	if invitee.InviterId <= 0 || invitee.InviterId == invitee.Id {
		return nil
	}

	commissionDecimal := decimal.NewFromInt(int64(rechargeQuota)).
		Mul(decimal.NewFromFloat(rate)).
		Div(decimal.NewFromInt(100))
	commissionQuota, clamp := common.QuotaFromDecimalChecked(commissionDecimal)
	if clamp != nil {
		return clamp
	}
	if commissionQuota <= 0 {
		return nil
	}

	commission := &ReferralCommission{
		InviterId:       invitee.InviterId,
		InviteeId:       invitee.Id,
		TopUpId:         topUp.Id,
		RechargeQuota:   rechargeQuota,
		CommissionQuota: commissionQuota,
		Rate:            rate,
		Status:          ReferralCommissionStatusPending,
		CreatedAt:       common.GetTimestamp(),
	}
	return tx.Create(commission).Error
}

func GetReferralOverview(inviterId int, pageInfo *common.PageInfo) (*ReferralOverview, error) {
	if inviterId <= 0 || pageInfo == nil {
		return nil, errors.New("invalid referral query")
	}
	if pageInfo.Page < 1 {
		pageInfo.Page = 1
	}
	if pageInfo.PageSize < 1 {
		pageInfo.PageSize = common.ItemsPerPage
	} else if pageInfo.PageSize > 100 {
		pageInfo.PageSize = 100
	}

	var inviteCount int64
	if err := DB.Model(&User{}).Where("inviter_id = ?", inviterId).Count(&inviteCount).Error; err != nil {
		return nil, err
	}
	var inviter User
	if err := DB.Select("aff_count", "aff_quota", "aff_history").Where("id = ?", inviterId).First(&inviter).Error; err != nil {
		return nil, err
	}

	users := make([]ReferralInvitedUser, 0)
	if err := DB.Model(&User{}).
		Select("id", "username", "display_name", "created_at", "used_quota + referral_adjustment AS used_quota").
		Where("inviter_id = ?", inviterId).
		Order("id DESC").
		Limit(pageInfo.GetPageSize()).
		Offset(pageInfo.GetStartIdx()).
		Scan(&users).Error; err != nil {
		return nil, err
	}

	if len(users) > 0 {
		userIds := make([]int, 0, len(users))
		userIndex := make(map[int]int, len(users))
		for index := range users {
			userIds = append(userIds, users[index].Id)
			userIndex[users[index].Id] = index
		}

		rechargeQuotaTotals := make(map[int]decimal.Decimal, len(users))
		maxInt64 := int64(^uint64(0) >> 1)
		for _, isSubscription := range []bool{false, true} {
			topUpAggregates, err := queryReferralTopUpAggregates(
				DB.Model(&TopUp{}).Where("user_id IN ? AND status = ?", userIds, common.TopUpStatusSuccess),
				"",
				true,
				isSubscription,
				0,
				0,
			)
			if err != nil {
				return nil, err
			}
			if err := accumulateReferralTopUpAggregates(topUpAggregates, isSubscription, func(userId int, count int64, credited decimal.Decimal) error {
				index, ok := userIndex[userId]
				if !ok {
					return nil
				}
				if count < 0 || users[index].TopUpCount > maxInt64-count {
					return errors.New("referral top-up count exceeds limit")
				}
				users[index].TopUpCount += count
				rechargeQuotaTotals[userId] = rechargeQuotaTotals[userId].Add(credited)
				return nil
			}); err != nil {
				return nil, err
			}
		}
		for userId, total := range rechargeQuotaTotals {
			rounded, err := roundReferralQuotaTotal(total)
			if err != nil {
				return nil, err
			}
			users[userIndex[userId]].RechargeQuotaTotal = rounded
		}

		type referralCommissionAggregate struct {
			InviteeId            int
			CommissionQuotaTotal int64
			LastCommissionAt     int64
		}
		var aggregates []referralCommissionAggregate
		if err := DB.Model(&ReferralCommission{}).
			Select("invitee_id, COALESCE(SUM(commission_quota), 0) AS commission_quota_total, COALESCE(MAX(created_at), 0) AS last_commission_at").
			Where("inviter_id = ? AND invitee_id IN ?", inviterId, userIds).
			Group("invitee_id").
			Scan(&aggregates).Error; err != nil {
			return nil, err
		}
		for _, aggregate := range aggregates {
			index, ok := userIndex[aggregate.InviteeId]
			if !ok {
				continue
			}
			users[index].CommissionQuotaTotal = aggregate.CommissionQuotaTotal
			users[index].LastCommissionAt = aggregate.LastCommissionAt
		}
	}

	var totals referralCommissionTotals
	if err := DB.Model(&ReferralCommission{}).
		Select(referralCommissionTotalsSQL).
		Where("inviter_id = ?", inviterId).
		Scan(&totals).Error; err != nil {
		return nil, err
	}

	var inviteeConsumeTotal int64
	if err := DB.Model(&User{}).
		Select("COALESCE(SUM(used_quota + referral_adjustment), 0)").
		Where("inviter_id = ?", inviterId).
		Scan(&inviteeConsumeTotal).Error; err != nil {
		return nil, err
	}

	pageInfo.SetTotal(int(inviteCount))
	pageInfo.SetItems(users)
	return &ReferralOverview{
		CommissionRate:           operation_setting.GetPaymentSetting().ReferralCommissionRate,
		ClaimEnabled:             true,
		PendingQuota:             totals.PendingQuota,
		ClaimedQuota:             totals.ClaimedQuota,
		TotalQuota:               totals.TotalQuota,
		InviteCount:              inviteCount,
		RewardedInviteCount:      inviter.AffCount,
		InviteRewardQuota:        common.QuotaForInviter,
		InviteRewardPendingQuota: inviter.AffQuota,
		InviteRewardTotalQuota:   inviter.AffHistoryQuota,
		InviteeConsumeTotal:      inviteeConsumeTotal,
		InvitedUsers:             pageInfo,
	}, nil
}

const maxReferralInviteeConsumeRangeSeconds = 366 * 24 * 60 * 60

// GetInviteeConsumeReport returns per-invitee activity for a time range.
// Top-ups, commissions, and consumption are all filtered by the same range.
// Consumption is aggregated from quota_data, not request logs.
func GetInviteeConsumeReport(inviterId int, startTimestamp int64, endTimestamp int64, pageInfo *common.PageInfo) (*ReferralInviteeConsumeReport, error) {
	if inviterId <= 0 || pageInfo == nil {
		return nil, errors.New("invalid referral consume query")
	}
	if pageInfo.Page < 1 {
		pageInfo.Page = 1
	}
	if pageInfo.PageSize < 1 {
		pageInfo.PageSize = common.ItemsPerPage
	} else if pageInfo.PageSize > 100 {
		pageInfo.PageSize = 100
	}

	startTimestamp, endTimestamp, err := normalizeReferralConsumeRange(startTimestamp, endTimestamp)
	if err != nil {
		return nil, err
	}

	var inviteCount int64
	if err := DB.Model(&User{}).Where("inviter_id = ?", inviterId).Count(&inviteCount).Error; err != nil {
		return nil, err
	}

	var lifetimeTotal int64
	if err := DB.Model(&User{}).
		Select("COALESCE(SUM(used_quota + referral_adjustment), 0)").
		Where("inviter_id = ?", inviterId).
		Scan(&lifetimeTotal).Error; err != nil {
		return nil, err
	}

	var rangeConsumeTotal int64
	if err := DB.Table("quota_data").
		Select("COALESCE(SUM(quota_data.quota + quota_data.referral_adjustment), 0)").
		Joins("JOIN users ON users.id = quota_data.user_id").
		Where("users.inviter_id = ? AND quota_data.created_at >= ? AND quota_data.created_at < ?", inviterId, startTimestamp, endTimestamp).
		Scan(&rangeConsumeTotal).Error; err != nil {
		return nil, err
	}

	var commissionTotal int64
	if err := DB.Model(&ReferralCommission{}).
		Select("COALESCE(SUM(commission_quota), 0)").
		Where("inviter_id = ? AND created_at >= ? AND created_at < ?", inviterId, startTimestamp, endTimestamp).
		Scan(&commissionTotal).Error; err != nil {
		return nil, err
	}

	topUpCountTotal, rechargeQuotaTotal, err := sumInviteeTopUpsInRange(inviterId, nil, startTimestamp, endTimestamp)
	if err != nil {
		return nil, err
	}

	users := make([]ReferralInviteeConsumeUser, 0)
	if err := DB.Model(&User{}).
		Select("id", "username", "display_name", "created_at", "used_quota + referral_adjustment AS lifetime_consume_quota").
		Where("inviter_id = ?", inviterId).
		Order("id DESC").
		Limit(pageInfo.GetPageSize()).
		Offset(pageInfo.GetStartIdx()).
		Scan(&users).Error; err != nil {
		return nil, err
	}

	if len(users) > 0 {
		userIds := make([]int, 0, len(users))
		userIndex := make(map[int]int, len(users))
		for index := range users {
			userIds = append(userIds, users[index].Id)
			userIndex[users[index].Id] = index
		}

		if err := attachInviteeTopUpsInRange(users, userIndex, userIds, startTimestamp, endTimestamp); err != nil {
			return nil, err
		}

		type commissionAggregate struct {
			InviteeId            int
			CommissionQuotaTotal int64
			LastCommissionAt     int64
		}
		var commissions []commissionAggregate
		if err := DB.Model(&ReferralCommission{}).
			Select("invitee_id, COALESCE(SUM(commission_quota), 0) AS commission_quota_total, COALESCE(MAX(created_at), 0) AS last_commission_at").
			Where("inviter_id = ? AND invitee_id IN ? AND created_at >= ? AND created_at < ?", inviterId, userIds, startTimestamp, endTimestamp).
			Group("invitee_id").
			Scan(&commissions).Error; err != nil {
			return nil, err
		}
		for _, aggregate := range commissions {
			if index, ok := userIndex[aggregate.InviteeId]; ok {
				users[index].CommissionQuotaTotal = aggregate.CommissionQuotaTotal
				users[index].LastCommissionAt = aggregate.LastCommissionAt
			}
		}

		type rangeConsumeRow struct {
			UserId       int
			ConsumeQuota int64
		}
		var consumeRows []rangeConsumeRow
		if err := DB.Table("quota_data").
			Select("user_id, COALESCE(SUM(quota + referral_adjustment), 0) AS consume_quota").
			Where("user_id IN ? AND created_at >= ? AND created_at < ?", userIds, startTimestamp, endTimestamp).
			Group("user_id").
			Scan(&consumeRows).Error; err != nil {
			return nil, err
		}
		for _, row := range consumeRows {
			if index, ok := userIndex[row.UserId]; ok {
				users[index].RangeConsumeQuota = row.ConsumeQuota
			}
		}
	}

	pageInfo.SetTotal(int(inviteCount))
	pageInfo.SetItems(users)
	return &ReferralInviteeConsumeReport{
		StartTimestamp:       startTimestamp,
		EndTimestamp:         endTimestamp,
		TopUpCountTotal:      topUpCountTotal,
		RechargeQuotaTotal:   rechargeQuotaTotal,
		CommissionQuotaTotal: commissionTotal,
		RangeConsumeTotal:    rangeConsumeTotal,
		LifetimeConsumeTotal: lifetimeTotal,
		Users:                pageInfo,
	}, nil
}

func referralTopUpInRangeCondition(startTimestamp int64, endTimestamp int64) (string, []any) {
	// Prefer complete_time for successful top-ups; fall back to create_time when complete_time is unset.
	return "((complete_time > 0 AND complete_time >= ? AND complete_time < ?) OR ((complete_time = 0 OR complete_time IS NULL) AND create_time >= ? AND create_time < ?))",
		[]any{startTimestamp, endTimestamp, startTimestamp, endTimestamp}
}

func sumInviteeTopUpsInRange(inviterId int, userIds []int, startTimestamp int64, endTimestamp int64) (int64, int64, error) {
	totalCount := int64(0)
	totalQuota := decimal.Zero
	maxInt64 := int64(^uint64(0) >> 1)

	for _, isSubscription := range []bool{false, true} {
		query := DB.Model(&TopUp{}).
			Joins("JOIN users ON users.id = top_ups.user_id").
			Where("users.inviter_id = ? AND top_ups.status = ?", inviterId, common.TopUpStatusSuccess)
		if len(userIds) > 0 {
			query = query.Where("top_ups.user_id IN ?", userIds)
		}
		aggregates, err := queryReferralTopUpAggregates(query, "top_ups", false, isSubscription, startTimestamp, endTimestamp)
		if err != nil {
			return 0, 0, err
		}
		if err := accumulateReferralTopUpAggregates(aggregates, isSubscription, func(_ int, count int64, credited decimal.Decimal) error {
			if count < 0 || totalCount > maxInt64-count {
				return errors.New("referral top-up count exceeds limit")
			}
			totalCount += count
			totalQuota = totalQuota.Add(credited)
			return nil
		}); err != nil {
			return 0, 0, err
		}
	}

	rounded, err := roundReferralQuotaTotal(totalQuota)
	if err != nil {
		return 0, 0, err
	}
	return totalCount, rounded, nil
}

func attachInviteeTopUpsInRange(users []ReferralInviteeConsumeUser, userIndex map[int]int, userIds []int, startTimestamp int64, endTimestamp int64) error {
	rechargeQuotaTotals := make(map[int]decimal.Decimal, len(users))
	maxInt64 := int64(^uint64(0) >> 1)
	for _, isSubscription := range []bool{false, true} {
		aggregates, err := queryReferralTopUpAggregates(
			DB.Model(&TopUp{}).Where("user_id IN ? AND status = ?", userIds, common.TopUpStatusSuccess),
			"",
			true,
			isSubscription,
			startTimestamp,
			endTimestamp,
		)
		if err != nil {
			return err
		}
		if err := accumulateReferralTopUpAggregates(aggregates, isSubscription, func(userId int, count int64, credited decimal.Decimal) error {
			index, ok := userIndex[userId]
			if !ok {
				return nil
			}
			if count < 0 || users[index].TopUpCount > maxInt64-count {
				return errors.New("referral top-up count exceeds limit")
			}
			users[index].TopUpCount += count
			rechargeQuotaTotals[userId] = rechargeQuotaTotals[userId].Add(credited)
			return nil
		}); err != nil {
			return err
		}
	}
	for userId, total := range rechargeQuotaTotals {
		rounded, err := roundReferralQuotaTotal(total)
		if err != nil {
			return err
		}
		users[userIndex[userId]].RechargeQuotaTotal = rounded
	}
	return nil
}

// AdminAssignReferralInvitee links an existing user as an invitee of inviterId.
// Manual binding only sets inviter_id; it does not grant registration invite rewards.
func AdminAssignReferralInvitee(inviterId int, inviteeId int) error {
	if inviterId <= 0 || inviteeId <= 0 {
		return errors.New("invalid inviter or invitee")
	}
	if inviterId == inviteeId {
		return errors.New("cannot invite yourself")
	}

	return DB.Transaction(func(tx *gorm.DB) error {
		var inviter User
		if err := tx.Select("id", "status").Where("id = ?", inviterId).First(&inviter).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return errors.New("inviter not found")
			}
			return err
		}

		var invitee User
		if err := lockForUpdate(tx).Select("id", "inviter_id", "username").Where("id = ?", inviteeId).First(&invitee).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return errors.New("invitee not found")
			}
			return err
		}
		if invitee.InviterId > 0 {
			if invitee.InviterId == inviterId {
				return errors.New("user is already invited by this inviter")
			}
			return fmt.Errorf("user already has inviter_id=%d", invitee.InviterId)
		}

		// Prevent simple two-node cycles: inviter must not already be invitee of inviteeId.
		var reverseCount int64
		if err := tx.Model(&User{}).Where("id = ? AND inviter_id = ?", inviterId, inviteeId).Count(&reverseCount).Error; err != nil {
			return err
		}
		if reverseCount > 0 {
			return errors.New("cannot create circular invite relationship")
		}

		if err := tx.Model(&User{}).Where("id = ? AND (inviter_id = 0 OR inviter_id IS NULL)", inviteeId).
			Update("inviter_id", inviterId).Error; err != nil {
			return err
		}
		// Confirm write took effect under concurrent updates.
		var updated User
		if err := tx.Select("id", "inviter_id").Where("id = ?", inviteeId).First(&updated).Error; err != nil {
			return err
		}
		if updated.InviterId != inviterId {
			return errors.New("failed to assign invitee")
		}
		return nil
	})
}

func ResolveUserIdByIdentifier(identifier string) (int, error) {
	identifier = strings.TrimSpace(identifier)
	if identifier == "" {
		return 0, errors.New("user identifier is required")
	}
	if userId, err := strconv.Atoi(identifier); err == nil && userId > 0 {
		var count int64
		if err := DB.Model(&User{}).Where("id = ?", userId).Count(&count).Error; err != nil {
			return 0, err
		}
		if count == 0 {
			return 0, errors.New("user not found")
		}
		return userId, nil
	}
	var user User
	if err := DB.Select("id").Where("username = ?", identifier).First(&user).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return 0, errors.New("user not found")
		}
		return 0, err
	}
	return user.Id, nil
}

func GetReferralInviterSummaries(pageInfo *common.PageInfo, keyword string) ([]ReferralInviterSummary, int64, error) {
	if pageInfo == nil {
		return nil, 0, errors.New("invalid referral query")
	}
	if pageInfo.Page < 1 {
		pageInfo.Page = 1
	}
	if pageInfo.PageSize < 1 {
		pageInfo.PageSize = common.ItemsPerPage
	} else if pageInfo.PageSize > 100 {
		pageInfo.PageSize = 100
	}

	keyword = strings.TrimSpace(keyword)
	query := DB.Model(&User{})
	if keyword != "" {
		// Keyword search includes users with no prior invite activity so admins can
		// open a first-time inviter and manually bind invitees.
		pattern := "%" + keyword + "%"
		if userId, err := strconv.Atoi(keyword); err == nil && userId > 0 {
			query = query.Where("(username LIKE ? OR display_name LIKE ? OR id = ?)", pattern, pattern, userId)
		} else {
			query = query.Where("(username LIKE ? OR display_name LIKE ?)", pattern, pattern)
		}
	} else {
		// Default list only shows users who already participate in referrals.
		inviterIds := DB.Model(&User{}).Select("inviter_id").Where("inviter_id > 0")
		commissionInviterIds := DB.Model(&ReferralCommission{}).Select("inviter_id").Where("inviter_id > 0")
		query = query.Where(
			"(aff_count > ? OR aff_quota > ? OR aff_history > ? OR id IN (?) OR id IN (?))",
			0,
			0,
			0,
			inviterIds,
			commissionInviterIds,
		)
	}

	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}

	summaries := make([]ReferralInviterSummary, 0)
	if err := query.
		Select("id, username, display_name, aff_count AS rewarded_invite_count, aff_quota AS invite_reward_pending_quota, aff_history AS invite_reward_total_quota").
		Order("id DESC").
		Limit(pageInfo.GetPageSize()).
		Offset(pageInfo.GetStartIdx()).
		Scan(&summaries).Error; err != nil {
		return nil, 0, err
	}
	if len(summaries) == 0 {
		return summaries, total, nil
	}

	inviterIdList := make([]int, 0, len(summaries))
	summaryIndex := make(map[int]int, len(summaries))
	for index := range summaries {
		inviterIdList = append(inviterIdList, summaries[index].Id)
		summaryIndex[summaries[index].Id] = index
		summaries[index].InviteRewardQuota = common.QuotaForInviter
	}

	type inviteAggregate struct {
		InviterId   int
		InviteCount int64
	}
	var inviteAggregates []inviteAggregate
	if err := DB.Model(&User{}).
		Select("inviter_id, COUNT(*) AS invite_count").
		Where("inviter_id IN ?", inviterIdList).
		Group("inviter_id").
		Scan(&inviteAggregates).Error; err != nil {
		return nil, 0, err
	}
	for _, aggregate := range inviteAggregates {
		if index, ok := summaryIndex[aggregate.InviterId]; ok {
			summaries[index].InviteCount = aggregate.InviteCount
		}
	}

	var commissionAggregates []referralCommissionTotals
	if err := DB.Model(&ReferralCommission{}).
		Select("inviter_id, "+referralCommissionTotalsSQL).
		Where("inviter_id IN ?", inviterIdList).
		Group("inviter_id").
		Scan(&commissionAggregates).Error; err != nil {
		return nil, 0, err
	}
	for _, aggregate := range commissionAggregates {
		if index, ok := summaryIndex[aggregate.InviterId]; ok {
			summaries[index].PendingQuota = aggregate.PendingQuota
			summaries[index].ClaimedQuota = aggregate.ClaimedQuota
			summaries[index].TotalQuota = aggregate.TotalQuota
		}
	}

	type inviteeConsumeAggregate struct {
		InviterId    int
		ConsumeTotal int64
	}
	var inviteeConsumeAggregates []inviteeConsumeAggregate
	if err := DB.Model(&User{}).
		Select("inviter_id, COALESCE(SUM(used_quota + referral_adjustment), 0) AS consume_total").
		Where("inviter_id IN ?", inviterIdList).
		Group("inviter_id").
		Scan(&inviteeConsumeAggregates).Error; err != nil {
		return nil, 0, err
	}
	for _, aggregate := range inviteeConsumeAggregates {
		if index, ok := summaryIndex[aggregate.InviterId]; ok {
			summaries[index].InviteeConsumeTotal = aggregate.ConsumeTotal
		}
	}

	return summaries, total, nil
}

func ClaimReferralCommissions(inviterId int) (int, error) {
	if inviterId <= 0 {
		return 0, errors.New("invalid inviter")
	}

	claimedQuota := 0
	err := DB.Transaction(func(tx *gorm.DB) error {
		var inviter User
		if err := lockForUpdate(tx).Select("id", "quota", "wallet_credits").Where("id = ?", inviterId).First(&inviter).Error; err != nil {
			return err
		}

		var commissions []ReferralCommission
		statuses := []string{ReferralCommissionStatusPending, commissionClawback}
		if err := lockForUpdate(tx).
			Where("inviter_id = ? AND status IN ?", inviterId, statuses).
			Order("id ASC").
			Find(&commissions).Error; err != nil {
			return err
		}
		if len(commissions) == 0 {
			return nil
		}

		var earned, reversed int64
		commissionIds := make([]int, 0, len(commissions))
		for _, commission := range commissions {
			amount, sum := commission.CommissionQuota, &earned
			if commission.Status == commissionClawback {
				amount, sum = commission.ClawbackQuota, &reversed
			}
			if amount <= 0 || amount > common.MaxQuota || *sum > math.MaxInt64-int64(amount) {
				return errors.New("referral commission exceeds quota limit")
			}
			*sum += int64(amount)
			commissionIds = append(commissionIds, commission.Id)
		}
		// A shortfall stays on the commission ledger. It never debits the
		// wallet or spends the independent registration reward.
		total := earned - reversed
		if total <= 0 {
			return nil
		}
		if total > common.MaxQuota || int64(inviter.Quota) > common.MaxQuota-total || inviter.WalletCredits > math.MaxInt64-total {
			return errors.New("claim would exceed account balance limit")
		}

		claimedQuota = int(total)
		if err := tx.Model(&User{}).Where("id = ?", inviterId).
			Updates(walletCreditUpdates(claimedQuota)).Error; err != nil {
			return err
		}
		result := tx.Model(&ReferralCommission{}).
			Where("id IN ? AND inviter_id = ? AND status IN ?", commissionIds, inviterId, statuses).
			Updates(map[string]interface{}{
				"status":     ReferralCommissionStatusClaimed,
				"claimed_at": gorm.Expr("CASE WHEN clawback_quota > 0 THEN claimed_at ELSE ? END", common.GetTimestamp()),
			})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != int64(len(commissionIds)) {
			return errors.New("referral commission state changed, please retry")
		}
		return nil
	})
	if err != nil {
		return 0, err
	}
	if claimedQuota > 0 {
		_ = invalidateUserCache(inviterId)
		RecordLog(inviterId, LogTypeSystem, fmt.Sprintf("领取邀请充值返佣 %s", logger.LogQuota(claimedQuota)))
	}
	return claimedQuota, nil
}
