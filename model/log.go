package model

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/types"

	"github.com/gin-gonic/gin"
	"github.com/tidwall/gjson"
	"github.com/tidwall/sjson"

	"gorm.io/gorm"
)

func applyExplicitLogTextFilter(tx *gorm.DB, column string, value string) (*gorm.DB, error) {
	if value == "" {
		return tx, nil
	}
	if strings.Contains(value, "%") {
		condition, pattern, err := buildLogLikeCondition(column, value)
		if err != nil {
			return nil, err
		}
		return tx.Where(condition, pattern), nil
	}
	return tx.Where(column+" = ?", value), nil
}

func buildLogLikeCondition(column string, value string) (string, string, error) {
	if common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
		pattern, err := sanitizeClickHouseLikePattern(value)
		if err != nil {
			return "", "", err
		}
		return column + " LIKE ?", pattern, nil
	}

	pattern, err := sanitizeLikePattern(value)
	if err != nil {
		return "", "", err
	}
	return column + " LIKE ? ESCAPE '!'", pattern, nil
}

func sanitizeClickHouseLikePattern(input string) (string, error) {
	input = strings.ReplaceAll(input, `\`, `\\`)
	input = strings.ReplaceAll(input, `_`, `\_`)

	if err := validateLikePattern(input); err != nil {
		return "", err
	}
	return input, nil
}

type Log struct {
	Id                int    `json:"id" gorm:"index:idx_created_at_id,priority:2;index:idx_user_id_id,priority:2"`
	UserId            int    `json:"user_id" gorm:"index;index:idx_user_id_id,priority:1"`
	CreatedAt         int64  `json:"created_at" gorm:"bigint;index:idx_created_at_id,priority:1;index:idx_created_at_type"`
	Type              int    `json:"type" gorm:"index:idx_created_at_type"`
	Content           string `json:"content"`
	Username          string `json:"username" gorm:"index;index:index_username_model_name,priority:2;default:''"`
	TokenName         string `json:"token_name" gorm:"index;default:''"`
	ModelName         string `json:"model_name" gorm:"index;index:index_username_model_name,priority:1;default:''"`
	Quota             int    `json:"quota" gorm:"default:0"`
	PromptTokens      int    `json:"prompt_tokens" gorm:"default:0"`
	CompletionTokens  int    `json:"completion_tokens" gorm:"default:0"`
	ReqBytes          int64  `json:"req_bytes" gorm:"bigint;default:0"`
	RespBytes         int64  `json:"resp_bytes" gorm:"bigint;default:0"`
	UseTime           int    `json:"use_time" gorm:"default:0"`
	IsStream          bool   `json:"is_stream"`
	ChannelId         int    `json:"channel" gorm:"index"`
	ChannelName       string `json:"channel_name" gorm:"->"`
	TokenId           int    `json:"token_id" gorm:"default:0;index"`
	Group             string `json:"group" gorm:"index"`
	Ip                string `json:"ip" gorm:"index;default:''"`
	RequestId         string `json:"request_id,omitempty" gorm:"type:varchar(64);index:idx_logs_request_id;default:''"`
	UpstreamRequestId string `json:"upstream_request_id,omitempty" gorm:"type:varchar(128);index:idx_logs_upstream_request_id;default:''"`
	Other             string `json:"other"`

	HasRequestSnapshot bool `json:"has_request_snapshot,omitempty" gorm:"-"`
}

const logRequestSnapshotPath = "admin_info.request_snapshot"

func (log *Log) OmitRequestSnapshot() {
	if !strings.Contains(log.Other, `"request_snapshot"`) || !gjson.Get(log.Other, logRequestSnapshotPath).IsObject() {
		return
	}
	other, err := sjson.Delete(log.Other, logRequestSnapshotPath)
	if err == nil {
		log.Other = other
		log.HasRequestSnapshot = true
	}
}

func GetLogRequestSnapshot(id int, requestID string, createdAt int64, logType, channelID int) (json.RawMessage, error) {
	query := LOG_DB.Model(&Log{})
	if common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
		// ClickHouse list IDs are synthetic. Match the request and its log coordinates.
		if requestID == "" || createdAt <= 0 {
			return nil, nil
		}
		query = query.Where("request_id = ? AND created_at = ? AND type = ? AND channel_id = ?", requestID, createdAt, logType, channelID)
	} else {
		if id <= 0 {
			return nil, nil
		}
		query = query.Where("id = ?", id)
	}

	var others []string
	if err := query.Pluck("other", &others).Error; err != nil {
		return nil, err
	}
	for _, other := range others {
		if snapshot := gjson.Get(other, logRequestSnapshotPath); snapshot.IsObject() {
			return json.RawMessage(snapshot.Raw), nil
		}
	}
	return nil, nil
}

// don't use iota, avoid change log type value
const (
	LogTypeRequestOnly = -1
	LogTypeUnknown     = 0
	LogTypeTopup       = 1
	LogTypeConsume     = 2
	LogTypeManage      = 3
	LogTypeSystem      = 4
	LogTypeError       = 5
	LogTypeRefund      = 6
	LogTypeLogin       = 7
	LogTypeProbe       = 8
)

func ensureLogRequestId(log *Log) {
	if log != nil && log.RequestId == "" {
		log.RequestId = common.NewRequestId()
	}
}

func createLog(log *Log) error {
	ensureLogRequestId(log)
	return LOG_DB.Create(log).Error
}

func clickHouseLogOrder(prefix string) string {
	return prefix + "created_at desc, " + prefix + "request_id desc"
}

func assignDisplayLogIds(logs []*Log, startIdx int) {
	for i := range logs {
		logs[i].Id = startIdx + i + 1
	}
}

func formatUserLogs(logs []*Log, startIdx int) {
	for i := range logs {
		logs[i].ChannelName = ""
		var otherMap map[string]interface{}
		otherMap, _ = common.StrToMap(logs[i].Other)
		if otherMap != nil {
			// Remove admin-only debug fields.
			delete(otherMap, "admin_info")
			// Remove operation-audit details (operator/route info), admin-only.
			delete(otherMap, "audit_info")
			// delete(otherMap, "reject_reason")
			delete(otherMap, "stream_status")
		}
		logs[i].Other = common.MapToJsonStr(otherMap)
	}
	assignDisplayLogIds(logs, startIdx)
}

func GetLogByTokenId(tokenId int) (logs []*Log, err error) {
	order := "id desc"
	if common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
		order = clickHouseLogOrder("")
	}
	err = LOG_DB.Model(&Log{}).Where("token_id = ?", tokenId).Order(order).Limit(common.MaxRecentItems).Find(&logs).Error
	formatUserLogs(logs, 0)
	return logs, err
}

func RecordLog(userId int, logType int, content string) {
	if logType == LogTypeConsume && !common.LogConsumeEnabled {
		return
	}
	username, _ := GetUsernameById(userId, false)
	log := &Log{
		UserId:    userId,
		Username:  username,
		CreatedAt: common.GetTimestamp(),
		Type:      logType,
		Content:   content,
	}
	err := createLog(log)
	if err != nil {
		common.SysLog("failed to record log: " + err.Error())
	}
}

// RecordLogWithAdminInfo 记录操作日志，并将管理员相关信息存入 Other.admin_info，
func RecordLogWithAdminInfo(userId int, logType int, content string, adminInfo map[string]interface{}) {
	if logType == LogTypeConsume && !common.LogConsumeEnabled {
		return
	}
	username, _ := GetUsernameById(userId, false)
	log := &Log{
		UserId:    userId,
		Username:  username,
		CreatedAt: common.GetTimestamp(),
		Type:      logType,
		Content:   content,
	}
	if len(adminInfo) > 0 {
		other := map[string]interface{}{
			"admin_info": adminInfo,
		}
		log.Other = common.MapToJsonStr(other)
	}
	if err := createLog(log); err != nil {
		common.SysLog("failed to record log: " + err.Error())
	}
}

// buildOpField 构建语言无关的操作描述（写入 Other.op）。
// 前端依据 action(稳定操作标识) + params(结构化参数) 在渲染期用 i18n 本地化展示，
// 因此不在数据库中存储自然语言句子。
func buildOpField(action string, params map[string]interface{}) map[string]interface{} {
	op := map[string]interface{}{
		"action": action,
	}
	if len(params) > 0 {
		op["params"] = params
	}
	return op
}

// RecordLoginLog 记录用户登录成功的审计日志（type=LogTypeLogin）。
// username 由调用方传入（登录流程已持有用户对象），避免额外的数据库查询。
// content 为英文兜底文本（用于导出/经典前端）；action+params 供前端本地化渲染。
// extra 可携带 login_method、user_agent 等附加信息（普通用户可见）。
func RecordLoginLog(userId int, username string, content string, ip string, action string, params map[string]interface{}, extra map[string]interface{}) {
	other := map[string]interface{}{}
	for k, v := range extra {
		other[k] = v
	}
	other["op"] = buildOpField(action, params)
	log := &Log{
		UserId:    userId,
		Username:  username,
		CreatedAt: common.GetTimestamp(),
		Type:      LogTypeLogin,
		Content:   content,
		Ip:        ip,
		Other:     common.MapToJsonStr(other),
	}
	if err := createLog(log); err != nil {
		common.SysLog("failed to record login log: " + err.Error())
	}
}

// RecordOperationAuditLog 记录管理/高危操作审计日志（type=LogTypeManage）。
// logUserId 为日志归属者，管理审计日志应归属实际操作者；目标资源/用户放入
// action params。username 内部按 logUserId 查询。content 为英文兜底文本（导出/经典前端用）。
// action+params 写入 Other.op，供前端本地化渲染（普通用户可见，不含敏感信息）。
// adminInfo 存放操作者身份（写入 Other.admin_info，普通用户查询时剥离）；
// auditInfo 存放路由/方法/结果等中间件兜底信息（写入 Other.audit_info，普通用户查询时剥离）。
func RecordOperationAuditLog(logUserId int, content string, ip string, action string, params map[string]interface{}, adminInfo map[string]interface{}, auditInfo map[string]interface{}) {
	username, _ := GetUsernameById(logUserId, false)
	other := map[string]interface{}{
		"op": buildOpField(action, params),
	}
	if len(adminInfo) > 0 {
		other["admin_info"] = adminInfo
	}
	if len(auditInfo) > 0 {
		other["audit_info"] = auditInfo
	}
	log := &Log{
		UserId:    logUserId,
		Username:  username,
		CreatedAt: common.GetTimestamp(),
		Type:      LogTypeManage,
		Content:   content,
		Ip:        ip,
		Other:     common.MapToJsonStr(other),
	}
	if err := createLog(log); err != nil {
		common.SysLog("failed to record operation audit log: " + err.Error())
	}
}

func RecordTopupLog(userId int, content string, callerIp string, paymentMethod string, callbackPaymentMethod string) {
	username, _ := GetUsernameById(userId, false)
	adminInfo := map[string]interface{}{
		"server_ip":               common.GetIp(),
		"node_name":               common.NodeName,
		"caller_ip":               callerIp,
		"payment_method":          paymentMethod,
		"callback_payment_method": callbackPaymentMethod,
		"version":                 common.Version,
	}
	other := map[string]interface{}{
		"admin_info": adminInfo,
	}
	log := &Log{
		UserId:    userId,
		Username:  username,
		CreatedAt: common.GetTimestamp(),
		Type:      LogTypeTopup,
		Content:   content,
		Ip:        callerIp,
		Other:     common.MapToJsonStr(other),
	}
	err := createLog(log)
	if err != nil {
		common.SysLog("failed to record topup log: " + err.Error())
	}
}

func RecordErrorLog(c *gin.Context, userId int, channelId int, modelName string, tokenName string, content string, tokenId int, useTimeSeconds int,
	isStream bool, group string, other map[string]interface{}) {
	logger.LogInfo(c, fmt.Sprintf("record error log: userId=%d, channelId=%d, modelName=%s, tokenName=%s, content=%s", userId, channelId, modelName, tokenName, common.LocalLogPreview(content)))
	username := c.GetString("username")
	requestId := c.GetString(common.RequestIdKey)
	upstreamRequestId := c.GetString(common.UpstreamRequestIdKey)
	otherStr := common.MapToJsonStr(other)
	log := &Log{
		UserId:            userId,
		Username:          username,
		CreatedAt:         common.GetTimestamp(),
		Type:              LogTypeError,
		Content:           content,
		PromptTokens:      0,
		CompletionTokens:  0,
		TokenName:         tokenName,
		ModelName:         modelName,
		Quota:             0,
		ChannelId:         channelId,
		TokenId:           tokenId,
		UseTime:           useTimeSeconds,
		IsStream:          isStream,
		Group:             group,
		Ip:                c.ClientIP(),
		RequestId:         requestId,
		UpstreamRequestId: upstreamRequestId,
		Other:             otherStr,
	}
	err := createLog(log)
	if err != nil {
		logger.LogError(c, "failed to record log: "+err.Error())
	}
}

type RecordConsumeLogParams struct {
	ChannelTest            bool                   `json:"-"`
	ChannelId              int                    `json:"channel_id"`
	PromptTokens           int                    `json:"prompt_tokens"`
	CompletionTokens       int                    `json:"completion_tokens"`
	ModelName              string                 `json:"model_name"`
	TokenName              string                 `json:"token_name"`
	Quota                  int                    `json:"quota"`
	ReferralAdjustment     int64                  `json:"-"`
	Content                string                 `json:"content"`
	TokenId                int                    `json:"token_id"`
	UseTimeSeconds         int                    `json:"use_time_seconds"`
	IsStream               bool                   `json:"is_stream"`
	Group                  string                 `json:"group"`
	Other                  map[string]interface{} `json:"other"`
	CaptureRequestSnapshot bool                   `json:"-"`
}

func RecordConsumeLog(c *gin.Context, userId int, params RecordConsumeLogParams) {
	if !common.LogConsumeEnabled {
		return
	}
	logger.LogInfo(c, fmt.Sprintf("record consume log: userId=%d, params=%s", userId, common.GetJsonString(params)))
	if params.CaptureRequestSnapshot {
		if snapshot := common.BuildRequestSnapshot(c); len(snapshot) > 0 {
			if params.Other == nil {
				params.Other = make(map[string]any)
			}
			adminInfo, ok := params.Other["admin_info"].(map[string]any)
			if !ok || adminInfo == nil {
				adminInfo = make(map[string]any)
				params.Other["admin_info"] = adminInfo
			}
			adminInfo["request_snapshot"] = snapshot
		}
	}
	var reqBytes, respBytes int64
	if !params.ChannelTest {
		reqBytes, respBytes = common.GetTrafficBytes(c)
	}
	username := c.GetString("username")
	requestId := c.GetString(common.RequestIdKey)
	upstreamRequestId := c.GetString(common.UpstreamRequestIdKey)
	createdAt := common.GetTimestamp()
	otherStr := common.MapToJsonStr(params.Other)
	logType := LogTypeConsume
	if params.ChannelTest {
		logType = LogTypeProbe
	}
	log := &Log{
		UserId:            userId,
		Username:          username,
		CreatedAt:         createdAt,
		Type:              logType,
		Content:           params.Content,
		PromptTokens:      params.PromptTokens,
		CompletionTokens:  params.CompletionTokens,
		ReqBytes:          reqBytes,
		RespBytes:         respBytes,
		TokenName:         params.TokenName,
		ModelName:         params.ModelName,
		Quota:             params.Quota,
		ChannelId:         params.ChannelId,
		TokenId:           params.TokenId,
		UseTime:           params.UseTimeSeconds,
		IsStream:          params.IsStream,
		Group:             params.Group,
		Ip:                c.ClientIP(),
		RequestId:         requestId,
		UpstreamRequestId: upstreamRequestId,
		Other:             otherStr,
	}
	err := createLog(log)
	if err != nil {
		logger.LogError(c, "failed to record log: "+err.Error())
	}
	if common.DataExportEnabled {
		tokenUsed := params.PromptTokens + params.CompletionTokens
		semantic, _ := params.Other["usage_semantic"].(string)
		legacyClaude, _ := params.Other["claude"].(bool)
		if usesAnthropicPromptTokens(semantic, legacyClaude) {
			// Anthropic prompt counts exclude both cache reads and writes.
			tokenUsed += cacheTokenStatsFromLogOther(otherStr).total()
		}
		LogQuotaData(QuotaDataLogParams{
			UserID:             userId,
			Username:           username,
			ModelName:          params.ModelName,
			Quota:              params.Quota,
			ReferralAdjustment: params.ReferralAdjustment,
			CreatedAt:          createdAt,
			TokenUsed:          tokenUsed,
			ReqBytes:           reqBytes,
			RespBytes:          respBytes,
			Margin:             channelMargin(params.ChannelId, params.Quota, params.Other, params.ChannelTest),
			UseGroup:           params.Group,
			TokenID:            params.TokenId,
			ChannelID:          params.ChannelId,
			NodeName:           common.NodeName,
		})
	}
}

type RecordTaskBillingLogParams struct {
	UserId             int
	LogType            int
	Content            string
	ChannelId          int
	ModelName          string
	Quota              int
	ReferralAdjustment int64
	TokenId            int
	Group              string
	Other              map[string]interface{}
	NodeName           string // 任务发起节点；为空时回退当前节点
}

func RecordTaskBillingLog(params RecordTaskBillingLogParams) {
	if params.LogType == LogTypeConsume && !common.LogConsumeEnabled {
		return
	}
	username, _ := GetUsernameById(params.UserId, false)
	tokenName := ""
	if params.TokenId > 0 {
		if token, err := GetTokenById(params.TokenId); err == nil {
			tokenName = token.Name
		}
	}
	createdAt := common.GetTimestamp()
	log := &Log{
		UserId:    params.UserId,
		Username:  username,
		CreatedAt: createdAt,
		Type:      params.LogType,
		Content:   params.Content,
		TokenName: tokenName,
		ModelName: params.ModelName,
		Quota:     params.Quota,
		ChannelId: params.ChannelId,
		TokenId:   params.TokenId,
		Group:     params.Group,
		Other:     common.MapToJsonStr(params.Other),
	}
	err := createLog(log)
	if err != nil {
		common.SysLog("failed to record task billing log: " + err.Error())
	}
	if common.DataExportEnabled && (params.LogType == LogTypeConsume || params.ReferralAdjustment != 0) {
		nodeName := params.NodeName
		if nodeName == "" {
			nodeName = common.NodeName
		}
		if params.LogType == LogTypeRefund {
			// A negative referral adjustment belongs to the original task. It
			// must not create another request or positive channel revenue.
			LogQuotaData(QuotaDataLogParams{
				UserID: params.UserId, Username: username, ModelName: params.ModelName,
				CreatedAt: createdAt, UseGroup: params.Group, TokenID: params.TokenId,
				ChannelID: params.ChannelId, NodeName: nodeName, AdjustmentOnly: true,
				ReferralAdjustment: params.ReferralAdjustment,
			})
			return
		}
		LogQuotaData(QuotaDataLogParams{
			UserID:             params.UserId,
			Username:           username,
			ModelName:          params.ModelName,
			Quota:              params.Quota,
			ReferralAdjustment: params.ReferralAdjustment,
			CreatedAt:          createdAt,
			UseGroup:           params.Group,
			TokenID:            params.TokenId,
			ChannelID:          params.ChannelId,
			NodeName:           nodeName,
			Margin:             channelMargin(params.ChannelId, params.Quota, params.Other, false),
		})
	}
}

func GetAllLogs(logType int, startTimestamp int64, endTimestamp int64, modelName string, username string, tokenName string, startIdx int, num int, channel int, group string, requestId string, upstreamRequestId string) (logs []*Log, total int64, err error) {
	var tx *gorm.DB
	if logType == LogTypeRequestOnly {
		tx = LOG_DB.Where("logs.type IN ?", []int{LogTypeConsume, LogTypeError})
	} else if logType == LogTypeUnknown {
		// Exclude internal channel probes/tests from general usage logs; they are queried explicitly via LogTypeProbe.
		tx = LOG_DB.Where("logs.type != ?", LogTypeProbe)
	} else {
		tx = LOG_DB.Where("logs.type = ?", logType)
	}

	if tx, err = applyExplicitLogTextFilter(tx, "logs.model_name", modelName); err != nil {
		return nil, 0, err
	}
	if tx, err = applyExplicitLogTextFilter(tx, "logs.username", username); err != nil {
		return nil, 0, err
	}
	if tokenName != "" {
		tx = tx.Where("logs.token_name = ?", tokenName)
	}
	if requestId != "" {
		tx = tx.Where("logs.request_id = ?", requestId)
	}
	if upstreamRequestId != "" {
		tx = tx.Where("logs.upstream_request_id = ?", upstreamRequestId)
	}
	if startTimestamp != 0 {
		tx = tx.Where("logs.created_at >= ?", startTimestamp)
	}
	if endTimestamp != 0 {
		tx = tx.Where("logs.created_at <= ?", endTimestamp)
	}
	if channel != 0 {
		tx = tx.Where("logs.channel_id = ?", channel)
	}
	if group != "" {
		tx = tx.Where("logs."+logGroupCol+" = ?", group)
	}
	err = tx.Model(&Log{}).Count(&total).Error
	if err != nil {
		return nil, 0, err
	}
	order := "logs.created_at desc, logs.id desc"
	if common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
		order = clickHouseLogOrder("logs.")
	}
	err = tx.Order(order).Limit(num).Offset(startIdx).Find(&logs).Error
	if err != nil {
		return nil, 0, err
	}
	if common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
		assignDisplayLogIds(logs, startIdx)
	}

	channelIds := types.NewSet[int]()
	for _, log := range logs {
		if log.ChannelId != 0 {
			channelIds.Add(log.ChannelId)
		}
	}

	if channelIds.Len() > 0 {
		var channels []struct {
			Id   int    `gorm:"column:id"`
			Name string `gorm:"column:name"`
		}
		if common.MemoryCacheEnabled {
			// Cache get channel
			for _, channelId := range channelIds.Items() {
				if cacheChannel, err := CacheGetChannel(channelId); err == nil {
					channels = append(channels, struct {
						Id   int    `gorm:"column:id"`
						Name string `gorm:"column:name"`
					}{
						Id:   channelId,
						Name: cacheChannel.Name,
					})
				}
			}
		} else {
			// Bulk query channels from DB
			if err = DB.Table("channels").Select("id, name").Where("id IN ?", channelIds.Items()).Find(&channels).Error; err != nil {
				return logs, total, err
			}
		}
		channelMap := make(map[int]string, len(channels))
		for _, channel := range channels {
			channelMap[channel.Id] = channel.Name
		}
		for i := range logs {
			logs[i].ChannelName = channelMap[logs[i].ChannelId]
		}
	}

	return logs, total, err
}

const logSearchCountLimit = 10000

func GetUserLogs(userId int, logType int, startTimestamp int64, endTimestamp int64, modelName string, tokenName string, startIdx int, num int, group string, requestId string, upstreamRequestId string) (logs []*Log, total int64, err error) {
	var tx *gorm.DB
	if logType == LogTypeRequestOnly {
		tx = LOG_DB.Where("logs.user_id = ? and logs.type IN ?", userId, []int{LogTypeConsume, LogTypeError})
	} else if logType == LogTypeUnknown {
		tx = LOG_DB.Where("logs.user_id = ? and logs.type != ?", userId, LogTypeProbe)
	} else {
		tx = LOG_DB.Where("logs.user_id = ? and logs.type = ?", userId, logType)
	}

	if tx, err = applyExplicitLogTextFilter(tx, "logs.model_name", modelName); err != nil {
		return nil, 0, err
	}
	if tokenName != "" {
		tx = tx.Where("logs.token_name = ?", tokenName)
	}
	if requestId != "" {
		tx = tx.Where("logs.request_id = ?", requestId)
	}
	if upstreamRequestId != "" {
		tx = tx.Where("logs.upstream_request_id = ?", upstreamRequestId)
	}
	if startTimestamp != 0 {
		tx = tx.Where("logs.created_at >= ?", startTimestamp)
	}
	if endTimestamp != 0 {
		tx = tx.Where("logs.created_at <= ?", endTimestamp)
	}
	if group != "" {
		tx = tx.Where("logs."+logGroupCol+" = ?", group)
	}
	err = tx.Model(&Log{}).Limit(logSearchCountLimit).Count(&total).Error
	if err != nil {
		common.SysError("failed to count user logs: " + err.Error())
		return nil, 0, errors.New("查询日志失败")
	}
	order := "logs.id desc"
	if common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
		order = clickHouseLogOrder("logs.")
	}
	err = tx.Order(order).Limit(num).Offset(startIdx).Find(&logs).Error
	if err != nil {
		common.SysError("failed to search user logs: " + err.Error())
		return nil, 0, errors.New("查询日志失败")
	}

	formatUserLogs(logs, startIdx)
	return logs, total, err
}

type Stat struct {
	Quota            int              `json:"quota"`
	Rpm              int              `json:"rpm"`
	Tpm              int              `json:"tpm"`
	InputTokens      int              `json:"input_tokens"`
	PromptTokens     int              `json:"prompt_tokens"`
	CacheTokens      int              `json:"cache_tokens"`
	CacheReadTokens  int              `json:"cache_read_tokens"`
	CacheWriteTokens int              `json:"cache_write_tokens"`
	CompletionTokens int              `json:"completion_tokens"`
	ReqBytes         int64            `json:"req_bytes"`
	RespBytes        int64            `json:"resp_bytes"`
	TrafficBytes     int64            `json:"traffic_bytes" gorm:"-"`
	ModelStats       []ModelTokenStat `json:"model_stats" gorm:"-"`
}

type ModelTokenStat struct {
	ModelName        string `json:"model_name"`
	Quota            int    `json:"quota"`
	InputTokens      int    `json:"input_tokens"`
	PromptTokens     int    `json:"prompt_tokens"`
	CacheTokens      int    `json:"cache_tokens"`
	CacheReadTokens  int    `json:"cache_read_tokens"`
	CacheWriteTokens int    `json:"cache_write_tokens"`
	CompletionTokens int    `json:"completion_tokens"`
	ReqBytes         int64  `json:"req_bytes"`
	RespBytes        int64  `json:"resp_bytes"`
	TrafficBytes     int64  `json:"traffic_bytes" gorm:"-"`
}

type logOtherTokenUsage struct {
	UsageSemantic         string `json:"usage_semantic"`
	Claude                bool   `json:"claude"`
	CacheTokens           int    `json:"cache_tokens"`
	CacheWriteTokens      int    `json:"cache_write_tokens"`
	CacheCreationTokens   int    `json:"cache_creation_tokens"`
	CacheCreationTokens5m int    `json:"cache_creation_tokens_5m"`
	CacheCreationTokens1h int    `json:"cache_creation_tokens_1h"`
}

type cacheTokenStats struct {
	Read                int
	Write               int
	PromptExcludesCache bool
}

func (s cacheTokenStats) total() int {
	return s.Read + s.Write
}

func usesAnthropicPromptTokens(semantic string, legacyClaude bool) bool {
	if semantic != "" {
		return semantic == dto.BillingUsageSemanticAnthropic
	}
	return legacyClaude
}

func cacheTokenStatsFromLogOther(other string) cacheTokenStats {
	if other == "" {
		return cacheTokenStats{}
	}
	var usage logOtherTokenUsage
	if err := common.UnmarshalJsonStr(other, &usage); err != nil {
		return cacheTokenStats{}
	}
	cacheWriteTokens := usage.CacheWriteTokens
	if cacheWriteTokens == 0 {
		cacheWriteTokens = usage.CacheCreationTokens
		if usage.CacheCreationTokens5m > 0 || usage.CacheCreationTokens1h > 0 {
			cacheWriteTokens = usage.CacheCreationTokens5m + usage.CacheCreationTokens1h
		}
	}
	return cacheTokenStats{
		Read:                usage.CacheTokens,
		Write:               cacheWriteTokens,
		PromptExcludesCache: usesAnthropicPromptTokens(usage.UsageSemantic, usage.Claude),
	}
}

func applyLogStatFilters(tx *gorm.DB, startTimestamp int64, endTimestamp int64, modelName string, username string, tokenName string, channel int, group string, requestId string, upstreamRequestId string) (*gorm.DB, error) {
	var err error
	if tx, err = applyExplicitLogTextFilter(tx, "username", username); err != nil {
		return nil, err
	}
	if tokenName != "" {
		tx = tx.Where("token_name = ?", tokenName)
	}
	if requestId != "" {
		tx = tx.Where("request_id = ?", requestId)
	}
	if upstreamRequestId != "" {
		tx = tx.Where("upstream_request_id = ?", upstreamRequestId)
	}
	if startTimestamp != 0 {
		tx = tx.Where("created_at >= ?", startTimestamp)
	}
	if endTimestamp != 0 {
		tx = tx.Where("created_at <= ?", endTimestamp)
	}
	if tx, err = applyExplicitLogTextFilter(tx, "model_name", modelName); err != nil {
		return nil, err
	}
	if channel != 0 {
		tx = tx.Where("channel_id = ?", channel)
	}
	if group != "" {
		tx = tx.Where(logGroupCol+" = ?", group)
	}
	return tx.Where("type = ?", LogTypeConsume), nil
}

func applyLogCacheTokenStats(tx *gorm.DB, recentSince int64, stat *Stat, modelStats map[string]*ModelTokenStat) error {
	// ClickHouse log IDs are not unique, so stream the rows instead of paging by ID.
	rows, err := tx.
		Where("(other LIKE ? OR other LIKE ? OR other LIKE ? OR other LIKE ? OR other LIKE ?)",
			`%"cache_tokens"%`,
			`%"cache_write_tokens"%`,
			`%"cache_creation_tokens"%`,
			`%"cache_creation_tokens_5m"%`,
			`%"cache_creation_tokens_1h"%`,
		).
		Select("COALESCE(model_name, ''), COALESCE(created_at, 0), COALESCE(prompt_tokens, 0), other").
		Rows()
	if err != nil {
		return err
	}
	defer rows.Close()

	for rows.Next() {
		var modelName, other string
		var createdAt int64
		var promptTokens int
		if err := rows.Scan(&modelName, &createdAt, &promptTokens, &other); err != nil {
			return err
		}
		cache := cacheTokenStatsFromLogOther(other)
		cacheInPrompt := min(max(promptTokens, 0), max(cache.total(), 0))
		if cache.PromptExcludesCache {
			cacheInPrompt = 0
			if createdAt >= recentSince {
				stat.Tpm += cache.total()
			}
		}
		stat.CacheReadTokens += cache.Read
		stat.CacheWriteTokens += cache.Write
		stat.InputTokens -= cacheInPrompt
		if modelStat := modelStats[modelName]; modelStat != nil {
			modelStat.CacheReadTokens += cache.Read
			modelStat.CacheWriteTokens += cache.Write
			modelStat.InputTokens -= cacheInPrompt
		}
	}
	return rows.Err()
}

func collectModelTokenStatsFromLogQuery(tx *gorm.DB) (map[string]*ModelTokenStat, error) {
	var rows []ModelTokenStat
	if err := tx.
		Select("model_name, COALESCE(SUM(quota), 0) AS quota, COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens, COALESCE(SUM(completion_tokens), 0) AS completion_tokens, COALESCE(SUM(req_bytes), 0) AS req_bytes, COALESCE(SUM(resp_bytes), 0) AS resp_bytes").
		Group("model_name").
		Scan(&rows).Error; err != nil {
		return nil, err
	}

	modelStats := make(map[string]*ModelTokenStat, len(rows))
	for i := range rows {
		rows[i].InputTokens = rows[i].PromptTokens
		rows[i].TrafficBytes = rows[i].ReqBytes + rows[i].RespBytes
		modelStats[rows[i].ModelName] = &rows[i]
	}
	return modelStats, nil
}

func modelTokenStatsMapToSortedSlice(modelStats map[string]*ModelTokenStat) []ModelTokenStat {
	items := make([]ModelTokenStat, 0, len(modelStats))
	for _, item := range modelStats {
		item.InputTokens = max(item.InputTokens, 0)
		item.CacheTokens = item.CacheReadTokens + item.CacheWriteTokens
		items = append(items, *item)
	}
	sort.Slice(items, func(i, j int) bool {
		leftTotal := items[i].Quota
		rightTotal := items[j].Quota
		if leftTotal == rightTotal {
			return items[i].ModelName < items[j].ModelName
		}
		return leftTotal > rightTotal
	})
	return items
}

func SumUsedQuota(logType int, startTimestamp int64, endTimestamp int64, modelName string, username string, tokenName string, channel int, group string, requestId string, upstreamRequestId string) (stat Stat, err error) {
	tx, err := applyLogStatFilters(
		LOG_DB.Table("logs").Select("COALESCE(SUM(quota), 0) AS quota, COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens, COALESCE(SUM(completion_tokens), 0) AS completion_tokens, COALESCE(SUM(req_bytes), 0) AS req_bytes, COALESCE(SUM(resp_bytes), 0) AS resp_bytes"),
		startTimestamp,
		endTimestamp,
		modelName,
		username,
		tokenName,
		channel,
		group,
		requestId,
		upstreamRequestId,
	)
	if err != nil {
		return stat, err
	}

	// 为rpm和tpm创建单独的查询
	rpmTpmQuery, err := applyLogStatFilters(
		LOG_DB.Table("logs").Select("COUNT(*) AS rpm, COALESCE(SUM(prompt_tokens), 0) + COALESCE(SUM(completion_tokens), 0) AS tpm"),
		startTimestamp,
		endTimestamp,
		modelName,
		username,
		tokenName,
		channel,
		group,
		requestId,
		upstreamRequestId,
	)
	if err != nil {
		return stat, err
	}

	// 只统计最近60秒的rpm和tpm
	recentSince := time.Now().Add(-60 * time.Second).Unix()
	rpmTpmQuery = rpmTpmQuery.Where("created_at >= ?", recentSince)

	// 执行查询
	if err := tx.Scan(&stat).Error; err != nil {
		common.SysError("failed to query log stat: " + err.Error())
		return stat, errors.New("查询统计数据失败")
	}
	if err := rpmTpmQuery.Scan(&stat).Error; err != nil {
		common.SysError("failed to query rpm/tpm stat: " + err.Error())
		return stat, errors.New("查询统计数据失败")
	}

	modelStatsQuery, err := applyLogStatFilters(
		LOG_DB.Table("logs"),
		startTimestamp,
		endTimestamp,
		modelName,
		username,
		tokenName,
		channel,
		group,
		requestId,
		upstreamRequestId,
	)
	if err != nil {
		return stat, err
	}
	modelStats, err := collectModelTokenStatsFromLogQuery(modelStatsQuery)
	if err != nil {
		common.SysError("failed to query log model token stat: " + err.Error())
		return stat, errors.New("查询统计数据失败")
	}

	cacheQuery, err := applyLogStatFilters(
		LOG_DB.Model(&Log{}),
		startTimestamp,
		endTimestamp,
		modelName,
		username,
		tokenName,
		channel,
		group,
		requestId,
		upstreamRequestId,
	)
	if err != nil {
		return stat, err
	}
	stat.InputTokens = stat.PromptTokens
	if err := applyLogCacheTokenStats(cacheQuery, recentSince, &stat, modelStats); err != nil {
		common.SysError("failed to query log cache token stat: " + err.Error())
		return stat, errors.New("查询统计数据失败")
	}
	stat.InputTokens = max(stat.InputTokens, 0)
	stat.CacheTokens = stat.CacheReadTokens + stat.CacheWriteTokens
	stat.TrafficBytes = stat.ReqBytes + stat.RespBytes
	stat.ModelStats = modelTokenStatsMapToSortedSlice(modelStats)

	return stat, nil
}

// GetUserRecentRPM returns the number of real consume requests made by the user
// in the last 60 seconds (excluding internal probe logs).
func GetUserRecentRPM(userId int) int {
	if userId <= 0 || LOG_DB == nil {
		return 0
	}
	recentSince := time.Now().Add(-60 * time.Second).Unix()
	var count int64
	if err := LOG_DB.Table("logs").
		Where("user_id = ? AND type = ? AND created_at >= ?", userId, LogTypeConsume, recentSince).
		Count(&count).Error; err != nil {
		return 0
	}
	return int(count)
}

func SumUsedToken(logType int, startTimestamp int64, endTimestamp int64, modelName string, username string, tokenName string) (token int) {
	tx := LOG_DB.Table("logs").Select("COALESCE(sum(prompt_tokens), 0) + COALESCE(sum(completion_tokens), 0)")
	if username != "" {
		tx = tx.Where("username = ?", username)
	}
	if tokenName != "" {
		tx = tx.Where("token_name = ?", tokenName)
	}
	if startTimestamp != 0 {
		tx = tx.Where("created_at >= ?", startTimestamp)
	}
	if endTimestamp != 0 {
		tx = tx.Where("created_at <= ?", endTimestamp)
	}
	if modelName != "" {
		tx = tx.Where("model_name = ?", modelName)
	}
	tx.Where("type = ?", LogTypeConsume).Scan(&token)
	return token
}

func CountOldLog(ctx context.Context, targetTimestamp int64) (int64, error) {
	var total int64
	if err := LOG_DB.WithContext(ctx).Model(&Log{}).Where("created_at < ?", targetTimestamp).Count(&total).Error; err != nil {
		return 0, err
	}
	return total, nil
}

func DeleteOldLogBatch(ctx context.Context, targetTimestamp int64, limit int) (int64, error) {
	if limit <= 0 {
		limit = 100
	}
	if nil != ctx.Err() {
		return 0, ctx.Err()
	}

	if common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
		// ClickHouse DELETE is a heavy mutation that rewrites data parts, so
		// per-batch mutations would be pathologically slow. Remove all matching
		// rows in a single synchronous mutation regardless of limit; the reported
		// count lets the caller's progress loop complete in one pass.
		total, err := CountOldLog(ctx, targetTimestamp)
		if err != nil {
			return 0, err
		}
		if total == 0 {
			return 0, nil
		}
		if err := LOG_DB.WithContext(ctx).Exec(
			"ALTER TABLE logs DELETE WHERE created_at < ? SETTINGS mutations_sync = 1",
			targetTimestamp,
		).Error; err != nil {
			return 0, err
		}
		return total, nil
	}

	result := LOG_DB.WithContext(ctx).Where("created_at < ?", targetTimestamp).Limit(limit).Delete(&Log{})
	if nil != result.Error {
		return 0, result.Error
	}
	return result.RowsAffected, nil
}

func DeleteOldLog(ctx context.Context, targetTimestamp int64, limit int) (int64, error) {
	if limit <= 0 {
		limit = 100
	}

	var total int64 = 0

	for {
		if nil != ctx.Err() {
			return total, ctx.Err()
		}

		rowsAffected, err := DeleteOldLogBatch(ctx, targetTimestamp, limit)
		if nil != err {
			return total, err
		}

		total += rowsAffected

		if rowsAffected < int64(limit) {
			break
		}
	}

	return total, nil
}
