package controller

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestGetAllChannelsTagModeIncludesUntaggedGroupAndPaginatesByGroup(t *testing.T) {
	db := setupModelListControllerTestDB(t)

	claudeTag := "claude"
	gptTag := "gpt"
	emptyTag := ""
	spaceTag := "   "

	require.NoError(t, db.Create(&[]model.Channel{
		{Id: 101, Name: "claude-a", Type: 14, Status: common.ChannelStatusEnabled, Key: "k1", Models: "claude-3-7", Group: "default", Tag: &claudeTag},
		{Id: 102, Name: "claude-b", Type: 14, Status: common.ChannelStatusManuallyDisabled, Key: "k2", Models: "claude-3-7", Group: "default", Tag: &claudeTag},
		{Id: 103, Name: "gpt-a", Type: 1, Status: common.ChannelStatusEnabled, Key: "k3", Models: "gpt-4o", Group: "default", Tag: &gptTag},
		{Id: 104, Name: "untagged-nil", Type: 1, Status: common.ChannelStatusEnabled, Key: "k4", Models: "gpt-4o", Group: "default", Tag: nil},
		{Id: 105, Name: "untagged-empty", Type: 24, Status: common.ChannelStatusEnabled, Key: "k5", Models: "gemini-2.5", Group: "default", Tag: &emptyTag},
		{Id: 106, Name: "untagged-space", Type: 24, Status: common.ChannelStatusManuallyDisabled, Key: "k6", Models: "gemini-2.5", Group: "default", Tag: &spaceTag},
	}).Error)

	fetch := func(query string) (int, []int) {
		recorder := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(recorder)
		ctx.Request = httptest.NewRequest(http.MethodGet, "/api/channel?"+query, nil)
		GetAllChannels(ctx)

		var payload struct {
			Success bool `json:"success"`
			Data    struct {
				Total int             `json:"total"`
				Items []model.Channel `json:"items"`
			} `json:"data"`
		}
		require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &payload))
		require.True(t, payload.Success, recorder.Body.String())

		ids := make([]int, 0, len(payload.Data.Items))
		for _, item := range payload.Data.Items {
			ids = append(ids, item.Id)
		}
		return payload.Data.Total, ids
	}

	t.Run("first page contains named tag groups without truncating children", func(t *testing.T) {
		total, ids := fetch("tag_mode=true&p=1&page_size=2")
		assert.Equal(t, 3, total)
		assert.Equal(t, []int{101, 102, 103}, ids)
	})

	t.Run("second page returns untagged group containing nil empty and whitespace tags", func(t *testing.T) {
		total, ids := fetch("tag_mode=true&p=2&page_size=2")
		assert.Equal(t, 3, total)
		assert.ElementsMatch(t, []int{104, 105, 106}, ids)
	})

	t.Run("status filter updates untagged membership and total", func(t *testing.T) {
		total, ids := fetch("tag_mode=true&status=disabled&p=1&page_size=10")
		assert.Equal(t, 2, total)
		assert.ElementsMatch(t, []int{102, 106}, ids)
	})

	t.Run("type filter with only untagged channels still returns untagged group", func(t *testing.T) {
		total, ids := fetch("tag_mode=true&type=24&p=1&page_size=10")
		assert.Equal(t, 1, total)
		assert.ElementsMatch(t, []int{105, 106}, ids)
	})
}

func TestSearchChannelsTagModeMatchesTagsAndUntaggedAndPaginatesByGroup(t *testing.T) {
	db := setupModelListControllerTestDB(t)

	claudeTag := "claude"
	gptTag := "gpt"
	emptyTag := ""

	require.NoError(t, db.Create(&[]model.Channel{
		{Id: 201, Name: "relay-1", Type: 14, Status: common.ChannelStatusEnabled, Key: "k1", Models: "claude-sonnet", Group: "default", Tag: &claudeTag},
		{Id: 202, Name: "relay-2", Type: 14, Status: common.ChannelStatusEnabled, Key: "k2", Models: "claude-opus", Group: "default", Tag: &claudeTag},
		{Id: 203, Name: "relay-3", Type: 1, Status: common.ChannelStatusEnabled, Key: "k3", Models: "gpt-4o", Group: "default", Tag: &gptTag},
		{Id: 204, Name: "relay-4", Type: 1, Status: common.ChannelStatusEnabled, Key: "k4", Models: "gpt-4o", Group: "default", Tag: &gptTag},
		{Id: 205, Name: "relay-5", Type: 1, Status: common.ChannelStatusEnabled, Key: "k5", Models: "gpt-4o", Group: "default", Tag: nil},
		{Id: 206, Name: "relay-6", Type: 1, Status: common.ChannelStatusEnabled, Key: "k6", Models: "claude-sonnet", Group: "default", Tag: &emptyTag},
	}).Error)

	search := func(query string) (int, []int) {
		recorder := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(recorder)
		ctx.Request = httptest.NewRequest(http.MethodGet, "/api/channel/search?"+query, nil)
		SearchChannels(ctx)

		var payload struct {
			Success bool `json:"success"`
			Data    struct {
				Total int             `json:"total"`
				Items []model.Channel `json:"items"`
			} `json:"data"`
		}
		require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &payload))
		require.True(t, payload.Success, recorder.Body.String())

		ids := make([]int, 0, len(payload.Data.Items))
		for _, item := range payload.Data.Items {
			ids = append(ids, item.Id)
		}
		return payload.Data.Total, ids
	}

	t.Run("keyword matches tag name directly", func(t *testing.T) {
		total, ids := search("tag_mode=true&keyword=claude&p=1&page_size=10")
		assert.Equal(t, 1, total)
		assert.ElementsMatch(t, []int{201, 202}, ids)
	})

	t.Run("model search returns matching tagged and untagged channels grouped by tag", func(t *testing.T) {
		total, ids := search("tag_mode=true&model=claude-sonnet&p=1&page_size=10")
		assert.Equal(t, 2, total)
		assert.Equal(t, []int{201, 206}, ids)
	})

	t.Run("search paginates by tag group count rather than channel row count", func(t *testing.T) {
		total, page1IDs := search("tag_mode=true&keyword=relay&p=1&page_size=1")
		assert.Equal(t, 3, total)
		assert.ElementsMatch(t, []int{201, 202}, page1IDs)

		total2, page3IDs := search("tag_mode=true&keyword=relay&p=3&page_size=1")
		assert.Equal(t, 3, total2)
		assert.ElementsMatch(t, []int{205, 206}, page3IDs)
	})
}
