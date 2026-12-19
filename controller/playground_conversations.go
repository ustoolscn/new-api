package controller

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
)

// Playground message & conversation DTOs mirror web/default/src/features/playground/types.ts
// so client and server share one lossless representation.

type PlaygroundMediaSkillSelection struct {
	Group string `json:"group"`
	Model string `json:"model"`
}

type PlaygroundSkillsConfig struct {
	Image     *PlaygroundMediaSkillSelection `json:"image,omitempty"`
	Video     *PlaygroundMediaSkillSelection `json:"video,omitempty"`
	WebSearch bool                           `json:"webSearch,omitempty"`
}

type PlaygroundGeneratedImage struct {
	URL           string `json:"url"`
	RevisedPrompt string `json:"revisedPrompt,omitempty"`
}

type PlaygroundMediaItem struct {
	ID        string   `json:"id"`
	Kind      string   `json:"kind"`
	Model     string   `json:"model"`
	Group     string   `json:"group"`
	Prompt    string   `json:"prompt"`
	Status    string   `json:"status"`
	TaskID    string   `json:"taskId,omitempty"`
	Progress  any      `json:"progress,omitempty"`
	Outputs   []string `json:"outputs"`
	Error     string   `json:"error,omitempty"`
	Seconds   int      `json:"seconds,omitempty"`
	Size      string   `json:"size,omitempty"`
	CreatedAt int64    `json:"createdAt"`
	ElapsedMs *int64   `json:"elapsedMs,omitempty"`
}

type PlaygroundWebSearchCall struct {
	ID       string `json:"id"`
	Query    string `json:"query"`
	Status   string `json:"status"`
	Provider string `json:"provider,omitempty"`
	Error    string `json:"error,omitempty"`
}

type PlaygroundWebSearchCitation struct {
	Title   string `json:"title"`
	URL     string `json:"url"`
	Snippet string `json:"snippet,omitempty"`
	Domain  string `json:"domain,omitempty"`
}

type PlaygroundWebSearchTrace struct {
	Calls     []PlaygroundWebSearchCall     `json:"calls"`
	Citations []PlaygroundWebSearchCitation `json:"citations"`
}

type PlaygroundMessageVersion struct {
	ID      string `json:"id"`
	Content string `json:"content"`
}

type PlaygroundMessageReasoning struct {
	Content     string `json:"content"`
	Duration    int64  `json:"duration"`
	StartedAt   *int64 `json:"startedAt,omitempty"`
	CompletedAt *int64 `json:"completedAt,omitempty"`
	DurationMs  *int64 `json:"durationMs,omitempty"`
}

type PlaygroundMessageSource struct {
	Href  string `json:"href"`
	Title string `json:"title"`
}

type PlaygroundMessage struct {
	Key                  string                      `json:"key"`
	From                 string                      `json:"from"`
	Versions             []PlaygroundMessageVersion  `json:"versions"`
	Model                string                      `json:"model,omitempty"`
	ImageUrls            []string                    `json:"imageUrls,omitempty"`
	GeneratedImages      []PlaygroundGeneratedImage  `json:"generatedImages,omitempty"`
	MediaItems           []PlaygroundMediaItem       `json:"mediaItems,omitempty"`
	WebSearch            *PlaygroundWebSearchTrace   `json:"webSearch,omitempty"`
	ActiveToolHint       string                      `json:"activeToolHint,omitempty"`
	IsCompactionSummary  bool                        `json:"isCompactionSummary,omitempty"`
	CreatedAt            *int64                      `json:"createdAt,omitempty"`
	StartedAt            *int64                      `json:"startedAt,omitempty"`
	CompletedAt          *int64                      `json:"completedAt,omitempty"`
	DurationMs           *int64                      `json:"durationMs,omitempty"`
	Sources              []PlaygroundMessageSource   `json:"sources,omitempty"`
	Reasoning            *PlaygroundMessageReasoning `json:"reasoning,omitempty"`
	IsReasoningStreaming *bool                       `json:"isReasoningStreaming,omitempty"`
	IsReasoningComplete  *bool                       `json:"isReasoningComplete,omitempty"`
	IsContentComplete    *bool                       `json:"isContentComplete,omitempty"`
	Status               string                      `json:"status,omitempty"`
	ErrorCode            *string                     `json:"errorCode,omitempty"`
}

type PlaygroundConversationDTO struct {
	ID              string                  `json:"id"`
	Title           string                  `json:"title"`
	Group           string                  `json:"group"`
	Model           string                  `json:"model"`
	SystemPrompt    string                  `json:"systemPrompt,omitempty"`
	ReasoningEffort string                  `json:"reasoningEffort,omitempty"`
	Skills          *PlaygroundSkillsConfig `json:"skills,omitempty"`
	Pinned          bool                    `json:"pinned,omitempty"`
	MessageCount    int                     `json:"messageCount"`
	ActiveRunID     string                  `json:"activeRunId,omitempty"`
	RunStatus       string                  `json:"runStatus,omitempty"`
	CreatedAt       int64                   `json:"createdAt"`
	UpdatedAt       int64                   `json:"updatedAt"`
	Messages        []PlaygroundMessage     `json:"messages,omitempty"`
}

type PlaygroundConversationUpdateRequest struct {
	Title           *string                 `json:"title,omitempty"`
	Group           *string                 `json:"group,omitempty"`
	Model           *string                 `json:"model,omitempty"`
	SystemPrompt    *string                 `json:"systemPrompt,omitempty"`
	ReasoningEffort *string                 `json:"reasoningEffort,omitempty"`
	Skills          *PlaygroundSkillsConfig `json:"skills,omitempty"`
	Pinned          *bool                   `json:"pinned,omitempty"`
	Messages        *[]PlaygroundMessage    `json:"messages,omitempty"`
}

type PlaygroundConversationImportRequest struct {
	Conversations []PlaygroundConversationDTO `json:"conversations"`
}

type PlaygroundRunStartRequest struct {
	Title               string                  `json:"title,omitempty"`
	Group               string                  `json:"group"`
	Model               string                  `json:"model"`
	SystemPrompt        string                  `json:"systemPrompt,omitempty"`
	ReasoningEffort     string                  `json:"reasoningEffort,omitempty"`
	Skills              *PlaygroundSkillsConfig `json:"skills,omitempty"`
	Pinned              bool                    `json:"pinned,omitempty"`
	Stream              *bool                   `json:"stream,omitempty"`
	Messages            []PlaygroundMessage     `json:"messages"`
	AssistantMessageKey string                  `json:"assistantMessageKey"`
}

func rejectPlaygroundAccessToken(c *gin.Context) bool {
	if c.GetBool("use_access_token") {
		c.JSON(http.StatusForbidden, gin.H{
			"success": false,
			"message": "暂不支持使用 access token",
		})
		return true
	}
	return false
}

func sanitizeConversationID(raw string) string {
	id := strings.TrimSpace(raw)
	if id == "" || len(id) > 64 {
		return ""
	}
	for _, r := range id {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			continue
		}
		return ""
	}
	return id
}

func truncateRunes(s string, maxRunes int) string {
	s = strings.TrimSpace(s)
	if maxRunes <= 0 || utf8.RuneCountInString(s) <= maxRunes {
		return s
	}
	runes := []rune(s)
	return string(runes[:maxRunes])
}

func decodeSkillsJSON(raw string) *PlaygroundSkillsConfig {
	raw = strings.TrimSpace(raw)
	if raw == "" || raw == "null" || raw == "{}" {
		return nil
	}
	var skills PlaygroundSkillsConfig
	if err := common.Unmarshal([]byte(raw), &skills); err != nil {
		return nil
	}
	return &skills
}

func encodeSkillsJSON(skills *PlaygroundSkillsConfig) string {
	if skills == nil {
		return ""
	}
	b, err := common.Marshal(skills)
	if err != nil {
		return ""
	}
	return string(b)
}

func decodeMessagesJSON(raw string) []PlaygroundMessage {
	raw = strings.TrimSpace(raw)
	if raw == "" || raw == "null" {
		return []PlaygroundMessage{}
	}
	var msgs []PlaygroundMessage
	if err := common.Unmarshal([]byte(raw), &msgs); err != nil {
		return []PlaygroundMessage{}
	}
	if msgs == nil {
		return []PlaygroundMessage{}
	}
	return msgs
}

func encodeMessagesJSON(msgs []PlaygroundMessage) string {
	if msgs == nil {
		msgs = []PlaygroundMessage{}
	}
	b, err := common.Marshal(msgs)
	if err != nil {
		return "[]"
	}
	return string(b)
}

func derivePlaygroundTitle(messages []PlaygroundMessage) string {
	for _, m := range messages {
		if m.From != "user" {
			continue
		}
		text := strings.TrimSpace(getPlaygroundMessageContent(&m))
		if text != "" {
			collapsed := strings.Join(strings.Fields(text), " ")
			if utf8.RuneCountInString(collapsed) > 36 {
				runes := []rune(collapsed)
				return string(runes[:36]) + "…"
			}
			return collapsed
		}
		if len(m.ImageUrls) > 0 {
			return "Image chat"
		}
	}
	return ""
}

func toConversationDTO(row *model.PlaygroundConversation, includeMessages bool) PlaygroundConversationDTO {
	dto := PlaygroundConversationDTO{
		ID:              row.Id,
		Title:           row.Title,
		Group:           row.GroupName,
		Model:           row.Model,
		SystemPrompt:    row.SystemPrompt,
		ReasoningEffort: row.ReasoningEffort,
		Skills:          decodeSkillsJSON(row.SkillsJSON),
		Pinned:          row.Pinned,
		MessageCount:    row.MessageCount,
		ActiveRunID:     row.ActiveRunId,
		RunStatus:       row.RunStatus,
		CreatedAt:       row.CreatedAt,
		UpdatedAt:       row.UpdatedAt,
	}
	if includeMessages {
		dto.Messages = decodeMessagesJSON(row.MessagesJSON)
		dto.MessageCount = len(dto.Messages)
	}
	return dto
}

// syncConversationPendingVideoTasks refreshes any queued/generating video media
// items from the local tasks table so reopening a closed tab shows ready videos immediately.
func syncConversationPendingVideoTasks(userID int, conv *model.PlaygroundConversation, messages []PlaygroundMessage) bool {
	if model.DB == nil || len(messages) == 0 {
		return false
	}
	changed := false
	for mi := range messages {
		for ii := range messages[mi].MediaItems {
			item := &messages[mi].MediaItems[ii]
			if item.Kind != "video" || item.TaskID == "" {
				continue
			}
			if item.Status != "queued" && item.Status != "generating" {
				continue
			}
			task, exists, err := model.GetByTaskId(userID, item.TaskID)
			if err != nil || !exists || task == nil {
				continue
			}
			nextStatus := normalizePlaygroundVideoStatus(task.Status.ToVideoStatus())
			nextProgress := strings.TrimSpace(task.Progress)
			var nextURL string
			if nextStatus == "completed" {
				if resultURL := strings.TrimSpace(task.GetResultURL()); resultURL != "" {
					nextURL = resultURL
				} else {
					nextURL = fmt.Sprintf("/pg/videos/%s/content", url.PathEscape(item.TaskID))
				}
			}
			nextErr := strings.TrimSpace(task.FailReason)
			if nextStatus != item.Status || (nextProgress != "" && fmt.Sprint(item.Progress) != nextProgress) || (nextURL != "" && (len(item.Outputs) == 0 || item.Outputs[0] != nextURL)) || (nextErr != "" && item.Error != nextErr) {
				item.Status = nextStatus
				if nextProgress != "" {
					item.Progress = nextProgress
				}
				if nextURL != "" {
					item.Outputs = []string{nextURL}
				}
				if nextErr != "" {
					item.Error = nextErr
				}
				if nextStatus == "completed" && item.ElapsedMs == nil && item.CreatedAt > 0 {
					elapsed := time.Now().UnixMilli() - item.CreatedAt
					if elapsed < 0 {
						elapsed = 0
					}
					item.ElapsedMs = &elapsed
				}
				changed = true
			}
		}
	}
	if changed && conv != nil {
		encoded := encodeMessagesJSON(messages)
		_ = model.UpdatePlaygroundConversationFields(userID, conv.Id, map[string]any{
			"messages_json": encoded,
			"message_count": len(messages),
		})
	}
	return changed
}

// ListPlaygroundConversations handles GET /pg/conversations.
func ListPlaygroundConversations(c *gin.Context) {
	if rejectPlaygroundAccessToken(c) {
		return
	}
	userID := c.GetInt("id")
	rows, err := model.ListPlaygroundConversations(userID, model.MaxPlaygroundConversationsPerUser)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": err.Error()})
		return
	}
	items := make([]PlaygroundConversationDTO, 0, len(rows))
	for i := range rows {
		dto := toConversationDTO(&rows[i], false)
		// Merge live in-memory run status if this node owns an active run.
		if liveRun := defaultPlaygroundRunManager.getActiveRunByConversation(userID, dto.ID); liveRun != nil {
			liveRun.mu.Lock()
			dto.ActiveRunID = liveRun.runID
			dto.RunStatus = liveRun.status
			dto.MessageCount = len(liveRun.messages)
			liveRun.mu.Unlock()
		}
		items = append(items, dto)
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data":    items,
	})
}

// GetPlaygroundConversation handles GET /pg/conversations/:id.
func GetPlaygroundConversation(c *gin.Context) {
	if rejectPlaygroundAccessToken(c) {
		return
	}
	userID := c.GetInt("id")
	convID := sanitizeConversationID(c.Param("id"))
	if convID == "" {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "invalid conversation id"})
		return
	}
	row, err := model.GetPlaygroundConversation(userID, convID)
	if errors.Is(err, model.ErrPlaygroundConversationNotFound) {
		c.JSON(http.StatusNotFound, gin.H{"success": false, "message": "conversation not found"})
		return
	}
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": err.Error()})
		return
	}
	dto := toConversationDTO(row, true)
	if liveRun := defaultPlaygroundRunManager.getActiveRunByConversation(userID, convID); liveRun != nil {
		liveRun.mu.Lock()
		dto.Messages = clonePlaygroundMessages(liveRun.messages)
		dto.MessageCount = len(dto.Messages)
		dto.ActiveRunID = liveRun.runID
		dto.RunStatus = liveRun.status
		liveRun.mu.Unlock()
	} else {
		syncConversationPendingVideoTasks(userID, row, dto.Messages)
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data":    dto,
	})
}

// CreatePlaygroundConversation handles POST /pg/conversations.
func CreatePlaygroundConversation(c *gin.Context) {
	if rejectPlaygroundAccessToken(c) {
		return
	}
	userID := c.GetInt("id")
	var req PlaygroundConversationDTO
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "invalid conversation payload"})
		return
	}
	convID := sanitizeConversationID(req.ID)
	if convID == "" {
		convID = "pg_" + common.GetRandomString(14)
	}
	now := time.Now().UnixMilli()
	createdAt := req.CreatedAt
	if createdAt <= 0 {
		createdAt = now
	}
	updatedAt := req.UpdatedAt
	if updatedAt <= 0 {
		updatedAt = now
	}
	title := truncateRunes(req.Title, 200)
	if title == "" {
		title = derivePlaygroundTitle(req.Messages)
	}
	msgs := req.Messages
	if msgs == nil {
		msgs = []PlaygroundMessage{}
	}
	row := &model.PlaygroundConversation{
		Id:              convID,
		UserId:          userID,
		Title:           title,
		GroupName:       truncateRunes(req.Group, 120),
		Model:           truncateRunes(req.Model, 240),
		SystemPrompt:    req.SystemPrompt,
		ReasoningEffort: truncateRunes(req.ReasoningEffort, 32),
		SkillsJSON:      encodeSkillsJSON(req.Skills),
		Pinned:          req.Pinned,
		MessagesJSON:    encodeMessagesJSON(msgs),
		MessageCount:    len(msgs),
		CreatedAt:       createdAt,
		UpdatedAt:       updatedAt,
	}
	if err := model.UpsertPlaygroundConversation(row); err != nil {
		status := http.StatusInternalServerError
		if errors.Is(err, model.ErrPlaygroundConversationConflict) {
			status = http.StatusConflict
		}
		c.JSON(status, gin.H{"success": false, "message": err.Error()})
		return
	}
	model.TrimUserPlaygroundConversations(userID, model.MaxPlaygroundConversationsPerUser)
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data":    toConversationDTO(row, true),
	})
}

// ImportPlaygroundConversations handles POST /pg/conversations/import for one-time
// migration from browser localStorage into persistent server storage.
func ImportPlaygroundConversations(c *gin.Context) {
	if rejectPlaygroundAccessToken(c) {
		return
	}
	userID := c.GetInt("id")
	var req PlaygroundConversationImportRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "invalid import payload"})
		return
	}
	imported := 0
	now := time.Now().UnixMilli()
	for idx, item := range req.Conversations {
		if idx >= model.MaxPlaygroundConversationsPerUser {
			break
		}
		convID := sanitizeConversationID(item.ID)
		if convID == "" {
			convID = "pg_" + common.GetRandomString(14)
		}
		// Skip if already owned by this user or another user.
		if _, err := model.GetPlaygroundConversation(userID, convID); err == nil {
			continue
		}
		createdAt := item.CreatedAt
		if createdAt <= 0 {
			createdAt = now
		}
		updatedAt := item.UpdatedAt
		if updatedAt <= 0 {
			updatedAt = createdAt
		}
		msgs := item.Messages
		if msgs == nil {
			msgs = []PlaygroundMessage{}
		}
		title := truncateRunes(item.Title, 200)
		if title == "" {
			title = derivePlaygroundTitle(msgs)
		}
		row := &model.PlaygroundConversation{
			Id:              convID,
			UserId:          userID,
			Title:           title,
			GroupName:       truncateRunes(item.Group, 120),
			Model:           truncateRunes(item.Model, 240),
			SystemPrompt:    item.SystemPrompt,
			ReasoningEffort: truncateRunes(item.ReasoningEffort, 32),
			SkillsJSON:      encodeSkillsJSON(item.Skills),
			Pinned:          item.Pinned,
			MessagesJSON:    encodeMessagesJSON(msgs),
			MessageCount:    len(msgs),
			CreatedAt:       createdAt,
			UpdatedAt:       updatedAt,
		}
		if err := model.UpsertPlaygroundConversation(row); err == nil {
			imported++
		}
	}
	model.TrimUserPlaygroundConversations(userID, model.MaxPlaygroundConversationsPerUser)
	rows, err := model.ListPlaygroundConversations(userID, model.MaxPlaygroundConversationsPerUser)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": err.Error()})
		return
	}
	items := make([]PlaygroundConversationDTO, 0, len(rows))
	for i := range rows {
		items = append(items, toConversationDTO(&rows[i], false))
	}
	c.JSON(http.StatusOK, gin.H{
		"success":  true,
		"imported": imported,
		"data":     items,
	})
}

// UpdatePlaygroundConversation handles PUT /pg/conversations/:id.
func UpdatePlaygroundConversation(c *gin.Context) {
	if rejectPlaygroundAccessToken(c) {
		return
	}
	userID := c.GetInt("id")
	convID := sanitizeConversationID(c.Param("id"))
	if convID == "" {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "invalid conversation id"})
		return
	}
	var req PlaygroundConversationUpdateRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "invalid update payload"})
		return
	}

	updates := map[string]any{}
	if req.Title != nil {
		updates["title"] = truncateRunes(*req.Title, 200)
	}
	if req.Group != nil {
		updates["group_name"] = truncateRunes(*req.Group, 120)
	}
	if req.Model != nil {
		updates["model"] = truncateRunes(*req.Model, 240)
	}
	if req.SystemPrompt != nil {
		updates["system_prompt"] = *req.SystemPrompt
	}
	if req.ReasoningEffort != nil {
		updates["reasoning_effort"] = truncateRunes(*req.ReasoningEffort, 32)
	}
	if req.Skills != nil {
		updates["skills_json"] = encodeSkillsJSON(req.Skills)
	}
	if req.Pinned != nil {
		updates["pinned"] = *req.Pinned
	}
	if req.Messages != nil {
		// Prevent client edits from clobbering an actively streaming background run.
		if liveRun := defaultPlaygroundRunManager.getActiveRunByConversation(userID, convID); liveRun != nil && liveRun.isRunning() {
			c.JSON(http.StatusConflict, gin.H{"success": false, "message": "conversation has an active generation in progress"})
			return
		}
		msgs := *req.Messages
		if msgs == nil {
			msgs = []PlaygroundMessage{}
		}
		updates["messages_json"] = encodeMessagesJSON(msgs)
		updates["message_count"] = len(msgs)
		updates["updated_at"] = time.Now().UnixMilli()
	}

	if err := model.UpdatePlaygroundConversationFields(userID, convID, updates); err != nil {
		if errors.Is(err, model.ErrPlaygroundConversationNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"success": false, "message": "conversation not found"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": err.Error()})
		return
	}
	row, err := model.GetPlaygroundConversation(userID, convID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data":    toConversationDTO(row, req.Messages != nil),
	})
}

// DeletePlaygroundConversation handles DELETE /pg/conversations/:id.
func DeletePlaygroundConversation(c *gin.Context) {
	if rejectPlaygroundAccessToken(c) {
		return
	}
	userID := c.GetInt("id")
	convID := sanitizeConversationID(c.Param("id"))
	if convID == "" {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "invalid conversation id"})
		return
	}
	// Cancel any in-flight background run for this conversation first.
	defaultPlaygroundRunManager.stopByConversation(userID, convID)
	if err := model.DeletePlaygroundConversation(userID, convID); err != nil {
		if errors.Is(err, model.ErrPlaygroundConversationNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"success": false, "message": "conversation not found"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true})
}

// StartPlaygroundRun handles POST /pg/conversations/:id/runs.
// It persists the conversation and launches a detached server-side background
// goroutine that continues running even if the user switches chats or closes the browser tab.
func StartPlaygroundRun(c *gin.Context) {
	if rejectPlaygroundAccessToken(c) {
		return
	}
	userID := c.GetInt("id")
	convID := sanitizeConversationID(c.Param("id"))
	if convID == "" {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "invalid conversation id"})
		return
	}

	var req PlaygroundRunStartRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "invalid run request"})
		return
	}
	req.Model = strings.TrimSpace(req.Model)
	if req.Model == "" {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "model is required"})
		return
	}
	if len(req.Messages) == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "messages are required"})
		return
	}

	// Ensure a target loading assistant message exists at the end.
	now := time.Now().UnixMilli()
	assistantKey := strings.TrimSpace(req.AssistantMessageKey)
	assistantIdx := -1
	if assistantKey != "" {
		for i := len(req.Messages) - 1; i >= 0; i-- {
			if req.Messages[i].Key == assistantKey && req.Messages[i].From == "assistant" {
				assistantIdx = i
				break
			}
		}
	}
	if assistantIdx == -1 {
		for i := len(req.Messages) - 1; i >= 0; i-- {
			if req.Messages[i].From == "assistant" && (req.Messages[i].Status == "loading" || req.Messages[i].Status == "streaming") {
				assistantIdx = i
				assistantKey = req.Messages[i].Key
				break
			}
		}
	}
	if assistantIdx == -1 {
		if assistantKey == "" {
			assistantKey = "msg_" + common.GetRandomString(12)
		}
		falseVal := false
		req.Messages = append(req.Messages, PlaygroundMessage{
			Key:                  assistantKey,
			From:                 "assistant",
			Model:                req.Model,
			Versions:             []PlaygroundMessageVersion{{ID: "ver_" + common.GetRandomString(10), Content: ""}},
			CreatedAt:            &now,
			StartedAt:            &now,
			IsReasoningComplete:  &falseVal,
			IsContentComplete:    &falseVal,
			IsReasoningStreaming: &falseVal,
			Status:               "loading",
		})
		assistantIdx = len(req.Messages) - 1
	} else {
		msg := &req.Messages[assistantIdx]
		if msg.Model == "" {
			msg.Model = req.Model
		}
		if len(msg.Versions) == 0 {
			msg.Versions = []PlaygroundMessageVersion{{ID: "ver_" + common.GetRandomString(10), Content: ""}}
		}
		if msg.StartedAt == nil {
			msg.StartedAt = &now
		}
		if msg.CreatedAt == nil {
			msg.CreatedAt = &now
		}
		msg.Status = "loading"
	}

	// Prevent two simultaneous runs on the same conversation.
	if existing := defaultPlaygroundRunManager.getActiveRunByConversation(userID, convID); existing != nil && existing.isRunning() {
		c.JSON(http.StatusConflict, gin.H{
			"success": false,
			"message": "A response is already generating for this conversation",
			"data": gin.H{
				"runId":          existing.runID,
				"conversationId": convID,
				"status":         existing.getStatus(),
			},
		})
		return
	}

	runID := "pgrun_" + common.GetRandomString(16)
	title := truncateRunes(req.Title, 200)
	if title == "" {
		title = derivePlaygroundTitle(req.Messages)
	}

	// Preserve existing pinned/createdAt/title if conversation already exists.
	existingConv, existingErr := model.GetPlaygroundConversation(userID, convID)
	createdAt := now
	pinned := req.Pinned
	if existingErr == nil && existingConv != nil {
		createdAt = existingConv.CreatedAt
		if strings.TrimSpace(existingConv.Title) != "" && strings.TrimSpace(req.Title) == "" {
			title = existingConv.Title
		}
		pinned = existingConv.Pinned
	} else if existingErr != nil && !errors.Is(existingErr, model.ErrPlaygroundConversationNotFound) {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": existingErr.Error()})
		return
	}

	convRow := &model.PlaygroundConversation{
		Id:              convID,
		UserId:          userID,
		Title:           title,
		GroupName:       truncateRunes(req.Group, 120),
		Model:           truncateRunes(req.Model, 240),
		SystemPrompt:    req.SystemPrompt,
		ReasoningEffort: truncateRunes(req.ReasoningEffort, 32),
		SkillsJSON:      encodeSkillsJSON(req.Skills),
		Pinned:          pinned,
		MessagesJSON:    encodeMessagesJSON(req.Messages),
		MessageCount:    len(req.Messages),
		ActiveRunId:     runID,
		RunStatus:       model.PlaygroundRunStatusRunning,
		CreatedAt:       createdAt,
		UpdatedAt:       now,
	}
	if err := model.UpsertPlaygroundConversation(convRow); err != nil {
		status := http.StatusInternalServerError
		if errors.Is(err, model.ErrPlaygroundConversationConflict) {
			status = http.StatusConflict
		}
		c.JSON(status, gin.H{"success": false, "message": err.Error()})
		return
	}
	model.TrimUserPlaygroundConversations(userID, model.MaxPlaygroundConversationsPerUser)

	runRow := &model.PlaygroundRun{
		Id:                  runID,
		ConversationId:      convID,
		UserId:              userID,
		AssistantMessageKey: assistantKey,
		Status:              model.PlaygroundRunStatusRunning,
		Model:               convRow.Model,
		GroupName:           convRow.GroupName,
		CreatedAt:           now,
		StartedAt:           now,
		UpdatedAt:           now,
	}
	if err := model.CreatePlaygroundRun(runRow); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": err.Error()})
		return
	}

	streamEnabled := true
	if req.Stream != nil {
		streamEnabled = *req.Stream
	}

	authSnap := playgroundAuthSnapshot{
		UserID:         userID,
		Username:       c.GetString("username"),
		Role:           c.GetInt("role"),
		UserGroup:      c.GetString("user_group"),
		ClientIP:       c.ClientIP(),
		AcceptLanguage: c.GetHeader("Accept-Language"),
		RequestID:      c.GetString(common.RequestIdKey),
	}
	if authSnap.UserGroup == "" {
		authSnap.UserGroup = c.GetString("group")
	}

	defaultPlaygroundRunManager.startRun(playgroundRunSpec{
		RunID:               runID,
		ConversationID:      convID,
		AssistantMessageKey: assistantKey,
		Model:               convRow.Model,
		Group:               convRow.GroupName,
		SystemPrompt:        req.SystemPrompt,
		ReasoningEffort:     convRow.ReasoningEffort,
		Skills:              req.Skills,
		Stream:              streamEnabled,
		Messages:            clonePlaygroundMessages(req.Messages),
		Auth:                authSnap,
	})

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data": gin.H{
			"runId":               runID,
			"conversationId":      convID,
			"assistantMessageKey": assistantKey,
			"status":              model.PlaygroundRunStatusRunning,
			"conversation":        toConversationDTO(convRow, true),
		},
	})
}

// StopPlaygroundRun handles POST /pg/conversations/:id/runs/:run_id/stop.
// It explicitly cancels only the requested conversation's active run.
func StopPlaygroundRun(c *gin.Context) {
	if rejectPlaygroundAccessToken(c) {
		return
	}
	userID := c.GetInt("id")
	convID := sanitizeConversationID(c.Param("id"))
	runID := sanitizeConversationID(c.Param("run_id"))
	if convID == "" || runID == "" {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "invalid parameters"})
		return
	}

	stopped := defaultPlaygroundRunManager.stopRun(userID, convID, runID)
	if !stopped {
		// Handle multi-node or already-finished fallback cleanly.
		runRow, err := model.GetPlaygroundRun(userID, runID)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": err.Error()})
			return
		}
		if runRow == nil || runRow.ConversationId != convID {
			c.JSON(http.StatusNotFound, gin.H{"success": false, "message": "run not found"})
			return
		}
		if runRow.Status == model.PlaygroundRunStatusRunning {
			now := time.Now().UnixMilli()
			_ = model.UpdatePlaygroundRunStatus(runID, model.PlaygroundRunStatusCancelled, "", "", now, now)
			_ = model.UpdatePlaygroundConversationFields(userID, convID, map[string]any{
				"active_run_id": "",
				"run_status":    model.PlaygroundRunStatusCancelled,
			})
		}
	}

	var latestConv *PlaygroundConversationDTO
	if row, err := model.GetPlaygroundConversation(userID, convID); err == nil && row != nil {
		dto := toConversationDTO(row, true)
		latestConv = &dto
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data": gin.H{
			"runId":        runID,
			"status":       model.PlaygroundRunStatusCancelled,
			"conversation": latestConv,
		},
	})
}

// StreamPlaygroundRunEvents handles GET /pg/conversations/:id/runs/:run_id/events.
// Disconnecting from this SSE endpoint NEVER cancels the background run.
func StreamPlaygroundRunEvents(c *gin.Context) {
	if rejectPlaygroundAccessToken(c) {
		return
	}
	userID := c.GetInt("id")
	convID := sanitizeConversationID(c.Param("id"))
	runID := sanitizeConversationID(c.Param("run_id"))
	if convID == "" || runID == "" {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "invalid parameters"})
		return
	}

	c.Writer.Header().Set("Content-Type", "text/event-stream")
	c.Writer.Header().Set("Cache-Control", "no-cache, no-transform")
	c.Writer.Header().Set("Connection", "keep-alive")
	c.Writer.Header().Set("X-Accel-Buffering", "no")

	writeSSE := func(eventName string, payload any) bool {
		b, err := json.Marshal(payload)
		if err != nil {
			return false
		}
		if _, err := fmt.Fprintf(c.Writer, "event: %s\ndata: %s\n\n", eventName, string(b)); err != nil {
			return false
		}
		c.Writer.Flush()
		return true
	}

	// Fast path: the run lives in this node's memory.
	if snap, ch, unsub, ok := defaultPlaygroundRunManager.subscribe(userID, convID, runID); ok {
		defer unsub()
		if snap.Message != nil {
			if !writeSSE("message", gin.H{
				"runId":          runID,
				"conversationId": convID,
				"status":         snap.Status,
				"message":        snap.Message,
			}) {
				return
			}
		}
		if snap.Status != model.PlaygroundRunStatusRunning {
			writeSSE("done", gin.H{
				"runId":          runID,
				"conversationId": convID,
				"status":         snap.Status,
				"error":          snap.ErrorMessage,
				"errorCode":      snap.ErrorCode,
				"message":        snap.Message,
			})
			return
		}

		keepalive := time.NewTicker(15 * time.Second)
		defer keepalive.Stop()
		reqCtx := c.Request.Context()

		for {
			select {
			case <-reqCtx.Done():
				// Client closed tab or switched conversations — background run keeps going!
				return
			case <-keepalive.C:
				if _, err := fmt.Fprint(c.Writer, ": keepalive\n\n"); err != nil {
					return
				}
				c.Writer.Flush()
			case ev, open := <-ch:
				if !open {
					return
				}
				if !writeSSE(ev.Event, ev.Data) {
					return
				}
				if ev.Event == "done" {
					return
				}
			}
		}
	}

	// DB fallback: run completed earlier, or is executing on another node in a cluster.
	runRow, err := model.GetPlaygroundRun(userID, runID)
	if err != nil || runRow == nil || runRow.ConversationId != convID {
		writeSSE("done", gin.H{
			"runId":          runID,
			"conversationId": convID,
			"status":         model.PlaygroundRunStatusFailed,
			"error":          "run not found",
		})
		return
	}

	emitFromDB := func() (done bool, ok bool) {
		currentRun, rErr := model.GetPlaygroundRun(userID, runID)
		if rErr != nil || currentRun == nil {
			return true, false
		}
		convRow, cErr := model.GetPlaygroundConversation(userID, convID)
		if cErr != nil || convRow == nil {
			return true, false
		}
		msgs := decodeMessagesJSON(convRow.MessagesJSON)
		var targetMsg *PlaygroundMessage
		for i := len(msgs) - 1; i >= 0; i-- {
			if msgs[i].Key == currentRun.AssistantMessageKey {
				copyMsg := msgs[i]
				targetMsg = &copyMsg
				break
			}
		}
		if targetMsg != nil {
			if !writeSSE("message", gin.H{
				"runId":          runID,
				"conversationId": convID,
				"status":         currentRun.Status,
				"message":        targetMsg,
			}) {
				return true, false
			}
		}
		if currentRun.Status != model.PlaygroundRunStatusRunning {
			writeSSE("done", gin.H{
				"runId":          runID,
				"conversationId": convID,
				"status":         currentRun.Status,
				"error":          currentRun.ErrorMessage,
				"errorCode":      currentRun.ErrorCode,
				"message":        targetMsg,
			})
			return true, true
		}
		return false, true
	}

	if done, _ := emitFromDB(); done {
		return
	}

	pollTicker := time.NewTicker(1 * time.Second)
	defer pollTicker.Stop()
	keepalive := time.NewTicker(15 * time.Second)
	defer keepalive.Stop()
	reqCtx := c.Request.Context()

	for {
		select {
		case <-reqCtx.Done():
			return
		case <-keepalive.C:
			if _, err := fmt.Fprint(c.Writer, ": keepalive\n\n"); err != nil {
				return
			}
			c.Writer.Flush()
		case <-pollTicker.C:
			if done, _ := emitFromDB(); done {
				return
			}
		}
	}
}
