package service

import (
	"fmt"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/wsmanager"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/types"
)

func formatNotifyType(channelId int, status int) string {
	return fmt.Sprintf("%s_%d_%d", dto.NotifyTypeChannelUpdate, channelId, status)
}

func buildChannelStatusEmail(channelId int, channelName string, disabled bool, reason string) (string, string) {
	groups := "—"
	modelCount := "—"
	baseURL := "—"
	if ch, err := model.GetChannelById(channelId, false); err == nil && ch != nil {
		if channelName == "" {
			channelName = ch.Name
		}
		if g := strings.TrimSpace(ch.Group); g != "" {
			groups = g
		}
		if models := ch.GetModels(); len(models) > 0 {
			modelCount = fmt.Sprintf("%d 个模型", len(models))
		}
		if u := strings.TrimSpace(ch.GetBaseURL()); u != "" {
			baseURL = u
		}
	}
	label := fmt.Sprintf("#%d", channelId)
	if channelName != "" {
		label = fmt.Sprintf("#%d %s", channelId, channelName)
	}
	var action *common.EmailAction
	if link := PaymentReturnURL("/channels"); link != "" {
		action = &common.EmailAction{Label: "前往渠道管理查看", URL: link}
	}

	if disabled {
		subject := fmt.Sprintf("【渠道自动禁用】%s 发生异常已被自动禁用", label)
		if strings.TrimSpace(reason) == "" {
			reason = "上游返回不可恢复错误或触发自动禁用策略"
		}
		body := common.RenderEmailHTML(common.EmailTemplate{
			Severity: common.EmailSeverityDanger,
			Badge:    "渠道已自动禁用",
			Title:    fmt.Sprintf("渠道 %s 已被自动禁用", label),
			Subtitle: "该渠道已停止接收新请求，请核查上游接口状态、密钥有效性或上游余额。",
			Summary: []common.EmailKV{
				{Label: "渠道 ID / 名称", Value: label, Tone: common.EmailSeverityDanger},
				{Label: "所属分组", Value: groups},
				{Label: "关联模型数", Value: modelCount},
				{Label: "上游地址", Value: baseURL},
			},
			Sections: []common.EmailSection{
				{
					Title:       "触发禁用原因",
					Callout:     reason,
					CalloutTone: common.EmailSeverityDanger,
				},
				{
					Title: "建议处理步骤",
					Bullets: []string{
						"核对上游供应商账号余额、API 密钥是否失效或触发风控限流。",
						"如已配置自动恢复探测，上游恢复正常后将按探测策略自动重新启用；也可在后台手动测试并重新启用。",
					},
				},
			},
			Action: action,
		})
		return subject, body
	}

	subject := fmt.Sprintf("【渠道已恢复】%s 已自动重新启用", label)
	body := common.RenderEmailHTML(common.EmailTemplate{
		Severity: common.EmailSeveritySuccess,
		Badge:    "渠道恢复启用",
		Title:    fmt.Sprintf("渠道 %s 已重新启用", label),
		Subtitle: "探测检查已通过，该渠道现已恢复正常并重新参与流量调度。",
		Summary: []common.EmailKV{
			{Label: "渠道 ID / 名称", Value: label, Tone: common.EmailSeveritySuccess},
			{Label: "所属分组", Value: groups},
			{Label: "关联模型数", Value: modelCount},
			{Label: "上游地址", Value: baseURL},
		},
		Action: action,
	})
	return subject, body
}

// Automatic status changes alone do not imply that user traffic moved.
// Email is sent by the routing publisher. Keep other notification transports.
func notifyChannelStatus(channelID int, channelName string, status int, reason string) {
	user := model.GetRootUser()
	if user == nil || user.Id == 0 {
		return
	}
	settings := user.GetSetting()
	if settings.NotifyType == "" || settings.NotifyType == dto.NotifyTypeEmail {
		return
	}
	subject, content := buildChannelStatusEmail(channelID, channelName, status == common.ChannelStatusAutoDisabled, reason)
	data := dto.NewNotify(formatNotifyType(channelID, status), subject, content, nil)
	if err := NotifyUser(user.Id, user.Email, settings, data); err != nil {
		common.SysLog(fmt.Sprintf("failed to notify root user: %s", err.Error()))
	}
}

func DisableChannel(channelError types.ChannelError, reason string) {
	common.SysLog(fmt.Sprintf("通道「%s」（#%d）发生错误，准备禁用，原因：%s", channelError.ChannelName, channelError.ChannelId, common.LocalLogPreview(reason)))

	// 检查是否启用自动禁用功能
	if !channelError.AutoBan {
		common.SysLog(fmt.Sprintf("通道「%s」（#%d）未启用自动禁用功能，跳过禁用操作", channelError.ChannelName, channelError.ChannelId))
		return
	}

	success := model.UpdateChannelStatus(channelError.ChannelId, channelError.UsingKey, common.ChannelStatusAutoDisabled, reason)
	if success {
		wsmanager.CloseChannel(channelError.ChannelId, "channel auto-disabled")
		wsmanager.ClearChannelCapability(channelError.ChannelId)
		notifyChannelStatus(channelError.ChannelId, channelError.ChannelName, common.ChannelStatusAutoDisabled, reason)
	}
}

func EnableChannel(channelId int, usingKey string, channelName string) {
	success := model.UpdateChannelStatus(channelId, usingKey, common.ChannelStatusEnabled, "")
	if success {
		notifyChannelStatus(channelId, channelName, common.ChannelStatusEnabled, "")
	}
}

func ShouldDisableChannel(err *types.NewAPIError) bool {
	if !common.AutomaticDisableChannelEnabled {
		return false
	}
	if err == nil || (err.Failure != nil && err.Failure.Source == types.FailureClient) {
		return false
	}
	if types.IsChannelError(err) {
		return true
	}
	if types.IsSkipRetryError(err) {
		return false
	}
	if operation_setting.ShouldDisableByStatusCode(err.StatusCode) {
		return true
	}

	lowerMessage := strings.ToLower(err.Error())
	search, _ := AcSearch(lowerMessage, operation_setting.AutomaticDisableKeywords, true)
	return search
}

func ShouldEnableChannel(newAPIError *types.NewAPIError, status int) bool {
	if !common.AutomaticEnableChannelEnabled {
		return false
	}
	if newAPIError != nil {
		return false
	}
	if status != common.ChannelStatusAutoDisabled {
		return false
	}
	return true
}
