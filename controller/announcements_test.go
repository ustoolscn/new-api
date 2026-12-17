package controller

import (
	"bytes"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/console_setting"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestAnnouncementRetentionOnSave(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.Option{}, &model.Log{}, &model.User{}))
	oldDB, oldLogs, options, redis := model.DB, model.LOG_DB, common.OptionMap, common.RedisEnabled
	settings := console_setting.GetConsoleSetting()
	original := settings.Announcements
	model.DB, model.LOG_DB, common.OptionMap, common.RedisEnabled = db, db, map[string]string{}, false
	settings.Announcements = ""
	t.Cleanup(func() {
		model.DB, model.LOG_DB, common.OptionMap, common.RedisEnabled = oldDB, oldLogs, options, redis
		settings.Announcements = original
	})
	const key = "console_setting.announcements"
	type announcement struct {
		ID      int    `json:"id"`
		Content string `json:"content"`
		Extra   string `json:"extra"`
		Date    string `json:"publishDate"`
	}
	var items []announcement
	save := func(success bool) []int {
		raw, err := common.Marshal(items)
		require.NoError(t, err)
		payload, err := common.Marshal(OptionUpdateRequest{Key: key, Value: string(raw)})
		require.NoError(t, err)
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Request = httptest.NewRequest("PUT", "/api/option/", bytes.NewReader(payload))
		UpdateOption(c)
		var response struct {
			Success bool
			Message string
		}
		require.NoError(t, common.Unmarshal(w.Body.Bytes(), &response))
		require.Equal(t, success, response.Success, response.Message)
		var saved model.Option
		require.NoError(t, db.First(&saved, &model.Option{Key: key}).Error)
		require.Equal(t, saved.Value, settings.Announcements)
		var kept []announcement
		require.NoError(t, common.UnmarshalJsonStr(saved.Value, &kept))
		var ids []int
		for _, item := range kept {
			ids = append(ids, item.ID)
		}
		return ids
	}
	makeItem := func(id int) announcement {
		return announcement{id, "公告", "", time.Unix(int64(id), 0).UTC().Format(time.RFC3339)}
	}
	for id := 100; id >= 1; id-- {
		items = append(items, makeItem(id))
	}
	require.Len(t, save(true), 100)
	items = append(items, makeItem(101))
	items[100].Content = strings.Repeat("新", 500)
	items[100].Extra = strings.Repeat("好", 100)
	ids := save(true)
	require.Len(t, ids, 100)
	require.NotContains(t, ids, 1)
	require.Contains(t, ids, 101)
	items = append(items[:99], items[100])
	items = append(items, makeItem(102), makeItem(103))
	items[100].Date = items[101].Date
	items[101].Content = strings.Repeat("新", 501)
	require.Equal(t, ids, save(false))
	items[101].Content = "新公告"
	ids = save(true)
	require.Len(t, ids, 100)
	require.NotContains(t, ids, 2)
	require.NotContains(t, ids, 3)
	require.Contains(t, ids, 102)
	require.Contains(t, ids, 103)
}
