package router

import (
	"github.com/QuantumNous/new-api/controller"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"

	// Import oauth package to register providers via init()
	_ "github.com/QuantumNous/new-api/oauth"

	"github.com/gin-contrib/gzip"
	"github.com/gin-gonic/gin"
)

func SetApiRouter(router *gin.Engine) {
	apiRouter := router.Group("/api")
	apiRouter.Use(middleware.RouteTag("api"))
	apiRouter.Use(gzip.Gzip(gzip.DefaultCompression))
	apiRouter.Use(middleware.BodyStorageCleanup()) // 清理请求体存储
	apiRouter.Use(middleware.GlobalAPIRateLimit())
	anonymousRequestBodyLimit := middleware.AnonymousRequestBodyLimit()
	{
		apiRouter.GET("/setup", controller.GetSetup)
		apiRouter.POST("/setup", anonymousRequestBodyLimit, controller.PostSetup)
		apiRouter.GET("/status", controller.GetStatus)
		apiRouter.GET("/service-status", middleware.CriticalRateLimit(), controller.GetServiceStatus)
		apiRouter.GET("/iq-test", middleware.CriticalRateLimit(), controller.GetPelicanResults)
		apiRouter.GET("/iq-test/page", controller.GetPelicanPage)
		apiRouter.GET("/uptime/status", controller.GetUptimeKumaStatus)
		apiRouter.GET("/models", middleware.UserAuth(), controller.DashboardListModels)
		apiRouter.GET("/status/test", middleware.AdminAuth("status"), controller.TestStatus)
		apiRouter.GET("/notice", controller.GetNotice)
		apiRouter.GET("/user-agreement", controller.GetUserAgreement)
		apiRouter.GET("/privacy-policy", controller.GetPrivacyPolicy)
		apiRouter.GET("/about", controller.GetAbout)
		//apiRouter.GET("/midjourney", controller.GetMidjourney)
		apiRouter.GET("/home_page_content", controller.GetHomePageContent)
		apiRouter.GET("/pricing", middleware.HeaderNavModuleAuth("pricing"), controller.GetPricing)
		perfMetricsRoute := apiRouter.Group("/perf-metrics")
		perfMetricsRoute.Use(middleware.HeaderNavModulePublicOrUserAuth("pricing"))
		{
			perfMetricsRoute.GET("/summary", controller.GetPerfMetricsSummary)
			perfMetricsRoute.GET("", controller.GetPerfMetrics)
		}
		apiRouter.GET("/rankings", middleware.HeaderNavModuleAuth("rankings"), controller.GetRankings)
		apiRouter.GET("/verification", middleware.EmailVerificationRateLimit(), middleware.TurnstileCheck(), controller.SendEmailVerification)
		apiRouter.GET("/sms/verification", middleware.EmailVerificationRateLimit(), middleware.TurnstileCheck(), controller.SendPhoneVerification)
		apiRouter.GET("/reset_password", middleware.CriticalRateLimit(), middleware.TurnstileCheck(), controller.SendPasswordResetEmail)
		apiRouter.GET("/reset_password/phone", middleware.CriticalRateLimit(), middleware.TurnstileCheck(), controller.SendPasswordResetPhone)
		apiRouter.POST("/user/reset", middleware.CriticalRateLimit(), anonymousRequestBodyLimit, controller.ResetPassword)
		// OAuth routes - specific routes must come before :provider wildcard
		apiRouter.GET("/oauth/state", middleware.CriticalRateLimit(), controller.GenerateOAuthCode)
		apiRouter.GET("/oauth/authorize", middleware.SessionOnlyAuth(), middleware.CriticalRateLimit(), controller.OAuthAuthorize)
		apiRouter.POST("/oauth/authorize/decision", middleware.SessionOnlyAuth(), middleware.CriticalRateLimit(), anonymousRequestBodyLimit, controller.OAuthAuthorizeDecision)
		apiRouter.POST("/oauth/token", middleware.CriticalRateLimit(), anonymousRequestBodyLimit, controller.OAuthToken)
		apiRouter.GET("/oauth/api-keys", middleware.OAuthAccessAuth(model.OAuthScopeAPIKeysRead), middleware.DisableCache(), controller.GetOAuthAPIKeys)
		apiRouter.GET("/oauth/account", middleware.OAuthAccessAuth(model.OAuthScopeAccountRead), middleware.DisableCache(), controller.GetOAuthAccount)
		apiRouter.POST("/oauth/email/bind", middleware.CriticalRateLimit(), anonymousRequestBodyLimit, controller.EmailBind)
		// Non-standard OAuth (WeChat, Telegram) - keep original routes
		apiRouter.GET("/oauth/wechat", middleware.CriticalRateLimit(), controller.WeChatAuth)
		apiRouter.POST("/oauth/wechat/bind", middleware.CriticalRateLimit(), anonymousRequestBodyLimit, controller.WeChatBind)
		apiRouter.GET("/oauth/telegram/login", middleware.CriticalRateLimit(), controller.TelegramLogin)
		apiRouter.GET("/oauth/telegram/bind", middleware.CriticalRateLimit(), controller.TelegramBind)
		// Standard OAuth providers (GitHub, Discord, OIDC, LinuxDO) - unified route
		apiRouter.GET("/oauth/:provider", middleware.CriticalRateLimit(), controller.HandleOAuth)
		apiRouter.GET("/ratio_config", middleware.CriticalRateLimit(), controller.GetRatioConfig)

		apiRouter.POST("/stripe/webhook", anonymousRequestBodyLimit, controller.StripeWebhook)

		// Universal secure verification routes
		apiRouter.POST("/verify", middleware.UserAuth(), middleware.CriticalRateLimit(), controller.UniversalVerify)

		userRoute := apiRouter.Group("/user")
		{
			userRoute.POST("/register", middleware.CriticalRateLimit(), anonymousRequestBodyLimit, middleware.TurnstileCheck(), controller.Register)
			userRoute.POST("/login", middleware.CriticalRateLimit(), anonymousRequestBodyLimit, middleware.TurnstileCheck(), controller.Login)
			userRoute.POST("/login/2fa", middleware.CriticalRateLimit(), anonymousRequestBodyLimit, controller.Verify2FALogin)
			userRoute.POST("/passkey/login/begin", middleware.CriticalRateLimit(), anonymousRequestBodyLimit, controller.PasskeyLoginBegin)
			userRoute.POST("/passkey/login/finish", middleware.CriticalRateLimit(), anonymousRequestBodyLimit, controller.PasskeyLoginFinish)
			//userRoute.POST("/tokenlog", middleware.CriticalRateLimit(), controller.TokenLog)
			userRoute.GET("/logout", controller.Logout)
			userRoute.POST("/epay/notify", anonymousRequestBodyLimit, controller.EpayNotify)
			userRoute.GET("/epay/notify", controller.EpayNotify)
			userRoute.GET("/groups", controller.GetUserGroups)
			userRoute.GET("/self/groups", middleware.UserOrOAuthAuth(model.OAuthScopeAPIKeysRead), controller.GetUserGroups)

			selfRoute := userRoute.Group("/")
			selfRoute.Use(middleware.UserAuth())
			{
				selfRoute.GET("/self", controller.GetSelf)
				selfRoute.GET("/models", controller.GetUserModels)
				selfRoute.PUT("/self", middleware.CriticalRateLimit(), controller.UpdateSelf)
				selfRoute.DELETE("/self", controller.DeleteSelf)
				selfRoute.GET("/token", controller.GenerateAccessToken)
				selfRoute.GET("/passkey", controller.PasskeyStatus)
				selfRoute.POST("/passkey/register/begin", controller.PasskeyRegisterBegin)
				selfRoute.POST("/passkey/register/finish", controller.PasskeyRegisterFinish)
				selfRoute.POST("/passkey/verify/begin", controller.PasskeyVerifyBegin)
				selfRoute.POST("/passkey/verify/finish", controller.PasskeyVerifyFinish)
				selfRoute.DELETE("/passkey", controller.PasskeyDelete)
				selfRoute.POST("/phone/bind", middleware.CriticalRateLimit(), anonymousRequestBodyLimit, controller.PhoneBind)
				selfRoute.GET("/aff", controller.GetAffCode)
				selfRoute.GET("/referrals", controller.GetReferralOverview)
				selfRoute.GET("/referrals/consume", controller.GetInviteeConsumeReport)
				selfRoute.GET("/referrals/consume/models", controller.GetReferralModelConsumeReport)
				selfRoute.POST("/referrals/claim", middleware.CriticalRateLimit(), controller.ClaimReferralCommissions)
				selfRoute.GET("/topup/info", controller.GetTopUpInfo)
				selfRoute.GET("/topup/self", controller.GetUserTopUps)
				selfRoute.GET("/orders", controller.GetUserOrders)
				selfRoute.GET("/invoices", controller.GetUserInvoiceRequests)
				selfRoute.GET("/invoices/:id/file", controller.GetInvoiceDocument)
				selfRoute.POST("/invoices", middleware.CriticalRateLimit(), controller.CreateInvoiceRequest)
				selfRoute.POST("/topup", middleware.CriticalRateLimit(), controller.TopUp)
				selfRoute.POST("/pay", middleware.CriticalRateLimit(), controller.RequestEpay)
				selfRoute.POST("/amount", controller.RequestAmount)
				selfRoute.POST("/stripe/pay", middleware.CriticalRateLimit(), controller.RequestStripePay)
				selfRoute.POST("/stripe/amount", controller.RequestStripeAmount)
				selfRoute.POST("/aff_transfer", controller.TransferAffQuota)
				selfRoute.PUT("/setting", controller.UpdateUserSetting)

				// 2FA routes
				selfRoute.GET("/2fa/status", controller.Get2FAStatus)
				selfRoute.POST("/2fa/setup", controller.Setup2FA)
				selfRoute.POST("/2fa/enable", controller.Enable2FA)
				selfRoute.POST("/2fa/disable", controller.Disable2FA)
				selfRoute.POST("/2fa/backup_codes", controller.RegenerateBackupCodes)

				// Check-in routes
				selfRoute.GET("/checkin", controller.GetCheckinStatus)
				selfRoute.POST("/checkin", middleware.TurnstileCheck(), controller.DoCheckin)

				// Custom OAuth bindings
				selfRoute.GET("/oauth/bindings", controller.GetUserOAuthBindings)
				selfRoute.DELETE("/oauth/bindings/:provider_id", controller.UnbindCustomOAuth)
			}

			userRoute.GET("/refunds/pending", middleware.RootAuth(), controller.PendingEpayRefunds)
			userRoute.POST("/refunds/:id/reconcile", middleware.RootAuth(), middleware.CriticalRateLimit(), controller.ReconcileEpayRefund)

			adminRoute := userRoute.Group("/")

			{
				adminRoute.GET("/device", middleware.AdminAuth("devices"), controller.GetUserDevices)
				adminRoute.GET("/registration-statistics", middleware.AdminAuth("registrations"), controller.GetUserRegistrationStatistics)
				adminRoute.GET("/referrals/admin", middleware.AdminAuth("referrals"), controller.AdminGetReferralInviterSummaries)
				adminRoute.GET("/referrals/admin/:id", middleware.AdminAuth("referrals"), controller.AdminGetReferralOverview)
				adminRoute.GET("/referrals/admin/:id/consume", middleware.AdminAuth("referrals"), controller.AdminGetInviteeConsumeReport)
				adminRoute.GET("/referrals/admin/:id/consume/models", middleware.AdminAuth("referrals"), controller.GetReferralModelConsumeReport)
				adminRoute.POST("/referrals/admin/:id/invitees", middleware.AdminAuth("referrals"), middleware.CriticalRateLimit(), controller.AdminAssignReferralInvitee)
				adminRoute.POST("/device/:id/ban", middleware.AdminAuth("devices"), controller.BanUserDevice)
				adminRoute.POST("/device/:id/unban", middleware.AdminAuth("devices"), controller.UnbanUserDevice)
				adminRoute.GET("/", middleware.AdminAuth("users"), controller.GetAllUsers)
				adminRoute.GET("/topup", middleware.AdminAuth("orders"), controller.GetAllTopUps)
				adminRoute.POST("/topup/complete", middleware.AdminAuth("orders"), controller.AdminCompleteTopUp)
				adminRoute.GET("/topup/:id/refund", middleware.AdminAuth("refunds"), controller.AdminPreviewEpayRefund)
				adminRoute.POST("/topup/:id/refund", middleware.AdminAuth("refunds"), middleware.CriticalRateLimit(), controller.AdminSubmitEpayRefund)
				adminRoute.GET("/invoices/admin", middleware.AdminAuth("invoices"), controller.AdminGetInvoiceRequests)
				adminRoute.POST("/invoices/admin/:id/review", middleware.AdminAuth("invoices"), middleware.CriticalRateLimit(), controller.AdminReviewInvoiceRequest)
				adminRoute.POST("/invoices/admin/:id/issue", middleware.AdminAuth("invoices"), middleware.CriticalRateLimit(), controller.AdminSetInvoiceURL)
				adminRoute.POST("/invoices/admin/:id/upload", middleware.AdminAuth("invoices"), middleware.CriticalRateLimit(), controller.AdminUploadInvoice)
				adminRoute.GET("/invoices/admin/:id/file", middleware.AdminAuth("invoices"), controller.AdminGetInvoiceDocument)
				adminRoute.GET("/search", middleware.AdminAuth("users"), controller.SearchUsers)
				adminRoute.GET("/:id/oauth/bindings", middleware.AdminAuth("users"), controller.GetUserOAuthBindingsByAdmin)
				adminRoute.DELETE("/:id/oauth/bindings/:provider_id", middleware.AdminAuth("users"), controller.UnbindCustomOAuthByAdmin)
				adminRoute.DELETE("/:id/bindings/:binding_type", middleware.AdminAuth("users"), controller.AdminClearUserBinding)
				adminRoute.GET("/:id", middleware.AdminAuth("users"), controller.GetUser)
				adminRoute.POST("/", middleware.AdminAuth("users"), controller.CreateUser)
				adminRoute.POST("/manage", middleware.AdminAuth("users"), controller.ManageUser)
				adminRoute.PUT("/", middleware.AdminAuth("users"), controller.UpdateUser)
				adminRoute.DELETE("/:id", middleware.AdminAuth("users"), controller.DeleteUser)
				adminRoute.DELETE("/:id/reset_passkey", middleware.AdminAuth("users"), controller.AdminResetPasskey)

				// Admin 2FA routes
				adminRoute.GET("/2fa/stats", middleware.AdminAuth("users"), controller.Admin2FAStats)
				adminRoute.DELETE("/:id/2fa", middleware.AdminAuth("users"), controller.AdminDisable2FA)
			}
		}

		// Subscription billing (plans, purchase, admin management)
		subscriptionRoute := apiRouter.Group("/subscription")
		subscriptionRoute.Use(middleware.UserAuth())
		{
			subscriptionRoute.GET("/plans", controller.GetSubscriptionPlans)
			subscriptionRoute.GET("/self", controller.GetSubscriptionSelf)
			subscriptionRoute.GET("/orders/:id/transfer", controller.TransferSubscriptionToWallet)
			subscriptionRoute.POST("/orders/:id/transfer", middleware.CriticalRateLimit(), controller.TransferSubscriptionToWallet)
			subscriptionRoute.POST("/balance/pay", middleware.CriticalRateLimit(), controller.SubscriptionRequestBalancePay)
			subscriptionRoute.POST("/epay/pay", middleware.CriticalRateLimit(), controller.SubscriptionRequestEpay)
			subscriptionRoute.POST("/stripe/pay", middleware.CriticalRateLimit(), controller.SubscriptionRequestStripePay)
		}
		subscriptionAdminRoute := apiRouter.Group("/subscription/admin")
		subscriptionAdminRoute.Use(middleware.AdminAuth("subscriptions"))
		{
			subscriptionAdminRoute.GET("/plans", controller.AdminListSubscriptionPlans)
			subscriptionAdminRoute.POST("/plans", controller.AdminCreateSubscriptionPlan)
			subscriptionAdminRoute.PUT("/plans/:id", controller.AdminUpdateSubscriptionPlan)
			subscriptionAdminRoute.PATCH("/plans/:id", controller.AdminUpdateSubscriptionPlanStatus)
			subscriptionAdminRoute.POST("/bind", controller.AdminBindSubscription)
			subscriptionAdminRoute.POST("/plans/:id/subscriptions/reset", controller.AdminResetPlanSubscriptions)

			// User subscription management (admin)
			subscriptionAdminRoute.GET("/users/:id/subscriptions", controller.AdminListUserSubscriptions)
			subscriptionAdminRoute.POST("/users/:id/subscriptions", controller.AdminCreateUserSubscription)
			subscriptionAdminRoute.POST("/users/:id/subscriptions/reset", controller.AdminResetUserSubscriptionsByPlan)
			subscriptionAdminRoute.GET("/user_subscriptions/:id/payment-review", middleware.RootAuth(), controller.AdminReviewSubscriptionPayment)
			subscriptionAdminRoute.POST("/user_subscriptions/:id/payment-review", middleware.RootAuth(), middleware.CriticalRateLimit(), controller.AdminReviewSubscriptionPayment)
			subscriptionAdminRoute.GET("/user_subscriptions/:id/refund", middleware.AdminAuth("refunds"), controller.AdminRefundSubscription)
			subscriptionAdminRoute.POST("/user_subscriptions/:id/refund", middleware.AdminAuth("refunds"), middleware.CriticalRateLimit(), controller.AdminRefundSubscription)
			subscriptionAdminRoute.POST("/user_subscriptions/:id/invalidate", controller.AdminInvalidateUserSubscription)
			subscriptionAdminRoute.DELETE("/user_subscriptions/:id", controller.AdminDeleteUserSubscription)
		}

		billingRoute := apiRouter.Group("/billing")
		billingRoute.Use(middleware.AdminAuth("billing"))
		{
			billingRoute.GET("/statistics", controller.GetBillingStatistics)
		}

		// Subscription payment callbacks (no auth)
		apiRouter.POST("/subscription/epay/notify", anonymousRequestBodyLimit, controller.SubscriptionEpayNotify)
		apiRouter.GET("/subscription/epay/notify", controller.SubscriptionEpayNotify)
		apiRouter.GET("/subscription/epay/return", controller.SubscriptionEpayReturn)
		apiRouter.POST("/subscription/epay/return", anonymousRequestBodyLimit, controller.SubscriptionEpayReturn)
		optionRoute := apiRouter.Group("/option")
		optionRoute.Use(middleware.RootAuth())
		{
			optionRoute.GET("/", controller.GetOptions)
			optionRoute.PUT("/", controller.UpdateOption)
			optionRoute.PUT("/model-pricing", controller.ApplyModelPrices)
			optionRoute.DELETE("/model-group", controller.DeleteModelGroup)
			optionRoute.GET("/client-ip-blacklist", controller.GetClientIPBlacklistSetting)
			optionRoute.PUT("/client-ip-blacklist", controller.UpdateClientIPBlacklistSetting)
			optionRoute.GET("/channel_affinity_cache", controller.GetChannelAffinityCacheStats)
			optionRoute.DELETE("/channel_affinity_cache", controller.ClearChannelAffinityCache)
			optionRoute.POST("/rest_model_ratio", controller.ResetModelRatio)
			optionRoute.PUT("/ai_translation/settings", controller.UpdateAITranslationSettings)
			optionRoute.POST("/ai_translation/generate", controller.GenerateAITranslations)
			optionRoute.POST("/migrate_console_setting", controller.MigrateConsoleSetting) // 用于迁移检测的旧键，下个版本会删除
		}

		// Custom OAuth provider management (root only)
		customOAuthRoute := apiRouter.Group("/custom-oauth-provider")
		customOAuthRoute.Use(middleware.RootAuth())
		{
			customOAuthRoute.POST("/discovery", controller.FetchCustomOAuthDiscovery)
			customOAuthRoute.GET("/", controller.GetCustomOAuthProviders)
			customOAuthRoute.GET("/:id", controller.GetCustomOAuthProvider)
			customOAuthRoute.POST("/", controller.CreateCustomOAuthProvider)
			customOAuthRoute.PUT("/:id", controller.UpdateCustomOAuthProvider)
			customOAuthRoute.DELETE("/:id", controller.DeleteCustomOAuthProvider)
		}
		performanceRoute := apiRouter.Group("/performance")
		performanceRoute.Use(middleware.RootAuth())
		{
			performanceRoute.GET("/stats", controller.GetPerformanceStats)
			performanceRoute.DELETE("/disk_cache", controller.ClearDiskCache)
			performanceRoute.POST("/reset_stats", controller.ResetPerformanceStats)
			performanceRoute.POST("/gc", controller.ForceGC)
			performanceRoute.GET("/logs", controller.GetLogFiles)
			performanceRoute.DELETE("/logs", controller.CleanupLogFiles)
		}
		ratioSyncRoute := apiRouter.Group("/ratio_sync")
		ratioSyncRoute.Use(middleware.RootAuth())
		{
			ratioSyncRoute.GET("/channels", controller.GetSyncableChannels)
			ratioSyncRoute.POST("/fetch", controller.FetchUpstreamRatios)
		}
		registerChannelRoutes(apiRouter)
		registerAuthzRoutes(apiRouter)
		apiRouter.GET("/token/user", middleware.CORS(), middleware.CriticalRateLimit(), middleware.TokenAuthReadOnly(), controller.GetTokenUser)
		tokenRoute := apiRouter.Group("/token")
		{
			tokenRoute.GET("/", middleware.UserOrOAuthAuth(model.OAuthScopeAPIKeysRead), controller.GetAllTokens)
			tokenRoute.GET("/access", middleware.UserOrOAuthAuth(model.OAuthScopeAPIKeysRead), controller.GetTokenAccessOverview)
			tokenRoute.GET("/search", middleware.UserOrOAuthAuth(model.OAuthScopeAPIKeysRead), middleware.SearchRateLimit(), controller.SearchTokens)
			tokenRoute.GET("/:id", middleware.UserOrOAuthAuth(model.OAuthScopeAPIKeysRead), controller.GetToken)
			tokenRoute.POST("/:id/key", middleware.UserOrOAuthAuth(model.OAuthScopeAPIKeysRead), middleware.CriticalRateLimit(), middleware.DisableCache(), controller.GetTokenKey)
			tokenRoute.POST("/", middleware.UserOrOAuthAuth(model.OAuthScopeAPIKeysWrite), controller.AddToken)
			tokenRoute.PUT("/", middleware.UserOrOAuthAuth(model.OAuthScopeAPIKeysWrite), controller.UpdateToken)
			tokenRoute.DELETE("/:id", middleware.UserOrOAuthAuth(model.OAuthScopeAPIKeysWrite), controller.DeleteToken)
			tokenRoute.POST("/batch", middleware.UserOrOAuthAuth(model.OAuthScopeAPIKeysWrite), controller.DeleteTokenBatch)
			tokenRoute.POST("/batch/keys", middleware.UserOrOAuthAuth(model.OAuthScopeAPIKeysRead), middleware.CriticalRateLimit(), middleware.DisableCache(), controller.GetTokenKeysBatch)
		}

		usageRoute := apiRouter.Group("/usage")
		usageRoute.Use(middleware.CORS(), middleware.CriticalRateLimit())
		{
			tokenUsageRoute := usageRoute.Group("/token")
			tokenUsageRoute.Use(middleware.TokenAuthReadOnly())
			{
				tokenUsageRoute.GET("/", controller.GetTokenUsage)
			}
		}

		redemptionRoute := apiRouter.Group("/redemption")
		redemptionRoute.Use(middleware.AdminAuth("redemptions"))
		{
			redemptionRoute.GET("/", controller.GetAllRedemptions)
			redemptionRoute.GET("/search", controller.SearchRedemptions)
			redemptionRoute.GET("/:id", controller.GetRedemption)
			redemptionRoute.GET("/:id/claims", controller.GetRedemptionClaims)
			redemptionRoute.POST("/", controller.AddRedemption)
			redemptionRoute.POST("/check-key", controller.CheckRedemptionKey)
			redemptionRoute.POST("/:id/restock", controller.RestockRedemption)
			redemptionRoute.PUT("/", controller.UpdateRedemption)
			redemptionRoute.DELETE("/invalid", controller.DeleteInvalidRedemption)
			redemptionRoute.DELETE("/:id", controller.DeleteRedemption)
		}
		logRoute := apiRouter.Group("/log")
		logRoute.GET("/", middleware.AdminAuth("logs"), controller.GetAllLogs)
		logRoute.GET("/request-snapshot", middleware.AdminAuth("snapshots"), controller.GetLogRequestSnapshot)
		logRoute.GET("/stat", middleware.AdminAuth("logs"), controller.GetLogsStat)
		logRoute.GET("/self/stat", middleware.UserAuth(), controller.GetLogsSelfStat)
		logRoute.GET("/channel_affinity_usage_cache", middleware.AdminAuth("logs"), controller.GetChannelAffinityUsageCacheStats)
		logRoute.GET("/search", middleware.AdminAuth("logs"), controller.SearchAllLogs)
		logRoute.GET("/self", middleware.UserAuth(), controller.GetUserLogs)
		logRoute.GET("/self/search", middleware.UserAuth(), middleware.SearchRateLimit(), controller.SearchUserLogs)

		systemTaskRoute := apiRouter.Group("/system-task")
		systemTaskRoute.Use(middleware.RootAuth())
		{
			systemTaskRoute.POST("/log-cleanup", controller.CreateLogCleanupSystemTask)
			systemTaskRoute.GET("/list", controller.ListSystemTasks)
			systemTaskRoute.GET("/current", controller.GetCurrentSystemTask)
			systemTaskRoute.GET("/:task_id", controller.GetSystemTask)
		}
		apiRouter.GET("/system-monitor", middleware.AdminAuth("monitoring"), controller.GatewayMonitorReport)
		apiRouter.GET("/system-monitor/resources", middleware.AdminAuth("monitoring"), controller.GatewayMonitorResources)
		apiRouter.GET("/system-monitor/ping", middleware.AdminAuth("monitoring"), controller.GatewayMonitorPing)
		systemInfoRoute := apiRouter.Group("/system-info")
		systemInfoRoute.Use(middleware.RootAuth())
		{
			systemInfoRoute.GET("/instances", controller.ListSystemInstances)
			systemInfoRoute.DELETE("/stale-instances", controller.DeleteStaleSystemInstances)
			systemInfoRoute.DELETE("/instances/:node_name", controller.DeleteStaleSystemInstance)
		}

		dataRoute := apiRouter.Group("/data")
		dataRoute.GET("/", middleware.AdminAuth("dashboard"), controller.GetAllQuotaDates)
		dataRoute.GET("/users", middleware.AdminAuth("dashboard"), controller.GetQuotaDatesByUser)
		// Hi AI and legacy Hi Codex clients read their usage chart with account:read tokens.
		dataRoute.GET("/self", middleware.UserOrOAuthAuth(model.OAuthScopeAccountRead), controller.GetUserQuotaDates)
		dataRoute.GET("/flow", middleware.AdminAuth("dashboard"), controller.GetAllFlowQuotaDates)
		dataRoute.GET("/flow/self", middleware.UserAuth(), controller.GetUserFlowQuotaDates)

		logRoute.Use(middleware.CORS(), middleware.CriticalRateLimit())
		{
			logRoute.GET("/token", middleware.TokenAuthReadOnly(), controller.GetLogByKey)
		}
		groupRoute := apiRouter.Group("/group")
		groupRoute.Use(middleware.AdminAuth("groups"))
		{
			groupRoute.GET("/", controller.GetGroups)
		}

		prefillGroupRoute := apiRouter.Group("/prefill_group")
		prefillGroupRoute.Use(middleware.AdminAuth("prefill"))
		{
			prefillGroupRoute.GET("/", controller.GetPrefillGroups)
			prefillGroupRoute.POST("/", controller.CreatePrefillGroup)
			prefillGroupRoute.PUT("/", controller.UpdatePrefillGroup)
			prefillGroupRoute.DELETE("/:id", controller.DeletePrefillGroup)
		}

		mjRoute := apiRouter.Group("/mj")
		mjRoute.GET("/self", middleware.UserAuth(), controller.GetUserMidjourney)
		mjRoute.GET("/", middleware.AdminAuth("tasks"), controller.GetAllMidjourney)

		taskRoute := apiRouter.Group("/task")
		{
			taskRoute.GET("/self", middleware.UserAuth(), controller.GetUserTask)
			taskRoute.GET("/", middleware.AdminAuth("tasks"), controller.GetAllTask)
			taskRoute.GET("/:task_id/media", middleware.TokenOrUserAuth(), controller.TaskMediaProxy)
		}

		vendorRoute := apiRouter.Group("/vendors")
		vendorRoute.Use(middleware.AdminAuth("vendors"))
		{
			vendorRoute.GET("/", controller.GetAllVendors)
			vendorRoute.GET("/search", controller.SearchVendors)
			vendorRoute.GET("/:id", controller.GetVendorMeta)
			vendorRoute.POST("/", controller.CreateVendorMeta)
			vendorRoute.PUT("/", controller.UpdateVendorMeta)
			vendorRoute.DELETE("/:id", controller.DeleteVendorMeta)
		}

		modelsRoute := apiRouter.Group("/models")
		modelsRoute.Use(middleware.AdminAuth("models"))
		{
			modelsRoute.GET("/openrouter", controller.GetOpenRouterModelsCatalog)
			modelsRoute.PUT("/openrouter/metadata", controller.UpdateOpenRouterMetadata)
			modelsRoute.POST("/openrouter/descriptions", controller.GetOpenRouterModelDescriptions)
			modelsRoute.POST("/openrouter/translate", controller.TranslateModelMetadataToChinese)
			modelsRoute.GET("/sync_upstream/preview", controller.SyncUpstreamPreview)
			modelsRoute.POST("/sync_upstream", controller.SyncUpstreamModels)
			modelsRoute.GET("/missing", controller.GetMissingModels)
			modelsRoute.GET("/", controller.GetAllModelsMeta)
			modelsRoute.GET("/search", controller.SearchModelsMeta)
			modelsRoute.GET("/:id", controller.GetModelMeta)
			modelsRoute.POST("/", controller.CreateModelMeta)
			modelsRoute.PUT("/", controller.UpdateModelMeta)
			modelsRoute.DELETE("/:id", controller.DeleteModelMeta)
		}

		// Deployments (model deployment management)
		deploymentsRoute := apiRouter.Group("/deployments")
		deploymentsRoute.Use(middleware.AdminAuth("deployments"))
		{
			deploymentsRoute.GET("/settings", controller.GetModelDeploymentSettings)
			deploymentsRoute.POST("/settings/test-connection", controller.TestIoNetConnection)
			deploymentsRoute.GET("/", controller.GetAllDeployments)
			deploymentsRoute.GET("/search", controller.SearchDeployments)
			deploymentsRoute.POST("/test-connection", controller.TestIoNetConnection)
			deploymentsRoute.GET("/hardware-types", controller.GetHardwareTypes)
			deploymentsRoute.GET("/locations", controller.GetLocations)
			deploymentsRoute.GET("/available-replicas", controller.GetAvailableReplicas)
			deploymentsRoute.POST("/price-estimation", controller.GetPriceEstimation)
			deploymentsRoute.GET("/check-name", controller.CheckClusterNameAvailability)
			deploymentsRoute.POST("/", controller.CreateDeployment)

			deploymentsRoute.GET("/:id", controller.GetDeployment)
			deploymentsRoute.GET("/:id/logs", controller.GetDeploymentLogs)
			deploymentsRoute.GET("/:id/containers", controller.ListDeploymentContainers)
			deploymentsRoute.GET("/:id/containers/:container_id", controller.GetContainerDetails)
			deploymentsRoute.PUT("/:id", controller.UpdateDeployment)
			deploymentsRoute.PUT("/:id/name", controller.UpdateDeploymentName)
			deploymentsRoute.POST("/:id/extend", controller.ExtendDeployment)
			deploymentsRoute.DELETE("/:id", controller.DeleteDeployment)
		}
	}
}
