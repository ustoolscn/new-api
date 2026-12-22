package model

import (
	"crypto/rand"
	"errors"
	"fmt"
	"math"
	"math/big"
	"regexp"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// Both the per-claim quota and the number of recipients are bounded so the
// lifetime total always fits into a signed 64-bit column.
const MaxRedemptionClaims = math.MaxInt32

// Older nodes only check status before crediting a single-use code. Store a
// distinct active value for shared codes so a rolling upgrade or a rollback
// cannot bypass receipts. The API still uses the ordinary enabled status.
const sharedRedemptionActive = 4

var activeRedemptionStatuses = []int{common.RedemptionCodeStatusEnabled, sharedRedemptionActive}

type Redemption struct {
	Id           int            `json:"id"`
	UserId       int            `json:"user_id"`
	Key          string         `json:"key" gorm:"type:char(32);uniqueIndex"`
	KeyLabel     string         `json:"-" gorm:"size:32"` // Original spelling when different from the indexed key.
	Status       int            `json:"status" gorm:"default:1"`
	Name         string         `json:"name" gorm:"index"`
	Shared       bool           `json:"shared"`                     // Legacy rows are single-use.
	Quota        int            `json:"quota" gorm:"default:100"`   // Fixed award or inclusive minimum.
	MaxQuota     int            `json:"max_quota" gorm:"default:0"` // Zero means fixed.
	ClaimLimit   int64          `json:"claim_limit" gorm:"not null;default:0"`
	ClaimCount   int64          `json:"claim_count" gorm:"not null;default:0"`
	ClaimedQuota int64          `json:"claimed_quota" gorm:"not null;default:0"`
	CreatedTime  int64          `json:"created_time" gorm:"bigint"`
	RedeemedTime int64          `json:"redeemed_time" gorm:"bigint"`
	Count        int            `json:"count" gorm:"-:all"` // only for api request
	UsedUserId   int            `json:"used_user_id"`
	DeletedAt    gorm.DeletedAt `gorm:"index"`
	ExpiredTime  int64          `json:"expired_time" gorm:"bigint"` // 过期时间，0 表示不过期
}

// RedemptionClaim records the actual award. Editing or re-enabling a shared
// code must never allow a previous recipient to claim it again.
type RedemptionClaim struct {
	Id           int   `json:"id" gorm:"primaryKey;index:idx_redemption_history,priority:2"`
	RedemptionId int   `json:"redemption_id" gorm:"not null;uniqueIndex:idx_redemption_user;index:idx_redemption_history,priority:1"`
	UserId       int   `json:"user_id" gorm:"not null;uniqueIndex:idx_redemption_user"`
	Quota        int   `json:"quota" gorm:"not null"`
	RedeemedTime int64 `json:"redeemed_time" gorm:"not null"`
}

// Generated keys have always been lowercase. Keep using their unique index,
// including soft-deleted rows, for case-insensitive custom codes on every DB.
var customRedemptionKey = regexp.MustCompile(`^[\p{L}\p{N}_-]{1,32}$`)

func ValidRedemptionKey(key string) bool {
	return customRedemptionKey.MatchString(key)
}

func (redemption *Redemption) storedStatus() int {
	if redemption.Shared && (redemption.Status == 0 || redemption.Status == common.RedemptionCodeStatusEnabled) {
		return sharedRedemptionActive
	}
	return redemption.Status
}

func (redemption *Redemption) BeforeCreate(_ *gorm.DB) error {
	redemption.Status = redemption.storedStatus()
	key := strings.ToLower(redemption.Key)
	if key != redemption.Key {
		redemption.KeyLabel = redemption.Key
		redemption.Key = key
	}
	return nil
}

func (redemption *Redemption) AfterFind(_ *gorm.DB) error {
	if redemption.Shared && redemption.Status == sharedRedemptionActive {
		redemption.Status = common.RedemptionCodeStatusEnabled
	}
	if redemption.KeyLabel != "" {
		redemption.Key = redemption.KeyLabel
	} else {
		// PostgreSQL pads short values in the existing CHAR(32) column.
		redemption.Key = strings.TrimRight(redemption.Key, " ")
	}
	return nil
}

func (redemption *Redemption) AfterCreate(tx *gorm.DB) error {
	return redemption.AfterFind(tx)
}

func RedemptionKeyExists(key string) (bool, error) {
	var count int64
	err := DB.Unscoped().Model(&Redemption{}).
		Where(&Redemption{Key: strings.ToLower(key)}).Count(&count).Error
	return count > 0, err
}

func (redemption *Redemption) ValidQuota() bool {
	if redemption.Quota <= 0 || redemption.Quota > common.MaxQuota {
		return false
	}
	return redemption.MaxQuota == 0 ||
		(redemption.Shared && redemption.MaxQuota > redemption.Quota && redemption.MaxQuota <= common.MaxQuota)
}

func (redemption *Redemption) ClaimHistory(startIdx, num int) ([]RedemptionClaim, error) {
	var claims []RedemptionClaim
	err := DB.Where("redemption_id = ?", redemption.Id).
		Order("id DESC").Offset(startIdx).Limit(num).Find(&claims).Error
	return claims, err
}

func GetAllRedemptions(startIdx int, num int) (redemptions []*Redemption, total int64, err error) {
	// 开始事务
	tx := DB.Begin()
	if tx.Error != nil {
		return nil, 0, tx.Error
	}
	defer func() {
		if r := recover(); r != nil {
			tx.Rollback()
		}
	}()

	// 获取总数
	err = tx.Model(&Redemption{}).Count(&total).Error
	if err != nil {
		tx.Rollback()
		return nil, 0, err
	}

	// 获取分页数据
	err = tx.Order("id desc").Limit(num).Offset(startIdx).Find(&redemptions).Error
	if err != nil {
		tx.Rollback()
		return nil, 0, err
	}

	// 提交事务
	if err = tx.Commit().Error; err != nil {
		return nil, 0, err
	}

	return redemptions, total, nil
}

func SearchRedemptions(keyword string, status string, startIdx int, num int) (redemptions []*Redemption, total int64, err error) {
	tx := DB.Begin()
	if tx.Error != nil {
		return nil, 0, tx.Error
	}
	defer func() {
		if r := recover(); r != nil {
			tx.Rollback()
		}
	}()

	query := tx.Model(&Redemption{})

	if keyword != "" {
		if id, err := strconv.Atoi(keyword); err == nil {
			query = query.Where("id = ? OR name LIKE ?", id, keyword+"%")
		} else {
			query = query.Where("name LIKE ?", keyword+"%")
		}
	}

	if status != "" {
		now := common.GetTimestamp()
		switch status {
		case "expired":
			query = query.Where(
				"status IN ? AND expired_time != 0 AND expired_time < ?",
				activeRedemptionStatuses,
				now,
			)
		case "exhausted", strconv.Itoa(common.RedemptionCodeStatusEnabled):
			query = query.Where(
				"status IN ? AND (expired_time = 0 OR expired_time >= ?)",
				activeRedemptionStatuses,
				now,
			)
			if status == "exhausted" {
				query = query.Where("shared = ? AND claim_count >= claim_limit", true)
			} else {
				query = query.Where("(shared IS NULL OR shared = ? OR claim_count < claim_limit)", false)
			}
		case strconv.Itoa(common.RedemptionCodeStatusDisabled):
			query = query.Where("status = ?", common.RedemptionCodeStatusDisabled)
		case strconv.Itoa(common.RedemptionCodeStatusUsed):
			query = query.Where("status = ?", common.RedemptionCodeStatusUsed)
		}
	}

	// Get total count
	err = query.Count(&total).Error
	if err != nil {
		tx.Rollback()
		return nil, 0, err
	}

	// Get paginated data
	err = query.Order("id desc").Limit(num).Offset(startIdx).Find(&redemptions).Error
	if err != nil {
		tx.Rollback()
		return nil, 0, err
	}

	if err = tx.Commit().Error; err != nil {
		return nil, 0, err
	}

	return redemptions, total, nil
}

func GetRedemptionById(id int) (*Redemption, error) {
	if id == 0 {
		return nil, errors.New("id 为空！")
	}
	redemption := Redemption{Id: id}
	var err error = nil
	err = DB.First(&redemption, "id = ?", id).Error
	return &redemption, err
}

// RestockRedemption adds capacity without overwriting concurrent additions,
// changing availability settings or resetting receipts on the same code.
func RestockRedemption(id int, count int64) (*Redemption, error) {
	if id <= 0 || count <= 0 || count > MaxRedemptionClaims {
		return nil, ErrRedemptionInvalidLimit
	}
	var code Redemption
	err := DB.Transaction(func(tx *gorm.DB) error {
		result := tx.Model(&Redemption{}).
			Where("id = ? AND shared = ? AND claim_limit <= ?", id, true, MaxRedemptionClaims-count).
			Update("claim_limit", gorm.Expr("claim_limit + ?", count))
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrRedemptionInvalidLimit
		}
		return tx.First(&code, id).Error
	})
	if err != nil {
		return nil, err
	}
	return &code, nil
}

// claimShared records a single award under the code lock, in the same
// transaction as wallet credit. The unique index also protects other writers.
func (redemption *Redemption) claimShared(tx *gorm.DB, userId int, now int64) (int, error) {
	var count int64
	if err := tx.Model(&RedemptionClaim{}).
		Where("redemption_id = ? AND user_id = ?", redemption.Id, userId).
		Count(&count).Error; err != nil {
		return 0, err
	}
	if count > 0 {
		return 0, ErrRedemptionAlreadyClaimed
	}
	if redemption.ClaimCount >= redemption.ClaimLimit {
		return 0, ErrRedemptionExhausted
	}

	quota := redemption.Quota
	if redemption.MaxQuota > 0 {
		offset, err := rand.Int(rand.Reader, big.NewInt(int64(redemption.MaxQuota-quota)+1))
		if err != nil {
			return 0, err
		}
		quota += int(offset.Int64())
	}
	claim := RedemptionClaim{RedemptionId: redemption.Id, UserId: userId, Quota: quota, RedeemedTime: now}
	return quota, tx.Create(&claim).Error
}

func Redeem(key string, userId int) (quota int, err error) {
	key = strings.ToLower(strings.TrimSpace(key))
	if key == "" {
		return 0, errors.New("未提供兑换码")
	}
	if userId <= 0 {
		return 0, errors.New("无效的 user id")
	}
	redemption := &Redemption{}
	err = DB.Transaction(func(tx *gorm.DB) error {
		err := lockForUpdate(tx).Where(&Redemption{Key: key}).First(redemption).Error
		if err != nil {
			return errors.New("无效的兑换码")
		}
		if redemption.Status != common.RedemptionCodeStatusEnabled {
			return errors.New("该兑换码已被使用")
		}
		now := common.GetTimestamp()
		if redemption.ExpiredTime != 0 && redemption.ExpiredTime < now {
			return errors.New("该兑换码已过期")
		}
		if !redemption.ValidQuota() {
			return errors.New("无效的兑换额度")
		}

		quota = redemption.Quota
		reservation := tx.Model(&Redemption{}).
			Where("id = ? AND status IN ?", redemption.Id, activeRedemptionStatuses)
		updates := map[string]any{"redeemed_time": now}
		if redemption.Shared {
			quota, err = redemption.claimShared(tx, userId, now)
			if err != nil {
				return err
			}
			// Exhaustion is derived, so adding capacity can immediately reopen
			// the same code without undoing a manual disable or expiration.
			reservation = reservation.Where("claim_count < claim_limit")
			updates["claim_count"] = gorm.Expr("claim_count + 1")
			updates["claimed_quota"] = gorm.Expr("claimed_quota + ?", quota)
		} else {
			// Only the transaction that flips enabled -> used may credit a single-use code.
			updates["status"] = common.RedemptionCodeStatusUsed
			updates["used_user_id"] = userId
		}
		result := reservation.Updates(updates)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected == 0 {
			return errors.New("该兑换码已被使用")
		}
		// A missing user or a balance overflow must roll back the receipt too.
		credit := tx.Model(&User{}).
			Where("id = ? AND quota <= ?", userId, common.MaxQuota-quota).
			Where("wallet_credits <= ?", math.MaxInt64-int64(quota)).
			Updates(walletCreditUpdates(quota))
		if credit.Error != nil {
			return credit.Error
		}
		if credit.RowsAffected != 1 {
			return ErrRedeemFailed
		}
		return nil
	})
	if err != nil {
		if errors.Is(err, ErrRedemptionAlreadyClaimed) || errors.Is(err, ErrRedemptionExhausted) {
			return 0, err
		}
		common.SysError("redemption failed: " + err.Error())
		return 0, ErrRedeemFailed
	}
	_ = invalidateUserCache(userId)
	RecordLog(userId, LogTypeTopup, fmt.Sprintf("通过兑换码充值 %s，兑换码ID %d", logger.LogQuota(quota), redemption.Id))
	return quota, nil
}

func (redemption *Redemption) Insert() error {
	// A preflight availability check is advisory. A concurrent create can
	// still win the unique key before this insert.
	result := DB.Clauses(clause.OnConflict{DoNothing: true}).Create(redemption)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 || redemption.Id == 0 {
		return ErrRedemptionKeyTaken
	}
	return nil
}

func (redemption *Redemption) UpdateStatus() error {
	return DB.Model(redemption).Where("status <> ?", common.RedemptionCodeStatusUsed).
		Update("status", redemption.storedStatus()).Error
}

// An edit must not write back stale status, usage or claim totals.
func (redemption *Redemption) Update() error {
	return DB.Model(redemption).Where("status <> ?", common.RedemptionCodeStatusUsed).
		Select("name", "quota", "max_quota", "expired_time").Updates(redemption).Error
}

func (redemption *Redemption) Delete() error {
	var err error
	err = DB.Delete(redemption).Error
	return err
}

func DeleteRedemptionById(id int) (err error) {
	if id == 0 {
		return errors.New("id 为空！")
	}
	redemption := Redemption{Id: id}
	err = DB.Where(redemption).First(&redemption).Error
	if err != nil {
		return err
	}
	return redemption.Delete()
}

func DeleteInvalidRedemptions() (int64, error) {
	now := common.GetTimestamp()
	result := DB.Where("status IN ? OR (status IN ? AND expired_time != 0 AND expired_time < ?)",
		[]int{common.RedemptionCodeStatusUsed, common.RedemptionCodeStatusDisabled}, activeRedemptionStatuses, now).
		Delete(&Redemption{})
	return result.RowsAffected, result.Error
}
