package controller

import (
	"errors"
	"net/http"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"

	"github.com/gin-gonic/gin"
)

func GetAllRedemptions(c *gin.Context) {
	pageInfo := common.GetPageQuery(c)
	redemptions, total, err := model.GetAllRedemptions(pageInfo.GetStartIdx(), pageInfo.GetPageSize())
	if err != nil {
		common.ApiError(c, err)
		return
	}
	pageInfo.SetTotal(int(total))
	pageInfo.SetItems(redemptions)
	common.ApiSuccess(c, pageInfo)
	return
}

func SearchRedemptions(c *gin.Context) {
	keyword := c.Query("keyword")
	status := c.Query("status")
	pageInfo := common.GetPageQuery(c)
	redemptions, total, err := model.SearchRedemptions(keyword, status, pageInfo.GetStartIdx(), pageInfo.GetPageSize())
	if err != nil {
		common.ApiError(c, err)
		return
	}
	pageInfo.SetTotal(int(total))
	pageInfo.SetItems(redemptions)
	common.ApiSuccess(c, pageInfo)
	return
}

func GetRedemption(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		common.ApiError(c, err)
		return
	}
	redemption, err := model.GetRedemptionById(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    redemption,
	})
	return
}

func GetRedemptionClaims(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	page := common.GetPageQuery(c)
	if err != nil || id <= 0 || page.Page < 1 || page.PageSize < 1 {
		common.ApiErrorI18n(c, i18n.MsgInvalidParams)
		return
	}
	redemption, err := model.GetRedemptionById(id)
	if err != nil || !redemption.Shared {
		common.ApiErrorI18n(c, i18n.MsgRedemptionInvalid)
		return
	}
	items, err := redemption.ClaimHistory(page.GetStartIdx(), page.GetPageSize())
	if err != nil {
		common.ApiError(c, err)
		return
	}
	page.SetTotal(int(redemption.ClaimCount))
	page.SetItems(items)
	common.ApiSuccess(c, struct {
		*common.PageInfo
		ClaimLimit   int64 `json:"claim_limit"`
		ClaimedQuota int64 `json:"claimed_quota"`
	}{page, redemption.ClaimLimit, redemption.ClaimedQuota})
}

func RestockRedemption(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	var request struct {
		Count int64 `json:"count"`
	}
	if err != nil || id <= 0 || c.ShouldBindJSON(&request) != nil {
		common.ApiErrorI18n(c, i18n.MsgInvalidParams)
		return
	}
	code, err := model.RestockRedemption(id, request.Count)
	if errors.Is(err, model.ErrRedemptionInvalidLimit) {
		common.ApiErrorI18n(c, i18n.MsgRedemptionInvalidLimit)
		return
	}
	if err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAudit(c, "redemption.restock", map[string]any{
		"id": code.Id, "name": code.Name, "added": request.Count, "limit": code.ClaimLimit,
	})
	common.ApiSuccess(c, code)
}

// Check the key in a POST body to keep redeemable codes out of URLs and access logs.
func CheckRedemptionKey(c *gin.Context) {
	var request struct {
		Key string `json:"key"`
	}
	if c.ShouldBindJSON(&request) != nil {
		common.ApiErrorI18n(c, i18n.MsgInvalidParams)
		return
	}
	key := strings.TrimSpace(request.Key)
	if !model.ValidRedemptionKey(key) {
		common.ApiErrorI18n(c, i18n.MsgRedemptionKeyInvalid)
		return
	}
	exists, err := model.RedemptionKeyExists(key)
	if err != nil {
		common.ApiErrorI18n(c, i18n.MsgRedemptionCreateFailed)
		return
	}
	common.ApiSuccess(c, gin.H{"available": !exists})
}

func AddRedemption(c *gin.Context) {
	redemption := model.Redemption{}
	err := c.ShouldBindJSON(&redemption)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if !validateRedemption(c, &redemption) {
		return
	}
	redemption.Key = strings.TrimSpace(redemption.Key)
	if redemption.Key != "" {
		if !model.ValidRedemptionKey(redemption.Key) {
			common.ApiErrorI18n(c, i18n.MsgRedemptionKeyInvalid)
			return
		}
		if redemption.Count < 0 || redemption.Count > 1 {
			common.ApiErrorI18n(c, i18n.MsgRedemptionKeyBatch)
			return
		}
		redemption.Count = 1
	}
	if redemption.Shared {
		if redemption.ClaimLimit <= 0 || redemption.ClaimLimit > model.MaxRedemptionClaims {
			common.ApiErrorI18n(c, i18n.MsgRedemptionInvalidLimit)
			return
		}
		if redemption.Count < 0 || redemption.Count > 1 {
			common.ApiErrorI18n(c, i18n.MsgRedemptionSharedCount)
			return
		}
		redemption.Count = 1
	} else if redemption.ClaimLimit != 0 {
		common.ApiErrorI18n(c, i18n.MsgRedemptionInvalidLimit)
		return
	}
	if redemption.Count <= 0 {
		common.ApiErrorI18n(c, i18n.MsgRedemptionCountPositive)
		return
	}
	if redemption.Count > 100 {
		common.ApiErrorI18n(c, i18n.MsgRedemptionCountMax)
		return
	}
	var keys []string
	for i := 0; i < redemption.Count; i++ {
		key := redemption.Key
		if key == "" {
			key = common.GetUUID()
		}
		cleanRedemption := model.Redemption{
			UserId:      c.GetInt("id"),
			Name:        redemption.Name,
			Key:         key,
			CreatedTime: common.GetTimestamp(),
			Shared:      redemption.Shared,
			ClaimLimit:  redemption.ClaimLimit,
			Quota:       redemption.Quota,
			MaxQuota:    redemption.MaxQuota,
			ExpiredTime: redemption.ExpiredTime,
		}
		err = cleanRedemption.Insert()
		if errors.Is(err, model.ErrRedemptionKeyTaken) && redemption.Key != "" {
			common.ApiErrorI18n(c, i18n.MsgRedemptionKeyTaken)
			return
		}
		if err != nil {
			common.SysError("failed to insert redemption")
			c.JSON(http.StatusOK, gin.H{
				"success": false,
				"message": i18n.T(c, i18n.MsgRedemptionCreateFailed),
				"data":    keys,
			})
			return
		}
		keys = append(keys, key)
	}
	quota := logger.LogQuota(redemption.Quota)
	if redemption.MaxQuota > 0 {
		quota += " – " + logger.LogQuota(redemption.MaxQuota)
	}
	action := "redemption.create"
	if redemption.Shared {
		action = "redemption.create_shared"
	}
	recordManageAudit(c, action, map[string]interface{}{
		"name":  redemption.Name,
		"count": redemption.Count,
		"quota": quota,
		"limit": redemption.ClaimLimit,
	})
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    keys,
	})
	return
}

func DeleteRedemption(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	err := model.DeleteRedemptionById(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
	})
	return
}

func UpdateRedemption(c *gin.Context) {
	statusOnly := c.Query("status_only")
	redemption := model.Redemption{}
	err := c.ShouldBindJSON(&redemption)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	cleanRedemption, err := model.GetRedemptionById(redemption.Id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if cleanRedemption.Status == common.RedemptionCodeStatusUsed {
		common.ApiErrorI18n(c, i18n.MsgRedemptionUsed)
		return
	}
	if statusOnly == "" {
		if cleanRedemption.Shared != redemption.Shared {
			common.ApiErrorI18n(c, i18n.MsgRedemptionTypeImmutable)
			return
		}
		if !validateRedemption(c, &redemption) {
			return
		}
		cleanRedemption.Name = redemption.Name
		cleanRedemption.Quota = redemption.Quota
		cleanRedemption.MaxQuota = redemption.MaxQuota
		cleanRedemption.ExpiredTime = redemption.ExpiredTime
		err = cleanRedemption.Update()
	} else {
		if redemption.Status != common.RedemptionCodeStatusEnabled && redemption.Status != common.RedemptionCodeStatusDisabled {
			common.ApiErrorI18n(c, i18n.MsgInvalidParams)
			return
		}
		cleanRedemption.Status = redemption.Status
		err = cleanRedemption.UpdateStatus()
	}
	if err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    cleanRedemption,
	})
	return
}

func DeleteInvalidRedemption(c *gin.Context) {
	rows, err := model.DeleteInvalidRedemptions()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    rows,
	})
	return
}

func validateRedemption(c *gin.Context, redemption *model.Redemption) bool {
	redemption.Name = strings.TrimSpace(redemption.Name)
	if redemption.Name == "" || utf8.RuneCountInString(redemption.Name) > 20 {
		common.ApiErrorI18n(c, i18n.MsgRedemptionNameLength)
		return false
	}
	if !redemption.ValidQuota() {
		common.ApiErrorI18n(c, i18n.MsgRedemptionInvalidQuota)
		return false
	}
	if redemption.ExpiredTime != 0 && redemption.ExpiredTime < common.GetTimestamp() {
		common.ApiErrorI18n(c, i18n.MsgRedemptionExpireTimeInvalid)
		return false
	}
	return true
}
