package model

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
)

func TestLogAndQuotaDataTrafficAggregation(t *testing.T) {
	gin.SetMode(gin.TestMode)
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	if err := db.AutoMigrate(&Log{}, &QuotaData{}, &Token{}, &Channel{}); err != nil {
		t.Fatalf("migrate: %v", err)
	}

	origDB, origLogDB := DB, LOG_DB
	origLogConsume, origDataExport := common.LogConsumeEnabled, common.DataExportEnabled
	DB, LOG_DB = db, db
	common.LogConsumeEnabled = true
	common.DataExportEnabled = true
	CacheQuotaDataLock.Lock()
	CacheQuotaData = make(map[string]*QuotaData)
	CacheQuotaDataLock.Unlock()
	t.Cleanup(func() {
		DB, LOG_DB = origDB, origLogDB
		common.LogConsumeEnabled = origLogConsume
		common.DataExportEnabled = origDataExport
		CacheQuotaDataLock.Lock()
		CacheQuotaData = make(map[string]*QuotaData)
		CacheQuotaDataLock.Unlock()
	})

	recordTurn := func(userId int, username, modelName string, reqB, respB int64, quota int) {
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil)
		c.Set("username", username)
		common.SetRequestTrafficBytes(c, reqB)
		common.SetResponseTrafficBytes(c, respB)
		RecordConsumeLog(c, userId, RecordConsumeLogParams{
			ModelName:        modelName,
			Quota:            quota,
			PromptTokens:     100,
			CompletionTokens: 50,
			ChannelId:        1,
			TokenId:          10,
			Group:            "default",
		})
	}

	now := time.Now().Unix()
	recordTurn(7, "alice", "gpt-5.4", 2*1024*1024, 512*1024, 1000)
	recordTurn(7, "alice", "gpt-5.4", 3*1024*1024, 256*1024, 2000)
	recordTurn(8, "bob", "claude-sonnet", 1024*1024, 128*1024, 1500)

	// 1. Verify SumUsedQuota (overall + per-model breakdown)
	stat, err := SumUsedQuota(0, now-60, now+60, "", "", "", 0, "", "", "")
	if err != nil {
		t.Fatalf("SumUsedQuota: %v", err)
	}
	wantReq := int64(6 * 1024 * 1024)
	wantResp := int64((512 + 256 + 128) * 1024)
	if stat.ReqBytes != wantReq || stat.RespBytes != wantResp || stat.TrafficBytes != wantReq+wantResp {
		t.Fatalf("unexpected overall traffic: got (%d, %d, %d), want (%d, %d, %d)",
			stat.ReqBytes, stat.RespBytes, stat.TrafficBytes, wantReq, wantResp, wantReq+wantResp)
	}
	if len(stat.ModelStats) != 2 {
		t.Fatalf("expected 2 model stats, got %d", len(stat.ModelStats))
	}
	for _, ms := range stat.ModelStats {
		if ms.ModelName == "gpt-5.4" {
			if ms.ReqBytes != 5*1024*1024 || ms.RespBytes != 768*1024 || ms.TrafficBytes != 5*1024*1024+768*1024 {
				t.Fatalf("unexpected gpt-5.4 model traffic: %+v", ms)
			}
		}
	}

	// 2. Verify QuotaData cache flush + aggregation queries (all / user / flow)
	SaveQuotaDataCache()
	allRows, err := GetAllQuotaDates(now-7200, now+7200, "")
	if err != nil {
		t.Fatalf("GetAllQuotaDates: %v", err)
	}
	var sumReq, sumResp int64
	for _, r := range allRows {
		sumReq += r.ReqBytes
		sumResp += r.RespBytes
	}
	if sumReq != wantReq || sumResp != wantResp {
		t.Fatalf("GetAllQuotaDates traffic mismatch: got (%d, %d), want (%d, %d)", sumReq, sumResp, wantReq, wantResp)
	}

	userRows, err := GetQuotaDataGroupByUser(now-7200, now+7200)
	if err != nil {
		t.Fatalf("GetQuotaDataGroupByUser: %v", err)
	}
	if len(userRows) != 2 {
		t.Fatalf("expected 2 user rows, got %d", len(userRows))
	}

	flowRows, err := GetFlowQuotaData(now-7200, now+7200, "", 7, common.RoleCommonUser)
	if err != nil {
		t.Fatalf("GetFlowQuotaData self: %v", err)
	}
	if len(flowRows) != 1 || flowRows[0].ReqBytes != 5*1024*1024 || flowRows[0].RespBytes != 768*1024 {
		t.Fatalf("unexpected self flow traffic: %+v", flowRows)
	}
}
