package model

import (
	"errors"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

const (
	PlaygroundRunStatusRunning   = "running"
	PlaygroundRunStatusCompleted = "completed"
	PlaygroundRunStatusFailed    = "failed"
	PlaygroundRunStatusCancelled = "cancelled"

	MaxPlaygroundConversationsPerUser = 100
)

var ErrPlaygroundConversationNotFound = errors.New("conversation not found")
var ErrPlaygroundConversationConflict = errors.New("conversation id conflict")

// PlaygroundConversation persists a user's web chat conversation on the server
// so multi-session switching, reloads, and closed-tab background runs stay in sync.
type PlaygroundConversation struct {
	Id              string `json:"id" gorm:"primaryKey;type:varchar(64)"`
	UserId          int    `json:"user_id" gorm:"not null;index:idx_pg_conv_user_updated,priority:1"`
	Title           string `json:"title" gorm:"type:varchar(255);default:''"`
	GroupName       string `json:"group" gorm:"column:group_name;type:varchar(128);default:''"`
	Model           string `json:"model" gorm:"type:varchar(255);default:''"`
	SystemPrompt    string `json:"system_prompt" gorm:"type:text"`
	ReasoningEffort string `json:"reasoning_effort" gorm:"type:varchar(32);default:''"`
	SkillsJSON      string `json:"-" gorm:"column:skills_json;type:text"`
	Pinned          bool   `json:"pinned" gorm:"default:false"`
	MessagesJSON    string `json:"-" gorm:"column:messages_json;type:text"`
	MessageCount    int    `json:"message_count" gorm:"default:0"`
	ActiveRunId     string `json:"active_run_id" gorm:"type:varchar(64);default:'';index"`
	RunStatus       string `json:"run_status" gorm:"type:varchar(32);default:''"`
	CreatedAt       int64  `json:"created_at" gorm:"bigint;not null"`
	UpdatedAt       int64  `json:"updated_at" gorm:"bigint;not null;index:idx_pg_conv_user_updated,priority:2"`
}

func (PlaygroundConversation) TableName() string {
	return "playground_conversations"
}

// PlaygroundRun tracks an asynchronous background generation turn for a conversation.
type PlaygroundRun struct {
	Id                  string `json:"id" gorm:"primaryKey;type:varchar(64)"`
	ConversationId      string `json:"conversation_id" gorm:"type:varchar(64);not null;index:idx_pg_run_conv_created,priority:1"`
	UserId              int    `json:"user_id" gorm:"not null;index"`
	AssistantMessageKey string `json:"assistant_message_key" gorm:"type:varchar(64);not null"`
	Status              string `json:"status" gorm:"type:varchar(32);not null;index"`
	Model               string `json:"model" gorm:"type:varchar(255);default:''"`
	GroupName           string `json:"group" gorm:"column:group_name;type:varchar(128);default:''"`
	ErrorMessage        string `json:"error_message,omitempty" gorm:"type:text"`
	ErrorCode           string `json:"error_code,omitempty" gorm:"type:varchar(128);default:''"`
	CreatedAt           int64  `json:"created_at" gorm:"bigint;not null;index:idx_pg_run_conv_created,priority:2"`
	StartedAt           int64  `json:"started_at" gorm:"bigint;not null"`
	CompletedAt         int64  `json:"completed_at" gorm:"bigint;default:0"`
	UpdatedAt           int64  `json:"updated_at" gorm:"bigint;not null"`
}

func (PlaygroundRun) TableName() string {
	return "playground_runs"
}

func ensurePlaygroundConversationColumns() {
	if DB == nil {
		return
	}
	if common.UsingMainDatabase(common.DatabaseTypeMySQL) {
		_ = DB.Exec("ALTER TABLE playground_conversations MODIFY COLUMN messages_json LONGTEXT").Error
	}
}

func ListPlaygroundConversations(userId int, limit int) ([]PlaygroundConversation, error) {
	if DB == nil {
		return nil, errors.New("database not initialized")
	}
	if limit <= 0 || limit > MaxPlaygroundConversationsPerUser {
		limit = MaxPlaygroundConversationsPerUser
	}
	var list []PlaygroundConversation
	err := DB.Model(&PlaygroundConversation{}).
		Select("id, user_id, title, group_name, model, system_prompt, reasoning_effort, skills_json, pinned, message_count, active_run_id, run_status, created_at, updated_at").
		Where("user_id = ?", userId).
		Order("pinned DESC, updated_at DESC").
		Limit(limit).
		Find(&list).Error
	return list, err
}

func GetPlaygroundConversation(userId int, id string) (*PlaygroundConversation, error) {
	if DB == nil {
		return nil, errors.New("database not initialized")
	}
	var conv PlaygroundConversation
	err := DB.Where("id = ? AND user_id = ?", id, userId).First(&conv).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, ErrPlaygroundConversationNotFound
	}
	if err != nil {
		return nil, err
	}
	return &conv, nil
}

// UpsertPlaygroundConversation creates or updates a conversation owned by conv.UserId.
// If the ID already exists under a different user, ErrPlaygroundConversationConflict is returned.
func UpsertPlaygroundConversation(conv *PlaygroundConversation) error {
	if DB == nil {
		return errors.New("database not initialized")
	}
	var existing PlaygroundConversation
	err := DB.Select("id, user_id, created_at").Where("id = ?", conv.Id).First(&existing).Error
	if err == nil {
		if existing.UserId != conv.UserId {
			return ErrPlaygroundConversationConflict
		}
		if conv.CreatedAt == 0 {
			conv.CreatedAt = existing.CreatedAt
		}
		updates := map[string]any{
			"title":            conv.Title,
			"group_name":       conv.GroupName,
			"model":            conv.Model,
			"system_prompt":    conv.SystemPrompt,
			"reasoning_effort": conv.ReasoningEffort,
			"skills_json":      conv.SkillsJSON,
			"pinned":           conv.Pinned,
			"messages_json":    conv.MessagesJSON,
			"message_count":    conv.MessageCount,
			"updated_at":       conv.UpdatedAt,
		}
		if conv.ActiveRunId != "" || conv.RunStatus != "" {
			updates["active_run_id"] = conv.ActiveRunId
			updates["run_status"] = conv.RunStatus
		}
		return DB.Model(&PlaygroundConversation{}).
			Where("id = ? AND user_id = ?", conv.Id, conv.UserId).
			Updates(updates).Error
	}
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		return err
	}
	now := time.Now().UnixMilli()
	if conv.CreatedAt == 0 {
		conv.CreatedAt = now
	}
	if conv.UpdatedAt == 0 {
		conv.UpdatedAt = now
	}
	return DB.Create(conv).Error
}

func UpdatePlaygroundConversationFields(userId int, id string, updates map[string]any) error {
	if DB == nil {
		return errors.New("database not initialized")
	}
	if len(updates) == 0 {
		return nil
	}
	res := DB.Model(&PlaygroundConversation{}).
		Where("id = ? AND user_id = ?", id, userId).
		Updates(updates)
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return ErrPlaygroundConversationNotFound
	}
	return nil
}

func UpdatePlaygroundConversationRunSnapshot(userId int, id string, expectedRunId string, messagesJSON string, messageCount int, nextActiveRunId string, nextRunStatus string, updatedAt int64) error {
	if DB == nil {
		return errors.New("database not initialized")
	}
	updates := map[string]any{
		"messages_json": messagesJSON,
		"message_count": messageCount,
		"active_run_id": nextActiveRunId,
		"run_status":    nextRunStatus,
	}
	if updatedAt > 0 {
		updates["updated_at"] = updatedAt
	}
	q := DB.Model(&PlaygroundConversation{}).Where("id = ? AND user_id = ?", id, userId)
	if strings.TrimSpace(expectedRunId) != "" {
		q = q.Where("active_run_id = ? OR active_run_id = ''", expectedRunId)
	}
	return q.Updates(updates).Error
}

func DeletePlaygroundConversation(userId int, id string) error {
	if DB == nil {
		return errors.New("database not initialized")
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("conversation_id = ? AND user_id = ?", id, userId).Delete(&PlaygroundRun{}).Error; err != nil {
			return err
		}
		res := tx.Where("id = ? AND user_id = ?", id, userId).Delete(&PlaygroundConversation{})
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected == 0 {
			return ErrPlaygroundConversationNotFound
		}
		return nil
	})
}

func TrimUserPlaygroundConversations(userId int, maxKeep int) {
	if DB == nil || maxKeep <= 0 {
		return
	}
	var ids []string
	err := DB.Model(&PlaygroundConversation{}).
		Select("id").
		Where("user_id = ?", userId).
		Order("pinned DESC, updated_at DESC").
		Offset(maxKeep).
		Pluck("id", &ids).Error
	if err != nil || len(ids) == 0 {
		return
	}
	_ = DB.Where("id IN ? AND user_id = ? AND run_status <> ?", ids, userId, PlaygroundRunStatusRunning).
		Delete(&PlaygroundConversation{}).Error
}

func CreatePlaygroundRun(run *PlaygroundRun) error {
	if DB == nil {
		return errors.New("database not initialized")
	}
	return DB.Create(run).Error
}

func GetPlaygroundRun(userId int, runId string) (*PlaygroundRun, error) {
	if DB == nil {
		return nil, errors.New("database not initialized")
	}
	var run PlaygroundRun
	err := DB.Where("id = ? AND user_id = ?", runId, userId).First(&run).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &run, nil
}

func UpdatePlaygroundRunStatus(runId string, status string, errorMessage string, errorCode string, completedAt int64, updatedAt int64) error {
	if DB == nil {
		return errors.New("database not initialized")
	}
	updates := map[string]any{
		"status":        status,
		"error_message": errorMessage,
		"error_code":    errorCode,
		"completed_at":  completedAt,
		"updated_at":    updatedAt,
	}
	return DB.Model(&PlaygroundRun{}).Where("id = ?", runId).Updates(updates).Error
}

func TouchPlaygroundRunHeartbeat(runId string, updatedAt int64) error {
	if DB == nil {
		return nil
	}
	return DB.Model(&PlaygroundRun{}).
		Where("id = ? AND status = ?", runId, PlaygroundRunStatusRunning).
		Update("updated_at", updatedAt).Error
}

// CleanupStalePlaygroundRuns marks orphaned running jobs whose heartbeats stopped
// (e.g. after a server restart or crash) so conversations never stay stuck in "running".
func CleanupStalePlaygroundRuns(staleBeforeMs int64) error {
	if DB == nil {
		return nil
	}
	now := time.Now().UnixMilli()
	var staleRuns []PlaygroundRun
	if err := DB.Where("status = ? AND updated_at < ?", PlaygroundRunStatusRunning, staleBeforeMs).
		Find(&staleRuns).Error; err != nil {
		return err
	}
	for _, run := range staleRuns {
		_ = DB.Model(&PlaygroundRun{}).
			Where("id = ? AND status = ?", run.Id, PlaygroundRunStatusRunning).
			Updates(map[string]any{
				"status":        PlaygroundRunStatusFailed,
				"error_message": "Generation was interrupted",
				"completed_at":  now,
				"updated_at":    now,
			}).Error
		_ = DB.Model(&PlaygroundConversation{}).
			Where("id = ? AND active_run_id = ?", run.ConversationId, run.Id).
			Updates(map[string]any{
				"active_run_id": "",
				"run_status":    PlaygroundRunStatusFailed,
			}).Error
	}
	return nil
}
