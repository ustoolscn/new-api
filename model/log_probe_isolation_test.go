package model

import (
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestProbeLogsIsolatedFromGeneralLogsAndRPM(t *testing.T) {
	gin.SetMode(gin.TestMode)
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&Log{}, &Channel{}))

	origDB := DB
	origLogDB := LOG_DB
	origLogEnabled := common.LogConsumeEnabled
	origDataExport := common.DataExportEnabled
	origMemCache := common.MemoryCacheEnabled
	origLogGroupCol := logGroupCol
	DB = db
	LOG_DB = db
	common.LogConsumeEnabled = true
	common.DataExportEnabled = false
	common.MemoryCacheEnabled = false
	logGroupCol = "`group`"
	t.Cleanup(func() {
		DB = origDB
		LOG_DB = origLogDB
		common.LogConsumeEnabled = origLogEnabled
		common.DataExportEnabled = origDataExport
		common.MemoryCacheEnabled = origMemCache
		logGroupCol = origLogGroupCol
	})

	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest("POST", "/v1/chat/completions", nil)
	c.Set("username", "alice")

	// Record one normal user request
	RecordConsumeLog(c, 1, RecordConsumeLogParams{
		ChannelTest:      false,
		ChannelId:        1,
		PromptTokens:     1000,
		CompletionTokens: 500,
		ModelName:        "gpt-5.4",
		Quota:            15000,
		Group:            "default",
	})

	// Record two internal probe requests
	for range 2 {
		RecordConsumeLog(c, 1, RecordConsumeLogParams{
			ChannelTest:      true,
			ChannelId:        1,
			PromptTokens:     50,
			CompletionTokens: 20,
			ModelName:        "gpt-5.4",
			Quota:            500,
			Group:            "default",
			Content:          "channel probe",
		})
	}

	// 1. General logs (type=0) must exclude probes
	generalLogs, generalTotal, err := GetAllLogs(LogTypeUnknown, 0, 0, "", "", "", 0, 20, 0, "", "", "")
	require.NoError(t, err)
	require.Equal(t, int64(1), generalTotal)
	require.Len(t, generalLogs, 1)
	require.Equal(t, LogTypeConsume, generalLogs[0].Type)

	// 2. Explicit probe query (type=LogTypeProbe) returns only probes
	probeLogs, probeTotal, err := GetAllLogs(LogTypeProbe, 0, 0, "", "", "", 0, 20, 0, "", "", "")
	require.NoError(t, err)
	require.Equal(t, int64(2), probeTotal)
	require.Len(t, probeLogs, 2)
	require.Equal(t, LogTypeProbe, probeLogs[0].Type)

	// 3. Usage log stats & RPM must exclude probes completely
	stat, err := SumUsedQuota(LogTypeUnknown, 0, 0, "", "", "", 0, "", "", "")
	require.NoError(t, err)
	require.Equal(t, 1, stat.Rpm)
	require.Equal(t, 15000, stat.Quota)
	require.Equal(t, 1500, stat.Tpm)
}
