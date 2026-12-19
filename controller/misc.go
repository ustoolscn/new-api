package controller

import (
	"errors"
	"fmt"
	"net/http"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/oauth"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/console_setting"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/system_setting"

	"github.com/gin-gonic/gin"
)

func TestStatus(c *gin.Context) {
	err := model.PingDB()
	if err != nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{
			"success": false,
			"message": "数据库连接失败",
		})
		return
	}
	// 获取HTTP统计信息
	httpStats := middleware.GetStats()
	c.JSON(http.StatusOK, gin.H{
		"success":    true,
		"message":    "Server is running",
		"http_stats": httpStats,
	})
	return
}

func buildStatusResponse() gin.H {
	cs := console_setting.GetConsoleSetting()
	common.OptionMapRWMutex.RLock()
	homeStyle := common.OptionMap["HomePageStyle"]
	homeDownload := common.OptionMap["HomeDownloadURL"]
	homeGroup := common.OptionMap["HomeQQGroup"]
	homeInvite := common.OptionMap["HomeQQInviteURL"]
	headerNavModules := common.OptionMap["HeaderNavModules"]
	sidebarModulesAdmin := common.OptionMap["SidebarModulesAdmin"]
	common.OptionMapRWMutex.RUnlock()

	passkeySetting := system_setting.GetPasskeySettings()
	legalSetting := system_setting.GetLegalSettings()

	data := gin.H{
		"version":                     common.Version,
		"start_time":                  common.StartTime,
		"email_verification":          common.EmailVerificationEnabled,
		"github_oauth":                common.GitHubOAuthEnabled,
		"github_client_id":            common.GitHubClientId,
		"discord_oauth":               system_setting.GetDiscordSettings().Enabled,
		"discord_client_id":           system_setting.GetDiscordSettings().ClientId,
		"linuxdo_oauth":               common.LinuxDOOAuthEnabled,
		"linuxdo_client_id":           common.LinuxDOClientId,
		"linuxdo_minimum_trust_level": common.LinuxDOMinimumTrustLevel,
		"telegram_oauth":              common.TelegramOAuthEnabled,
		"telegram_bot_name":           common.TelegramBotName,
		// Kept for compatibility with older clients; the classic frontend is no
		// longer served.
		"theme":              "default",
		"system_name":        common.SystemName,
		"logo":               common.Logo,
		"home_page_style":    homeStyle,
		"home_download_url":  homeDownload,
		"home_qq_group":      homeGroup,
		"home_qq_invite_url": homeInvite,
		"footer_html":        common.Footer,
		"wechat_qrcode":      common.WeChatAccountQRCodeImageURL,
		"wechat_login":       common.WeChatAuthEnabled,
		"server_address":     system_setting.ServerAddress,
		"turnstile_check":    common.TurnstileCheckEnabled,
		"turnstile_site_key": common.TurnstileSiteKey,
		"docs_link":          operation_setting.GetGeneralSetting().DocsLink,
		"quota_per_unit":     common.QuotaPerUnit,
		// 兼容旧前端：保留 display_in_currency，同时提供新的 quota_display_type
		"display_in_currency":           operation_setting.IsCurrencyDisplay(),
		"quota_display_type":            operation_setting.GetQuotaDisplayType(),
		"custom_currency_symbol":        operation_setting.GetGeneralSetting().CustomCurrencySymbol,
		"custom_currency_exchange_rate": operation_setting.GetGeneralSetting().CustomCurrencyExchangeRate,
		"enable_batch_update":           common.BatchUpdateEnabled,
		"enable_drawing":                common.DrawingEnabled,
		"enable_task":                   common.TaskEnabled,
		"enable_data_export":            common.DataExportEnabled,
		"data_export_default_time":      common.DataExportDefaultTime,
		"default_collapse_sidebar":      common.DefaultCollapseSidebar,
		"mj_notify_enabled":             setting.MjNotifyEnabled,
		"chats":                         setting.Chats,
		"demo_site_enabled":             operation_setting.DemoSiteEnabled,
		"self_use_mode_enabled":         operation_setting.SelfUseModeEnabled,
		"register_enabled":              common.RegisterEnabled,
		"password_login_enabled":        common.PasswordLoginEnabled,
		"password_register_enabled":     common.PasswordRegisterEnabled,
		"phone_register_enabled":        common.PhoneRegisterEnabled,
		"sms_verification_enabled":      common.SMSVerificationEnabled,
		"default_use_auto_group":        setting.DefaultUseAutoGroup,

		"usd_exchange_rate": operation_setting.USDExchangeRate,
		"price":             operation_setting.Price,
		"stripe_unit_price": setting.StripeUnitPrice,

		// 面板启用开关
		"api_info_enabled":      cs.ApiInfoEnabled,
		"uptime_kuma_enabled":   cs.UptimeKumaEnabled,
		"announcements_enabled": cs.AnnouncementsEnabled,
		"faq_enabled":           cs.FAQEnabled,

		// 模块管理配置
		"HeaderNavModules":    headerNavModules,
		"SidebarModulesAdmin": sidebarModulesAdmin,

		"oidc_enabled":                system_setting.GetOIDCSettings().Enabled,
		"oidc_client_id":              system_setting.GetOIDCSettings().ClientId,
		"oidc_authorization_endpoint": system_setting.GetOIDCSettings().AuthorizationEndpoint,
		"passkey_login":               passkeySetting.Enabled,
		"passkey_display_name":        passkeySetting.RPDisplayName,
		"passkey_rp_id":               passkeySetting.RPID,
		"passkey_origins":             passkeySetting.Origins,
		"passkey_allow_insecure":      passkeySetting.AllowInsecureOrigin,
		"passkey_user_verification":   passkeySetting.UserVerification,
		"passkey_attachment":          passkeySetting.AttachmentPreference,
		"setup":                       constant.Setup,
		"user_agreement_enabled":      legalSetting.UserAgreement != "",
		"privacy_policy_enabled":      legalSetting.PrivacyPolicy != "",
		"checkin_enabled":             operation_setting.GetCheckinSetting().Enabled,
	}

	// 根据启用状态注入可选内容
	if cs.ApiInfoEnabled {
		data["api_info"] = console_setting.GetPublicApiInfo()
	}
	if cs.AnnouncementsEnabled {
		data["announcements"] = console_setting.GetAnnouncements()
	}
	if cs.FAQEnabled {
		data["faq"] = console_setting.GetFAQ()
	}

	// Add enabled custom OAuth providers
	customProviders := oauth.GetEnabledCustomProviders()
	if len(customProviders) > 0 {
		type CustomOAuthInfo struct {
			Id                    int    `json:"id"`
			Name                  string `json:"name"`
			Slug                  string `json:"slug"`
			Icon                  string `json:"icon"`
			ClientId              string `json:"client_id"`
			AuthorizationEndpoint string `json:"authorization_endpoint"`
			Scopes                string `json:"scopes"`
		}
		providersInfo := make([]CustomOAuthInfo, 0, len(customProviders))
		for _, p := range customProviders {
			config := p.GetConfig()
			providersInfo = append(providersInfo, CustomOAuthInfo{
				Id:                    config.Id,
				Name:                  config.Name,
				Slug:                  config.Slug,
				Icon:                  config.Icon,
				ClientId:              config.ClientId,
				AuthorizationEndpoint: config.AuthorizationEndpoint,
				Scopes:                config.Scopes,
			})
		}
		data["custom_oauth_providers"] = providersInfo
	}

	resp := gin.H{
		"success": true,
		"message": "",
		"data":    data,
	}
	return resp
}

func GetStatus(c *gin.Context) {
	resp := buildStatusResponse()
	c.JSON(http.StatusOK, service.TranslateAPIResponse(c, "status", resp, statusTranslationPaths))
	return
}

func buildNoticeResponse() gin.H {
	common.OptionMapRWMutex.RLock()
	notice := common.OptionMap["Notice"]
	common.OptionMapRWMutex.RUnlock()
	return gin.H{
		"success": true,
		"message": "",
		"data":    notice,
	}
}

func GetNotice(c *gin.Context) {
	resp := buildNoticeResponse()
	c.JSON(http.StatusOK, service.TranslateAPIResponse(c, "notice", resp, noticeTranslationPaths))
	return
}

func GetAbout(c *gin.Context) {
	common.OptionMapRWMutex.RLock()
	defer common.OptionMapRWMutex.RUnlock()
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    common.OptionMap["About"],
	})
	return
}

func GetUserAgreement(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    system_setting.GetLegalSettings().UserAgreement,
	})
	return
}

func GetPrivacyPolicy(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    system_setting.GetLegalSettings().PrivacyPolicy,
	})
	return
}

func GetMidjourney(c *gin.Context) {
	common.OptionMapRWMutex.RLock()
	defer common.OptionMapRWMutex.RUnlock()
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    common.OptionMap["Midjourney"],
	})
	return
}

func GetHomePageContent(c *gin.Context) {
	common.OptionMapRWMutex.RLock()
	defer common.OptionMapRWMutex.RUnlock()
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    common.OptionMap["HomePageContent"],
	})
	return
}

func SendEmailVerification(c *gin.Context) {
	email := model.NormalizeEmail(c.Query("email"))
	if err := common.Validate.Var(email, "required,email"); err != nil {
		common.ApiErrorI18n(c, i18n.MsgInvalidParams)
		return
	}
	parts := strings.Split(email, "@")
	if len(parts) != 2 {
		c.JSON(http.StatusOK, gin.H{
			"success": false,
			"message": "无效的邮箱地址",
		})
		return
	}
	localPart := parts[0]
	domainPart := parts[1]
	if common.EmailDomainRestrictionEnabled {
		allowed := false
		for _, domain := range common.EmailDomainWhitelist {
			if domainPart == domain {
				allowed = true
				break
			}
		}
		if !allowed {
			c.JSON(http.StatusOK, gin.H{
				"success": false,
				"message": "The administrator has enabled the email domain name whitelist, and your email address is not allowed due to special symbols or it's not in the whitelist.",
			})
			return
		}
	}
	if common.EmailAliasRestrictionEnabled {
		containsSpecialSymbols := strings.Contains(localPart, "+") || strings.Contains(localPart, ".")
		if containsSpecialSymbols {
			c.JSON(http.StatusOK, gin.H{
				"success": false,
				"message": "管理员已启用邮箱地址别名限制，您的邮箱地址由于包含特殊符号而被拒绝。",
			})
			return
		}
	}

	if model.IsEmailAlreadyTaken(email) {
		common.ApiErrorI18n(c, i18n.MsgUserEmailAlreadyTaken)
		return
	}
	code := common.GenerateVerificationCode(6)
	common.RegisterVerificationCodeWithKey(email, code, common.EmailVerificationPurpose)
	subject := fmt.Sprintf("【%s】邮箱验证码：%s", common.SystemName, code)
	content := common.RenderEmailHTML(common.EmailTemplate{
		Severity:  common.EmailSeverityInfo,
		Badge:     "安全验证",
		Title:     "邮箱验证码",
		Subtitle:  fmt.Sprintf("您正在进行 %s 邮箱验证，请在页面中输入以下 6 位验证码完成操作。", common.SystemName),
		Highlight: code,
		Summary: []common.EmailKV{
			{Label: "验证邮箱", Value: email},
			{Label: "有效期", Value: fmt.Sprintf("%d 分钟内有效", common.VerificationValidMinutes), Tone: common.EmailSeverityWarning},
		},
		FooterNotes: []string{
			"如非本人操作，请忽略此邮件并注意保护账号安全，切勿将验证码透露给他人。",
		},
	})
	err := common.SendEmail(subject, email, content)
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

func SendPhoneVerification(c *gin.Context) {
	if !common.PhoneRegisterEnabled {
		common.ApiErrorI18n(c, i18n.MsgUserRegisterDisabled)
		return
	}
	phone, err := common.NormalizeMainlandPhone(c.Query("phone"))
	if err != nil {
		c.JSON(http.StatusOK, gin.H{
			"success": false,
			"message": "无效的手机号",
		})
		return
	}
	if model.IsPhoneAlreadyTaken(phone) {
		c.JSON(http.StatusOK, gin.H{
			"success": false,
			"message": "手机号已被占用",
		})
		return
	}
	code := common.GenerateNumericVerificationCode(common.SMSCodeLength)
	if err := common.SendSMSVerificationCode(phone, code); err != nil {
		common.ApiError(c, err)
		return
	}
	common.RegisterVerificationCodeWithKey(phone, code, common.PhoneVerificationPurpose)
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
	})
}

func SendPasswordResetEmail(c *gin.Context) {
	email := model.NormalizeEmail(c.Query("email"))
	if err := common.Validate.Var(email, "required,email"); err != nil {
		common.ApiErrorI18n(c, i18n.MsgInvalidParams)
		return
	}
	if _, err := model.GetUniqueUserByEmail(email); err == nil {
		code := common.GenerateVerificationCode(0)
		common.RegisterVerificationCodeWithKey(email, code, common.PasswordResetPurpose)
		link := fmt.Sprintf("%s/user/reset?email=%s&token=%s", system_setting.ServerAddress, email, code)
		subject := fmt.Sprintf("【%s】账号密码重置确认", common.SystemName)
		content := common.RenderEmailHTML(common.EmailTemplate{
			Severity: common.EmailSeverityWarning,
			Badge:    "密码重置",
			Title:    "重置您的登录密码",
			Subtitle: fmt.Sprintf("我们收到了针对 %s 账号的密码重置请求，请点击下方按钮继续设置新密码。", common.SystemName),
			Summary: []common.EmailKV{
				{Label: "目标邮箱", Value: email},
				{Label: "链接有效期", Value: fmt.Sprintf("%d 分钟内有效", common.VerificationValidMinutes), Tone: common.EmailSeverityWarning},
			},
			Action: &common.EmailAction{
				Label: "立即重置密码",
				URL:   link,
			},
			FooterNotes: []string{
				"如非本人发起的重置请求，请直接忽略此邮件，您的原密码不会被修改。",
			},
		})
		err := common.SendEmail(subject, email, content)
		if err != nil {
			logger.LogError(c.Request.Context(), fmt.Sprintf("failed to send password reset email to %s: %s", email, err.Error()))
		}
	} else if err != nil && !errors.Is(err, model.ErrEmailNotFound) {
		logger.LogWarn(c.Request.Context(), fmt.Sprintf("skip password reset email for %s: %s", email, err.Error()))
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
	})
}

func SendPasswordResetPhone(c *gin.Context) {
	phone, err := common.NormalizeMainlandPhone(c.Query("phone"))
	if err != nil {
		common.ApiErrorI18n(c, i18n.MsgInvalidParams)
		return
	}
	if _, err := model.GetUniqueUserByPhone(phone); err == nil {
		code := common.GenerateNumericVerificationCode(common.SMSCodeLength)
		if err := common.SendSMSVerificationCode(phone, code); err != nil {
			logger.LogError(c.Request.Context(), fmt.Sprintf("failed to send password reset SMS to %s: %s", phone, err.Error()))
		} else {
			common.RegisterVerificationCodeWithKey(phone, code, common.PasswordResetPurpose)
		}
	} else if err != nil && !errors.Is(err, model.ErrPhoneNotFound) {
		logger.LogWarn(c.Request.Context(), fmt.Sprintf("skip password reset SMS for %s: %s", phone, err.Error()))
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
	})
}

type PasswordResetRequest struct {
	Email string `json:"email"`
	Phone string `json:"phone"`
	Token string `json:"token"`
}

func ResetPassword(c *gin.Context) {
	var req PasswordResetRequest
	err := common.DecodeJson(c.Request.Body, &req)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	req.Email = model.NormalizeEmail(req.Email)
	if req.Token == "" || (req.Email == "" && req.Phone == "") || (req.Email != "" && req.Phone != "") {
		common.ApiErrorI18n(c, i18n.MsgInvalidParams)
		return
	}

	var resetKey string
	var resetErr error
	password := common.GenerateVerificationCode(12)

	if req.Email != "" {
		resetKey = req.Email
		if !common.VerifyCodeWithKey(resetKey, req.Token, common.PasswordResetPurpose) {
			common.ApiErrorI18n(c, i18n.MsgUserPasswordResetLinkInvalid)
			return
		}
		resetErr = model.ResetUserPasswordByEmail(req.Email, password)
		if errors.Is(resetErr, model.ErrEmailNotFound) || errors.Is(resetErr, model.ErrEmailAmbiguous) {
			common.ApiErrorI18n(c, i18n.MsgUserPasswordResetLinkInvalid)
			return
		}
	} else {
		phone, err := common.NormalizeMainlandPhone(req.Phone)
		if err != nil {
			common.ApiErrorI18n(c, i18n.MsgInvalidParams)
			return
		}
		resetKey = phone
		if !common.VerifyCodeWithKey(resetKey, req.Token, common.PasswordResetPurpose) {
			common.ApiErrorI18n(c, i18n.MsgUserPasswordResetLinkInvalid)
			return
		}
		resetErr = model.ResetUserPasswordByPhone(phone, password)
		if errors.Is(resetErr, model.ErrPhoneNotFound) || errors.Is(resetErr, model.ErrPhoneAmbiguous) {
			common.ApiErrorI18n(c, i18n.MsgUserPasswordResetLinkInvalid)
			return
		}
	}
	if resetErr != nil {
		common.ApiError(c, resetErr)
		return
	}
	common.DeleteKey(resetKey, common.PasswordResetPurpose)
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    password,
	})
	return
}
