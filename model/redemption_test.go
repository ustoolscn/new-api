package model

import (
	"path/filepath"
	"sync"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestSearchRedemptionsFiltersAndPaginates(t *testing.T) {
	require.NoError(t, DB.AutoMigrate(&Redemption{}))
	require.NoError(t, DB.Session(&gorm.Session{AllowGlobalUpdate: true}).Unscoped().Delete(&Redemption{}).Error)
	t.Cleanup(func() {
		require.NoError(t, DB.Session(&gorm.Session{AllowGlobalUpdate: true}).Unscoped().Delete(&Redemption{}).Error)
	})

	now := common.GetTimestamp()
	redemptions := []Redemption{
		{Id: 1, Name: "alpha-active", Key: "00000000000000000000000000000001", Status: common.RedemptionCodeStatusEnabled, ExpiredTime: 0},
		{Id: 2, Name: "alpha-future", Key: "00000000000000000000000000000002", Status: common.RedemptionCodeStatusEnabled, ExpiredTime: now + 3600},
		{Id: 3, Name: "alpha-expired", Key: "00000000000000000000000000000003", Status: common.RedemptionCodeStatusEnabled, ExpiredTime: now - 10},
		{Id: 4, Name: "beta-disabled", Key: "00000000000000000000000000000004", Status: common.RedemptionCodeStatusDisabled, ExpiredTime: 0},
		{Id: 5, Name: "beta-used", Key: "00000000000000000000000000000005", Status: common.RedemptionCodeStatusUsed, ExpiredTime: 0},
	}
	require.NoError(t, DB.Create(&redemptions).Error)

	tests := []struct {
		name      string
		keyword   string
		status    string
		startIdx  int
		num       int
		wantTotal int64
		wantIds   []int
	}{
		{
			name:      "no filters returns all rows",
			num:       10,
			wantTotal: 5,
			wantIds:   []int{5, 4, 3, 2, 1},
		},
		{
			name:      "keyword filters by name prefix",
			keyword:   "alpha",
			num:       10,
			wantTotal: 3,
			wantIds:   []int{3, 2, 1},
		},
		{
			name:      "enabled status excludes expired rows",
			status:    "1",
			num:       10,
			wantTotal: 2,
			wantIds:   []int{2, 1},
		},
		{
			name:      "expired status returns enabled expired rows",
			status:    "expired",
			num:       10,
			wantTotal: 1,
			wantIds:   []int{3},
		},
		{
			name:      "disabled status",
			status:    "2",
			num:       10,
			wantTotal: 1,
			wantIds:   []int{4},
		},
		{
			name:      "used status",
			status:    "3",
			num:       10,
			wantTotal: 1,
			wantIds:   []int{5},
		},
		{
			name:      "pagination keeps unpaged total",
			startIdx:  1,
			num:       2,
			wantTotal: 5,
			wantIds:   []int{4, 3},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			rows, total, err := SearchRedemptions(tt.keyword, tt.status, tt.startIdx, tt.num)
			require.NoError(t, err)
			assert.Equal(t, tt.wantTotal, total)
			gotIds := make([]int, 0, len(rows))
			for _, row := range rows {
				gotIds = append(gotIds, row.Id)
			}
			assert.Equal(t, tt.wantIds, gotIds)
		})
	}
}

func setupRedeemFixture(t *testing.T, quota int) (userId int, key string) {
	t.Helper()
	require.NoError(t, DB.AutoMigrate(&Redemption{}, &RedemptionClaim{}))
	require.NoError(t, DB.Session(&gorm.Session{AllowGlobalUpdate: true}).Unscoped().Delete(&Redemption{}).Error)
	t.Cleanup(func() {
		require.NoError(t, DB.Session(&gorm.Session{AllowGlobalUpdate: true}).Delete(&RedemptionClaim{}).Error)
		require.NoError(t, DB.Session(&gorm.Session{AllowGlobalUpdate: true}).Unscoped().Delete(&Redemption{}).Error)
		DB.Exec("DELETE FROM users")
		DB.Exec("DELETE FROM logs")
	})

	user := &User{Username: "redeem-user", Password: "password", Status: common.UserStatusEnabled, Quota: 0}
	require.NoError(t, DB.Create(user).Error)

	key = "10000000000000000000000000000001"
	redemption := &Redemption{
		Name:        "redeem-test",
		Key:         key,
		Status:      common.RedemptionCodeStatusEnabled,
		Quota:       quota,
		CreatedTime: common.GetTimestamp(),
	}
	require.NoError(t, DB.Create(redemption).Error)
	return user.Id, key
}

func TestRedeemCreditsQuotaExactlyOnce(t *testing.T) {
	userId, key := setupRedeemFixture(t, 500)

	quota, err := Redeem(key, userId)
	require.NoError(t, err)
	assert.Equal(t, 500, quota)

	var user User
	require.NoError(t, DB.First(&user, "id = ?", userId).Error)
	assert.Equal(t, 500, user.Quota)

	var redemption Redemption
	require.NoError(t, DB.First(&redemption, "name = ?", "redeem-test").Error)
	assert.Equal(t, common.RedemptionCodeStatusUsed, redemption.Status)
	assert.Equal(t, userId, redemption.UsedUserId)

	// Redeeming the same code again must fail and must not credit quota.
	_, err = Redeem(key, userId)
	require.Error(t, err)
	require.NoError(t, DB.First(&user, "id = ?", userId).Error)
	assert.Equal(t, 500, user.Quota)
}

// Exactly one of several concurrent redeems of the same code may win, and
// quota must be credited exactly once.
func TestRedeemConcurrentSingleSuccess(t *testing.T) {
	userId, key := setupRedeemFixture(t, 300)

	const goroutines = 5
	successes := make([]bool, goroutines)
	var wg sync.WaitGroup
	wg.Add(goroutines)
	for i := 0; i < goroutines; i++ {
		go func(idx int) {
			defer wg.Done()
			if _, err := Redeem(key, userId); err == nil {
				successes[idx] = true
			}
		}(i)
	}
	wg.Wait()

	successCount := 0
	for _, ok := range successes {
		if ok {
			successCount++
		}
	}
	assert.Equal(t, 1, successCount, "exactly one concurrent redeem should succeed")

	var user User
	require.NoError(t, DB.First(&user, "id = ?", userId).Error)
	assert.Equal(t, 300, user.Quota, "quota must be credited exactly once")
}

func useConcurrentRedemptionDB(t *testing.T) *gorm.DB {
	t.Helper()
	// Use a real multi-connection pool, not the suite's single in-memory connection.
	dsn, err := common.SQLiteDSN(filepath.Join(t.TempDir(), "shared.db"))
	require.NoError(t, err)
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	prevDB, prevLogDB := DB, LOG_DB
	DB, LOG_DB = db, db
	t.Cleanup(func() {
		DB, LOG_DB = prevDB, prevLogDB
		require.NoError(t, sqlDB.Close())
	})
	require.NoError(t, db.AutoMigrate(&User{}, &Log{}))
	return db
}

func TestRedemptionCustomKeyConcurrentCreation(t *testing.T) {
	db := useConcurrentRedemptionDB(t)
	require.NoError(t, db.AutoMigrate(&Redemption{}))
	keys := []string{"Welcome", "welcome", "WELCOME", "Welcome"}
	errs := make(chan error, len(keys))
	for _, key := range keys {
		go func() {
			code := Redemption{Key: key, Name: "Promo", Shared: true, ClaimLimit: 5, Quota: 10}
			errs <- code.Insert()
		}()
	}
	var created int
	for range keys {
		if err := <-errs; err != nil {
			assert.ErrorIs(t, err, ErrRedemptionKeyTaken)
		} else {
			created++
		}
	}
	assert.Equal(t, 1, created)
	var total int64
	require.NoError(t, db.Model(&Redemption{}).Count(&total).Error)
	assert.Equal(t, int64(1), total)
}

func TestRedemptionSharedFailClosedForOlderNodes(t *testing.T) {
	db := useConcurrentRedemptionDB(t)
	require.NoError(t, db.AutoMigrate(&Redemption{}))
	code := Redemption{Key: "Rollout", Shared: true, Name: "Promo", ClaimLimit: 1, Quota: 100}
	require.NoError(t, code.Insert())
	require.Equal(t, "Rollout", code.Key)
	require.Equal(t, common.RedemptionCodeStatusEnabled, code.Status)
	for _, status := range []int{common.RedemptionCodeStatusDisabled, common.RedemptionCodeStatusEnabled} {
		// The old binary credits only when this conditional update succeeds.
		old := db.Model(&Redemption{}).Where("id = ? AND status = ?", code.Id, common.RedemptionCodeStatusEnabled).
			Update("status", common.RedemptionCodeStatusUsed)
		require.NoError(t, old.Error)
		require.Zero(t, old.RowsAffected)
		code.Status = status
		require.NoError(t, code.UpdateStatus())
	}
	rows, total, err := SearchRedemptions("", "1", 0, 10)
	require.NoError(t, err)
	require.Equal(t, int64(1), total)
	require.Len(t, rows, 1)
	assert.Equal(t, common.RedemptionCodeStatusEnabled, rows[0].Status)
	assert.Zero(t, db.Model(&Redemption{}).Where("status = ?", common.RedemptionCodeStatusEnabled).
		Update("status", common.RedemptionCodeStatusUsed).RowsAffected)
	code.ExpiredTime = common.GetTimestamp() - 1
	require.NoError(t, code.Update())
	_, total, err = SearchRedemptions("", "expired", 0, 10)
	require.NoError(t, err)
	assert.Equal(t, int64(1), total)
	removed, err := DeleteInvalidRedemptions()
	require.NoError(t, err)
	assert.Equal(t, int64(1), removed)
}

func TestRedeemSharedOncePerUserConcurrently(t *testing.T) {
	db := useConcurrentRedemptionDB(t)
	userId, key := setupRedeemFixture(t, 300)
	second := User{Username: "second", AffCode: "second"}
	require.NoError(t, db.Create(&second).Error)
	third := User{Username: "third", AffCode: "third"}
	require.NoError(t, db.Create(&third).Error)
	require.NoError(t, db.Model(&Redemption{}).Where(&Redemption{Key: key}).
		Updates(map[string]any{"shared": true, "claim_limit": 2}).Error)

	callers := []int{userId, second.Id, third.Id, second.Id, userId, third.Id}
	awards := make([]int, len(callers))
	errs := make([]error, len(callers))
	start := make(chan struct{})
	var wg sync.WaitGroup
	for i, id := range callers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-start
			awards[i], errs[i] = Redeem(key, id)
		}()
	}
	close(start)
	wg.Wait()

	totals := map[int]int{}
	duplicates, exhausted := 0, 0
	for i, id := range callers {
		switch errs[i] {
		case nil:
			assert.Equal(t, 300, awards[i])
			totals[id] += awards[i]
			continue
		case ErrRedemptionAlreadyClaimed:
			duplicates++
		case ErrRedemptionExhausted:
			exhausted++
		default:
			require.NoError(t, errs[i])
		}
		assert.Zero(t, awards[i])
	}
	assert.Equal(t, 2, duplicates)
	assert.Equal(t, 2, exhausted)
	require.Len(t, totals, 2)
	var users []User
	require.NoError(t, db.Find(&users).Error)
	require.Len(t, users, 3)
	var unserved int
	for _, user := range users {
		if _, ok := totals[user.Id]; !ok {
			unserved = user.Id
		}
		assert.Equal(t, totals[user.Id], user.Quota)
		assert.Equal(t, int64(totals[user.Id]), user.WalletCredits)
	}
	var code Redemption
	require.NoError(t, db.First(&code).Error)
	assert.Equal(t, common.RedemptionCodeStatusEnabled, code.Status)
	assert.Zero(t, code.UsedUserId)
	assert.Equal(t, int64(2), code.ClaimCount)
	assert.Equal(t, int64(600), code.ClaimedQuota)
	var logs int64
	require.NoError(t, db.Model(&Log{}).Where("type = ?", LogTypeTopup).Count(&logs).Error)
	assert.Equal(t, int64(2), logs)
	n, err := DeleteInvalidRedemptions()
	require.NoError(t, err)
	assert.Zero(t, n)
	available, _, err := SearchRedemptions("", "1", 0, 10)
	require.NoError(t, err)
	assert.Empty(t, available)
	empty, _, err := SearchRedemptions("", "exhausted", 0, 10)
	require.NoError(t, err)
	require.Len(t, empty, 1)
	assert.Equal(t, code.Id, empty[0].Id)

	restocked, err := RestockRedemption(code.Id, 1)
	require.NoError(t, err)
	assert.Equal(t, key, restocked.Key)
	assert.Equal(t, int64(3), restocked.ClaimLimit)
	assert.Equal(t, int64(2), restocked.ClaimCount)
	available, _, err = SearchRedemptions("", "1", 0, 10)
	require.NoError(t, err)
	assert.Len(t, available, 1)
	for id := range totals {
		_, err := Redeem(key, id)
		assert.ErrorIs(t, err, ErrRedemptionAlreadyClaimed)
	}
	award, err := Redeem(key, unserved)
	require.NoError(t, err)
	assert.Equal(t, 300, award)
	claims, err := restocked.ClaimHistory(0, 10)
	require.NoError(t, err)
	assert.Len(t, claims, 3)
}

func TestRedeemSharedRandomAwardPersistsThroughEdits(t *testing.T) {
	userId, key := setupRedeemFixture(t, 250)
	var code Redemption
	require.NoError(t, DB.Where(&Redemption{Key: key}).First(&code).Error)
	require.NoError(t, DB.Model(&code).Updates(map[string]any{"shared": true, "claim_limit": 2, "max_quota": 750}).Error)

	actual, err := Redeem(key, userId)
	require.NoError(t, err)
	assert.GreaterOrEqual(t, actual, 250)
	assert.LessOrEqual(t, actual, 750)
	var user User
	require.NoError(t, DB.First(&user, userId).Error)
	assert.Equal(t, actual, user.Quota)
	assert.Equal(t, int64(actual), user.WalletCredits)
	var log Log
	require.NoError(t, DB.Where("user_id = ? AND type = ?", userId, LogTypeTopup).First(&log).Error)
	assert.Contains(t, log.Content, logger.LogQuota(actual))

	// Edit from a pre-claim snapshot and toggle availability. Only future awards change.
	code.Status = common.RedemptionCodeStatusDisabled
	require.NoError(t, code.UpdateStatus())
	code.Quota, code.MaxQuota = 50, 0
	require.NoError(t, code.Update())
	second := User{Username: "next", AffCode: "next"}
	require.NoError(t, DB.Create(&second).Error)
	_, err = Redeem(key, second.Id)
	require.ErrorIs(t, err, ErrRedeemFailed)
	code.Status = common.RedemptionCodeStatusEnabled
	require.NoError(t, code.UpdateStatus())
	_, err = Redeem(key, userId)
	require.ErrorIs(t, err, ErrRedemptionAlreadyClaimed)
	next, err := Redeem(key, second.Id)
	require.NoError(t, err)
	assert.Equal(t, 50, next)

	require.NoError(t, DB.First(&code, code.Id).Error)
	assert.Equal(t, int64(2), code.ClaimCount)
	assert.Equal(t, int64(actual+50), code.ClaimedQuota)
	claims, err := code.ClaimHistory(0, 2)
	require.NoError(t, err)
	require.Len(t, claims, 2)
	assert.Equal(t, second.Id, claims[0].UserId)
	assert.Equal(t, 50, claims[0].Quota)
	assert.Equal(t, userId, claims[1].UserId)
	assert.Equal(t, actual, claims[1].Quota)
	assert.Positive(t, claims[1].RedeemedTime)

	other := Redemption{Shared: true, ClaimLimit: 1, Name: "other", Key: "20000000000000000000000000000002", Quota: 25}
	require.NoError(t, other.Insert())
	quota, err := Redeem(other.Key, userId)
	require.NoError(t, err)
	assert.Equal(t, 25, quota)
}

func TestRedeemSharedRejectsInvalidClaimsWithoutConsumingEligibility(t *testing.T) {
	userId, key := setupRedeemFixture(t, 100)
	var code Redemption
	require.NoError(t, DB.Where(&Redemption{Key: key}).First(&code).Error)
	require.NoError(t, DB.Model(&code).Updates(map[string]any{"shared": true, "claim_limit": 1}).Error)
	code.ExpiredTime = common.GetTimestamp() - 1
	require.NoError(t, code.Update())
	_, err := Redeem(key, userId)
	require.ErrorIs(t, err, ErrRedeemFailed)
	code.ExpiredTime = 0
	require.NoError(t, code.Update())
	_, err = Redeem(key, userId+10000)
	require.ErrorIs(t, err, ErrRedeemFailed)
	require.NoError(t, DB.Model(&User{}).Where("id = ?", userId).Update("quota", common.MaxQuota-99).Error)
	_, err = Redeem(key, userId)
	require.ErrorIs(t, err, ErrRedeemFailed)
	require.NoError(t, DB.First(&code, code.Id).Error)
	assert.Zero(t, code.ClaimCount)
	assert.Zero(t, code.ClaimedQuota)
	assert.Zero(t, code.RedeemedTime)
	claims, err := code.ClaimHistory(0, 10)
	require.NoError(t, err)
	assert.Empty(t, claims)

	require.NoError(t, DB.Model(&User{}).Where("id = ?", userId).Update("quota", common.MaxQuota-100).Error)
	quota, err := Redeem(key, userId)
	require.NoError(t, err)
	assert.Equal(t, 100, quota)
	var user User
	require.NoError(t, DB.First(&user, userId).Error)
	assert.Equal(t, common.MaxQuota, user.Quota)
	assert.Equal(t, int64(100), user.WalletCredits)
}

func TestRestockRedemptionAddsOnlyCapacity(t *testing.T) {
	userId, key := setupRedeemFixture(t, 100)
	var code Redemption
	require.NoError(t, DB.Where(&Redemption{Key: key}).First(&code).Error)
	_, err := RestockRedemption(code.Id, 5)
	assert.ErrorIs(t, err, ErrRedemptionInvalidLimit)
	past := common.GetTimestamp() - 1
	require.NoError(t, DB.Model(&code).Updates(map[string]any{
		"shared": true, "claim_limit": 4, "status": common.RedemptionCodeStatusDisabled, "expired_time": past,
	}).Error)

	var wg sync.WaitGroup
	counts := []int64{3, 8}
	errs := make([]error, len(counts))
	for i, count := range counts {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, errs[i] = RestockRedemption(code.Id, count)
		}()
	}
	wg.Wait()
	for _, err := range errs {
		require.NoError(t, err)
	}
	for _, invalid := range []int64{0, -1, MaxRedemptionClaims - 14, MaxRedemptionClaims + 1} {
		_, err := RestockRedemption(code.Id, invalid)
		assert.ErrorIs(t, err, ErrRedemptionInvalidLimit)
	}
	require.NoError(t, DB.First(&code, code.Id).Error)
	assert.Equal(t, int64(15), code.ClaimLimit)
	assert.Equal(t, common.RedemptionCodeStatusDisabled, code.Status)
	assert.Equal(t, past, code.ExpiredTime)
	_, err = Redeem(key, userId)
	assert.ErrorIs(t, err, ErrRedeemFailed)
	require.NoError(t, code.Delete())
	_, err = RestockRedemption(code.Id, 5)
	assert.ErrorIs(t, err, ErrRedemptionInvalidLimit)
}
