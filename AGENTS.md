# AGENTS.md — Project Conventions for new-api

DO NOT send optional commentary

## Overview

This is an AI API gateway/proxy built with Go. It aggregates 40+ upstream AI providers (OpenAI, Claude, Gemini, Azure, AWS Bedrock, etc.) behind a unified API, with user management, billing, rate limiting, and an admin dashboard.

## Tech Stack

- **Backend**: Go 1.22+, Gin web framework, GORM v2 ORM
- **Frontend**: React 19, TypeScript, Rsbuild, Base UI, Tailwind CSS
- **Databases**: SQLite, MySQL, PostgreSQL (all three must be supported)
- **Cache**: Redis (go-redis) + in-memory cache
- **Auth**: JWT, WebAuthn/Passkeys, OAuth (GitHub, Discord, OIDC, etc.)
- **Frontend package manager**: Bun (preferred over npm/yarn/pnpm)

## Architecture

Layered architecture: Router -> Controller -> Service -> Model

```
router/        — HTTP routing (API, relay, dashboard, web)
controller/    — Request handlers
service/       — Business logic
model/         — Data models and DB access (GORM)
relay/         — AI API relay/proxy with provider adapters
  relay/channel/ — Provider-specific adapters (openai/, claude/, gemini/, aws/, etc.)
middleware/    — Auth, rate limiting, CORS, logging, distribution
setting/       — Configuration management (ratio, model, operation, system, performance)
common/        — Shared utilities (JSON, crypto, Redis, env, rate-limit, etc.)
dto/           — Data transfer objects (request/response structs)
constant/      — Constants (API types, channel types, context keys)
types/         — Type definitions (relay formats, file sources, errors)
i18n/          — Backend internationalization (go-i18n, en/zh)
oauth/         — OAuth provider implementations
pkg/           — Internal packages (cachex, ionet)
web/default/   — Default frontend (React 19, Rsbuild, Base UI, Tailwind)
  web/default/src/i18n/ — Frontend internationalization (i18next, zh/en/fr/ru/ja/vi)
```

## Project Index

Keep this index current. Whenever directories, major modules, routing boundaries, frontend structure, scripts, or other index-worthy project content changes, update this `AGENTS.md` in the same change so future agents can understand the project quickly.

### Root Files

- `main.go` — application bootstrap: loads `.env`, initializes settings, DB, Redis, i18n, OAuth providers, background jobs, routers, analytics injection, and HTTP server.
- `.env.example` — supported environment variable template. Update it whenever env vars are added, removed, renamed, or semantics change.
- `go.mod` / `go.sum` — Go module dependencies.
- `Dockerfile`, `Dockerfile.dev`, `docker-compose.yml`, `docker-compose.dev.yml`, `new-api.service` — container and service deployment entry points.
- `makefile` — build targets for the backend and default frontend.
- `README*.md`, `LICENSE`, `NOTICE`, `THIRD-PARTY-LICENSES.md` — public docs and compliance files. Protected project attribution rules apply.
- `VERSION` — build/version input used by build scripts when present.
- `AGENTS.md` / `CLAUDE.md` — agent-facing project conventions. Keep this file as the source of truth for agent indexing.

### Backend Directories

- `router/` — Gin route registration for API, relay, dashboard, web assets, setup, and OAuth routes.
- `controller/` — HTTP handlers and request orchestration for users, tokens, channels, relay, billing, tasks, subscriptions, pricing, model sync, OAuth callbacks, and admin operations.
- `service/` — business logic for quota, billing, relay conversion helpers, token counting, notifications, tasks, payments, subscriptions, channel selection, compatibility transforms, and external calls.
- `model/` — GORM models, migrations, DB initialization, cache-backed lookups, setup state, users, channels, tokens, logs, pricing, subscriptions, vendors, and options.
- `relay/` — provider relay core plus channel adaptors. `relay/channel/` contains provider-specific implementations such as OpenAI, Claude, Gemini, AWS, Azure, Ali, Ollama, and others; `relay/channel/openai_compat/` contains shared OpenAI-compatible request/response bridging helpers.
- `middleware/` — Gin middleware for auth, logging, CORS, rate limiting, request IDs, distribution, cache, and context handling.
- `dto/` — request/response DTOs for OpenAI, Claude, Gemini, audio, images, rerank, realtime, tasks, pricing, channels, and related APIs.
- `setting/` — runtime configuration domains: operation, system, model, ratio, billing, performance, console, payment, reasoning, and config registry.
- `common/` — shared infrastructure: JSON wrappers, env helpers, Redis, crypto, HTTP/TLS, quota utilities, rate limits, system monitor, disk cache, SSRF protection, email, logging helpers, and constants.
- `constant/` — stable constants for API types, channels, contexts, endpoint types, Azure, cache keys, tasks, finish reasons, setup, and environment-backed runtime values.
- `types/` — cross-layer type definitions for relay formats, channel errors, file data/sources, request metadata, sets, maps, and pricing.
- `oauth/` — OAuth provider registry and implementations for GitHub, Discord, LinuxDo, OIDC, and generic/custom providers.
- `i18n/` — backend i18n setup and locale YAML files.
- `logger/` — logging setup and helpers.
- `pkg/` — internal reusable packages: `billingexpr` for dynamic billing expressions, `cachex` for hybrid cache primitives, `ionet` for io.net integrations, and `perf_metrics` for performance metrics.

### Frontend Directories

- `web/default/` — primary React 19 + TypeScript frontend using Rsbuild, Base UI-style components, Tailwind CSS, TanStack Router/Query/Table, and Bun scripts.
- `web/default/src/components/` — reusable UI primitives, layout shell, navigation, theme controls, dialogs, form helpers, and shared widgets.
- `web/default/src/features/` — feature modules for auth, channels, models, pricing, profile, redemption codes, service status, system settings, usage logs, users, and wallet.
- `web/default/src/i18n/` — i18next configuration and locale JSON files for `en`, `zh`, `fr`, `ja`, `ru`, and `vi`.
- `web/default/src/routes/` — TanStack Router route tree and page entry points.
- `web/default/src/assets/`, `context/`, `hooks/`, `lib/`, `stores/`, `types/` — frontend assets, providers, reusable hooks, utilities, state, and shared types.

### Integration and Support Directories

- `electron/` — Electron desktop wrapper; sets data directory, port, and SQLite path for local packaged usage.
- `.github/` — repository automation, workflows, and GitHub metadata.
- `.agents/` — local agent skills and project-specific assistant resources.
- `docs/` — additional local documentation.
- `bin/` — local binary/output directory when present.

### Operational Index

- The built-in public homepage in `web/default/src/features/home/ocean-home.tsx` uses live `/api/pricing` data, a scroll-driven Three.js dive in `ocean-scene.tsx` and `ocean-renderer.ts` with procedural water, sky, light shafts and bubbles in `ocean-water.ts`, with Cormorant Garamond and selected ZCOOL XiaoWei font ranges in `ocean-type.css`, and Hi AI client marks in `assets/`. Site & Branding → System Information manages HomeDownloadURL, HomeQQGroup and HomeQQInviteURL via options. GET /api/status publishes them as home_download_url, home_qq_group and home_qq_invite_url. Empty values hide individual actions. The header keeps notifications available without opening prompts on arrival. Admin-provided home content retains precedence.
- The web router serves the SPA shell with no-store, caches fingerprinted static files immutably, and returns non-cacheable 404s for missing bundles. The HTML bootstrap and router error UI share a session-scoped reload guard for failed Rsbuild assets. A failed background API query should not redirect the whole app to /500.

- Group ratios → Pricing groups → Smart routing uses GET/PUT `/api/channel/group-routing?group=...` (ChannelRead/ChannelWrite). `model/group_routing.go` stores group-local priorities and weights in `group_routes`, merges the final user samples from `perfmetrics.RecordRelaySample` with streaming probes via shared `route_deltas`, and ranks eligible channels for cache and DB selection. `controller/group_routing.go` dispatches probes and root email alerts on master nodes. `pkg/availability` shares success percentages and bounded TTFT histogram medians between routing and service status. Both use `RelayInfo.StreamTTFT` and the same upstream error classification. Probes use channel test accounting and incur upstream costs. The opt-in policy supersedes affinity selection for managed groups. See `docs/group-routing.md` for thresholds, failover, sampling and rollback.

- Console billing statistics use Monday at local midnight through now for the current week.

- Relay content checks in `controller/relay.go` return English 403 messages with Chinese translations for local sensitive words, moderation blocks and failed checks in closed mode. `service/sensitive.go` includes the matched keyword in both languages in the response and usage log. `service/moderation.go` lists only the categories flagged by the provider and selected in `ModerationBlockCategories` in the rejection message and usage log. Custom categories retain their configured names. Scores are diagnostic only.

- The public Service Status page keeps the overall metrics and timeline above a single column of groups on all screen sizes. Each group pairs a request timeline with a horizontal strip of IQ Test thumbnails when available, including groups with only test results. Legacy `/iq-test` redirects to `/service-status`. Rate-limited `GET /api/iq-test` returns the newest 20 visible illustrations per group, including model, requested reasoning effort, finish time and upstream duration. Channels → More → IQ Test uses `GET/PUT /api/channel/iq-test` with `authz.ChannelOperate` to manage the `PelicanTestSchedule` list (legacy single objects are readable). Each group/model pair has an editable prompt, reasoning effort, and optional 1–10080 minute timer. Enabling queues a run. `POST /api/channel/iq-test/run` queues a saved target even with its timer disabled. Manual and scheduled IQ tests each have a 10-minute timeout. Active jobs deduplicate by target. The master runner dispatches distinct IQ targets concurrently with a separate lease per group/model pair, calculating due times from scheduled completions independently of manual runs. Administrators page through `GET /api/channel/iq-test/results` and POST to `/api/channel/iq-test/results/:id/:action` (hide/show/delete). Task state stores the encoded group or a hidden marker. Deletion clears the result while retaining schedule history. `controller/pelican.go` uses the channel test adapter and its root test accounting, so upstream calls incur costs. `service/pelican.go` preserves the assistant's self-contained HTML (including inline SVG, CSS, canvas and scripts) in `system_tasks.result`, removing only surrounding Markdown fences. Treat result HTML as untrusted. Both admin and public previews use a script-enabled sandboxed iframe without same-origin access and a restrictive resource policy. Never inject results into the host DOM. For preview only, `web/default/src/features/iq-test/svg-script.ts` escapes tag-like less-than signs in inline SVG scripts (e.g. `i<count`) so the HTML parser preserves animation code. HTML scripts, CDATA and stored results stay unchanged. Gallery arrows stay fixed while pressed and jump one page per click. Public and admin previews share the viewport observer in `use-visible-preview.ts`. A work mounts its sandbox after 100 ms of visibility and releases it when scrolled out or the tab is hidden. Enlarging a work suspends every thumbnail across groups. Admin confirmation dialogs suspend result previews. Returning visible animations restart, and manual stop and reduced-motion preferences are preserved. Previews scale a fixed stage using the artwork SVG viewBox or canvas dimensions when available and 960x540 otherwise. Thumbnails center and crop the stage to cover a 16:9 frame. Expanded and admin views fit the whole stage. Previews retain generated controls. Renderer instructions request artwork without overlays and automatic looping for animations. The user prompt is preserved alongside separate renderer instructions for Chat and Responses. The gallery labels static images and respects reduced motion with playback controls, and supports group filters and keyboard navigation. Disabling scheduling keeps past results public.

- Native OpenAI-compatible Responses SSE settlement reads upstream usage from completed, incomplete, failed, and cancelled terminal events. When usage is missing, it estimates generated text, tool argument, reasoning, and refusal tokens, and can estimate input for streams that started without an explicit upstream failure. Channel-adjusted usage bypasses local estimates.

- Relay error logs and text consumption logs with both zero billed quota and zero accounted tokens include an admin request snapshot in `other.admin_info.request_snapshot`. The admin usage-log list requests `include_request_snapshot=false` and fetches saved snapshots from the admin-only `/api/log/request-snapshot` endpoint when details open. At every request size, Chat/Claude messages, Responses input and Gemini contents retain only the last user turn and subsequent tool traffic. Text, URLs and tool data retain original values except for recognized credential fields and API key patterns. Inline Base64 and multipart raster images appear as numbered references with local data URLs in `images` for click-to-expand previews. The combined body budget is 2 MiB including up to 1.5 MiB of images. Larger images are downscaled when possible, and oversized text keeps a tail preview. `body_truncated` flags loss or resizing within the retained turn. Prior logs contain only the data saved at request time.

- Per-channel opt-in text usage adjustment is stored at `channels.setting.usage_adjustment`. `service/usage_adjustment.go` samples cache/output percentage ranges once per upstream response and rewrites recognized JSON/SSE usage before parsing, preserving total input while transferring cache-read differences to ordinary input. Client usage and settlement share the adjusted counts; original/adjusted counts, rules, and before/after quota amounts are admin-only under `other.admin_info.usage_adjustment`. The original amount is evaluated with the same request pricing without settling again; unavailable historical or unmatched amounts remain absent. Configuration, protocol scope, limits and rollback are documented in `docs/usage-adjustment.md`; dedicated audio/image/task/realtime routes are outside this feature.

- Environment variables are loaded from `.env` via `godotenv.Overload(".env")` in `main.go`; application code reads them primarily through `common.InitEnv()`, `common.GetEnvOrDefault*`, direct `os.Getenv`, and frontend `VITE_` variables.
- Playground image attachments upload through `/pg/upload-image`, which forwards multipart files to the configured image host using `IMAGE_HOST_UPLOAD_URL`, `IMAGE_HOST_AUTH_HEADER`, `IMAGE_HOST_AUTH_VALUE`, `IMAGE_HOST_FIELD_NAME`, and `IMAGE_HOST_RESPONSE_URL_PATH`; defaults mirror the sibling `imageweb` gallery upload.
- Global client IP blocking is controlled by `client_ip_setting.blacklist_enabled`, `client_ip_setting.blacklist`, and `client_ip_setting.trusted_proxies`. It blocks web, login, admin, and relay requests before authentication, with only `/api/status` exempt. Trusted proxies must be explicitly configured before forwarded IP headers are used. This is separate from per-token IP whitelists and SSRF outbound target filtering; see `docs/client-ip-blacklist.md`.
- Default-frontend registrations and logins may send `X-Device-Fingerprint`; the backend stores only its HMAC in `user_devices`. Administrators manage devices through `/api/user/device`, whose list reports and filters fingerprints or registration IPs shared by multiple users. Banning a fingerprint blocks requests carrying it and disables every associated user and token; unbanning does not restore those accounts or tokens.
- Administrators can query `/api/user/registration-statistics` to view zero-filled user registration counts grouped by day, month, or year. The statistics use `users.created_at`, include soft-deleted users for historical accuracy, and bound the requested range by granularity.
- Phone verification registration is controlled by `PhoneRegisterEnabled` and sends verification codes through `/api/sms/verification`; Aliyun SMS options use `SMSVerificationEnabled`, `SMSAccessKeyId`, `SMSAccessKeySecret`, `SMSSignName`, `SMSTemplateCode`, `SMSTemplateParam`, `SMSSchemeName`, `SMSCodeLength`, `SMSValidTime`, and `SMSInterval`.
- Database support must remain SQLite, MySQL, and PostgreSQL compatible. Check `model/main.go` for DB selection, migration, quoting, and boolean compatibility helpers.
- Redis is optional. `REDIS_CONN_STRING` enables Redis; memory cache can also be enabled independently with `MEMORY_CACHE_ENABLED`.
- Relay clients (direct, HTTP proxy and SOCKS proxy) bound the wait for upstream response headers with `RELAY_RESPONSE_HEADER_TIMEOUT` (default 1800 seconds; 0 disables); subsequent streaming is unaffected. TLS configs are cloned per transport. Access logs redact query credentials and omit OAuth query strings without modifying requests. `model/gorm_logger.go` redacts SQL parameters and database driver error values unless `DEBUG=true`; `SQL_SLOW_THRESHOLD_MS` controls slow-query logging (default 200 ms; 0 disables).
- SQLite startup applies WAL, a driver-compatible 30-second busy timeout and immediate transactions to default and custom `SQLITE_PATH` values, including Electron paths. Explicit `_pragma` and `_txlock` DSN options are retained; legacy `_busy_timeout` is translated. Notification limits use elapsed windows rather than clock-hour keys, with atomic Redis updates and serialized in-memory counters.
- Background jobs include option sync, quota data updates, channel tests, channel upstream model updates, Codex credential refresh, subscription quota reset, Midjourney/task polling, and optional batch updates.
- The classic frontend has been removed. Legacy `theme.frontend` values are automatically normalized to `default`; new functionality targets only `web/default` and does not require Classic synchronization.
- Desktop OAuth PKCE integration is documented in `docs/desktop-oauth-pkce.md`: fixed public clients `hi-ai` (`Hi AI`), legacy `hi-codex` (also displayed as `Hi AI`), and `dreamfactory` (`DreamFactory`); existing legacy access tokens and authorization requests remain valid, and token exchange must use the exact original client ID, canonical scopes `api_keys:read account:read` (URL-encoded as `api_keys%3Aread%20account%3Aread` and accepted in either order), Authorization Code + PKCE S256 over loopback `127.0.0.1`/`::1`, browser consent at `/oauth/authorize`, API endpoints `/api/oauth/authorize`, `/api/oauth/authorize/decision`, `/api/oauth/token`, `/api/oauth/api-keys`, and `/api/oauth/account`, 10-minute authorization requests, 2-minute one-time codes, and 30-day access tokens without refresh tokens. OAuth access tokens are dedicated `oa-...` bearer login credentials (not API keys and never `model.Token` rows); `/api/oauth/api-keys` returns all non-deleted API keys with complete `sk-...` values and `Cache-Control: no-store`, while `/api/oauth/account` returns the current `userid`, `username`, raw quota units, and active subscription snapshots (including `unlimited`/`plan_missing`, with `amount_remaining:null` for unlimited and `plan:null` when `plan_missing:true`) for polling, with eventually consistent `used_quota`.
- Desktop OAuth clients reuse the existing `/api/token/` API-key management endpoints and `/api/user/self/groups`. `UserOrOAuthAuth` opts only these routes into OAuth: `api_keys:read` permits list/search/detail/key reveal and available-group queries; optional `api_keys:write` permits create, full edit (including group), status changes, and single/batch deletion. Request write permission alongside the two required read scopes through browser consent; existing read-only tokens do not gain it automatically. Explicit OAuth credentials never fall back to session rights, and ordinary account/admin/relay routes retain their original auth. No dedicated OAuth group endpoints exist. `PUT /api/token/` remains a full update: clients must send the complete editable configuration. See `docs/desktop-oauth-pkce.md` for the endpoint table and client contract.
- The public `/service-status` page and `GET /api/service-status` endpoint default to hourly (24 buckets), with an optional daily (90 buckets) view, and display request counts, success rates, and median time-to-first-token for the whole site and user groups across all models. The group and overall metrics and timeline points expose cache_hit_rate as a percentage of total input tokens read from cache. Operations → Monitoring & Alerts controls `perf_metrics_setting.show_cache_hit_rate` (default false). When disabled, the public snapshot sets `show_cache_hit_rate` to false and nulls rates for the overall metrics, groups and all timeline points without stopping collection. Successful samples with valid usage add input_tokens and cache_read_tokens to perf_metrics. Claude input includes both cache reads and writes, only reads count as hits, and old buckets without token counters contribute no weight. Missing input is reported as null. Request counts share the rankings display multiplier and stable jitter settings. TTFT samples are accumulated into fixed bounded histogram intervals and persisted in `perf_metric_ttft_bins`; the public median is derived from those intervals without storing raw request samples. Historical `perf_metrics` rows without histogram data report no median instead of falling back to an average. Each node flushes deltas including the active bucket on the configured interval (default five minutes) and on graceful shutdown. Queries include local unflushed samples, and the endpoint remains rate-limited with capped public dimension output while reporting the full active counts.
- Usage-log summaries expose cache reads and writes separately for overall and per-model usage, with `cache_tokens` remaining their combined value. Cache writes use `other.cache_write_tokens` with a fallback to legacy cache-creation fields. Anthropic `prompt_tokens` already excludes cache reads and writes, identified by `other.usage_semantic` or the legacy `other.claude` marker; other prompt counts subtract their cache components to show uncached input. Anthropic TPM and new `quota_data.token_used` exports for `/rankings` include both cache counts once. Previously exported buckets retain their stored totals because `quota_data` has no cache breakdown.
- Video generation uses `POST /v1/video/generations`, `GET /v1/video/generations/:task_id`, and `GET /v1/video/generations/:task_id/content` as the canonical endpoints; `/v1/videos` aliases remain for OpenAI compatibility. Unified request fields include `seconds`, `size`, `image(s)`, URL-only `input_video(s)`, `fps`, `seed`, `negative_prompt`, `generate_audio`, and `metadata`; legacy `input_video_seconds` aliases are accepted but are not trusted for billing. Models with `billing_setting.billing_mode = video_seconds` use `billing_setting.video_price` for resolution-based output USD/second pricing plus optional input-content and input-video charges. When an input-video per-second price is configured, the backend detects duration from MP4/MOV, WebM, or VOD HLS metadata using SSRF-protected, byte- and request-bounded range probes and bills the ceiling of the detected total seconds.
- Advanced Custom channels can define `advanced_custom.video_task` rules for asynchronous video submission, polling, authentication, JSON request templates, GJSON response paths, and status conversion. The task adaptor is implemented in `relay/channel/task/advancedcustom/`; keep its configuration contract synchronized with the default frontend editor and `docs/video-generation-api.md`.
- SD99 is a dedicated video-only channel (type `59`) implemented in `relay/channel/task/sd99/`, using `/v1/videos` and model `video-sd-2.0(TC)`. It preserves nested metadata, supports HTTPS image/video/audio references, probes the source duration before billing `duration=-1` edits, never automatically retries a submitted POST, and proxies direct results or authenticated `/content` downloads with the task's saved key. Configure explicit per-call or video-seconds retail pricing; upstream Token costs are not inferred. See `docs/sd99-video.md` for administration and `docs/sd99-video-api.md` for the client API, with ten JSON examples and a standard-library Python client in `docs/examples/sd99/`.
- The native xAI channel supports Chat Completions, Responses, Responses Compact, Grok Imagine image generation/editing, and asynchronous Grok Imagine video generation/editing/extension. Video task handling lives in `relay/channel/task/xai/`; keep model names and request mappings synchronized with `docs/xai-channel.md`, `docs/video-generation-api.md`, and the official `https://docs.x.ai/llms.txt` catalog.
- MiniMax video tasks use the Hailuo task adaptor in `relay/channel/task/hailuo/`. `MiniMax-H3` routes to `/minimax/v2/video_generation` and `/minimax/v2/query/video_generation/{task_id}` with the v2 `content` schema, H3 resolution/duration/ratio validation, optional media references and callback options from `metadata`, and direct result URLs; legacy Hailuo models continue using the v1 endpoints. New API client configuration and request examples are documented in `docs/minimax-h3-new-api.md`.
- VolcEngine (`ChannelTypeVolcEngine`, type `45`) serves Doubao Seedream image models (`doubao-seedream-5-5-261028`, `seedream-5-5`, `doubao-seedream-5-0-pro-260628`, `doubao-seedream-5-0-flash-260915`, `doubao-seedream-5-0-lite-260128`, `doubao-seedream-5-0-260128`, `doubao-seedream-4-5-251128`, `doubao-seedream-4-0-250828`) via `relay/channel/volcengine/image.go` on OpenAI-compatible `POST /v1/images/generations` and `POST /v1/images/edits` (JSON + multipart upload to lowercase `data:image/<mime>;base64,...`). It forwards to `<base_url>/api/v3/images/generations` (deduplicating trailing `/api/v3` so official Ark or Ark-compatible third-party relays like `https://api.apikey.fan` work directly, with `base_url` directly editable in the channel drawer), supports Seedream 5.5 high-res `[921600, 8294400]` pixels (`2880x2880` / `3840x2160`), native RGBA (`background: auto|transparent|opaque`), layer decomposition (`layer_decomposition_options.max_images` in `[2, 100]` and rich-text OCR `text_recognition`, rejecting `background`), `safety_identifier` (falling back to OpenAI `user`), `image_urls`/`images`/`image_url` aliases, `output_format` (`jpg`→`jpeg`, `webp`→`png`) normalization, aspect-ratio `size` + `resolution` (`1K`/`1.5K`/`2K`/`3K`) mapping, and preserves full upstream layer/OCR/usage response fields.
- The public integration guide for the unified video endpoints, request aliases, polling responses, content download, remix, limits, and examples is `docs/video-generation-api.md`; keep it synchronized when the video API contract changes.
- Referral rewards combine the existing fixed registration reward (`QuotaForInviter`, accumulated in `users.aff_quota` / `users.aff_history`) with top-up commissions configured by `payment_setting.referral_commission_rate` (0–100%). Successful direct top-ups and externally paid subscription orders create one idempotent `referral_commissions` ledger entry for the inviter based on the invitee's paid amount converted to quota (subscriptions: epay/CNY `money ÷ Price` → USD then `* QuotaPerUnit`; Stripe/Creem/Waffo subscription money already USD; recharges keep provider-specific rules). Balance-paid subscriptions are excluded from both commission and credited-balance aggregates to avoid double-counting wallet recharges. `GET /api/user/referrals` reports successful billable payment counts and credited quota from `top_ups` (recharges with `amount > 0`, plus external subscription companion rows with `amount = 0` and `money > 0`, excluding balance payments) independently of whether a commission was generated, while commission totals and timestamps come from `referral_commissions`; invitee lifetime consumption is summed from `users.used_quota`; date-filtered invitee activity (top-ups, credited balance, commission, consumption) uses `GET /api/user/referrals/consume` and admin `:id/consume` — range consumption from `quota_data`, not request logs; admin user list invite info uses live invitee counts and registration rewards plus commission totals; admins can bind invitees via `POST /api/user/referrals/admin/:id/invitees` (sets `inviter_id` only, no registration reward); users claim registration rewards through `/api/user/aff_transfer` and top-up commissions through `/api/user/referrals/claim`. The wallet card links to the unified `/referrals` page rather than claiming rewards inline.
- Referral consumption drill-down uses `GET /api/user/referrals/consume/models` and admin `GET /api/user/referrals/admin/:id/consume/models`, with required positive `start_timestamp` / `end_timestamp`, optional `invitee_id`, and model pagination. Both aggregate persisted `quota_data` over the same half-open interval (up to 366 days) as the invitee activity report; omitting `invitee_id` includes all invitees across user pages, including historical consumption from soft-deleted users. Explicit invitees must belong to the selected inviter. The shared `InviteeConsumeCard` and `ModelConsumeDialog` expose these reports in both the self-service referrals page and admin user referral drawer, showing model quota, requests, tokens, and consumption share; queries live in `model/referral_consume.go` and `controller/referral_consume.go`.
- Completed recharge and externally paid subscription orders are exposed at `/orders`; pending, failed, expired, and balance-paid subscription orders are omitted. Invoicing and refunds are mutually exclusive per order. Pending, approved and issued invoice requests block refunds until rejection. Pending, uncertain and successful refunds block invoicing. Invoice approval and issuance recheck all original orders under lock. A rejected combined submission can return `unavailable_top_up_ids` for the owner to review the remaining selection. Users can select up to 100 eligible orders, combine their actual paid amounts, and submit an invoice title. Administrators manage requests at `/invoice-management`, approve or reject them, then provide an HTTP/HTTPS PDF download URL. Invoice metadata, the URL, and recharge-order snapshots are stored in the cross-database `invoice_requests` and `invoice_request_items` tables.
- Admin-only `/order-management` and Wallet → Order History share top-up completion and Epay refund actions. `GET /api/user/topup` filters by merchant order number (`keyword`), exact `username`, and positive `user_id`. Only administrators can preview and confirm via `GET/POST /api/user/topup/:id/refund`. Customer `/orders` shows only successful refunds and their net amount. V1 purchases snapshot their original price, merchant, verified trade, payment and wallet position. `payment_setting.epay_refund_enabled` requires HTTPS, the existing V1 merchant ID and key, and online node readiness via system instance heartbeats. Batch updates remain supported. Each node holds a durable guard per busy wallet until the final delta commits in `FlushBatchUpdates`. `model/topup_refund.go` calculates FIFO usage at the undiscounted purchase price, deducts a 1% fee from the remaining refundable payment (half up to whole fen), reserves unused credits against invoicing and commission claims, and records attempts in `top_up_refunds`. Always count fresh funds in `users.wallet_credits` via `walletCreditUpdates` or `GrantUserQuota`, reserving `IncreaseUserQuota` for prior debit reversals. `wallet_in_flight` blocks refunds while requests settle. `service/epay_refund.go` posts only to V1 `/api.php?act=refund` with the merchant order number and net amount. Code 0 succeeds. Ambiguous responses stay held for manual reconciliation without retries. Refresh reads local order state. See `docs/epay-refunds.md` for setup, reporting, and root reconciliation via `/api/user/refunds`.
- Default frontend build output is embedded from `web/default/dist`.
- Availability metrics classify final relay failures through `service.IsUpstreamAvailabilityError`. Client input/validation errors, local prechecks, client cancellations, and recognized upstream moderation rejections are excluded from both request and success counts, including explicit image guardrail rejections wrapped as generic server/API errors with original HTTP 400. Upstream transport/response failures, credentials/permissions, and rate limits remain failures. Classification uses the original status before channel remapping and leaves retries and billing unchanged. Channel error logs use each attempt's selected group when available and retain the upstream error type and symbolic status in `other.admin_info` when present. Historical reclassification requires retained request logs and retry deduplication.
- `.github/workflows/docker-image-branch.yml` publishes the cooper branch through one native `linux/amd64` job for the Ubuntu x86-64 cluster. The same image receives the branch tag and a UTC date/commit version tag; retain digest signing, provenance and SBOM. New runs cancel older runs for the same branch. No automatic server deployment occurs.
- Anthropic channel request conversion and Responses output conversion use the independent `relaykit/` module imported from local `main` commit `789c97019`, with the numeric tool-argument precision fix from `4d962e464`. `relay/channel/claude/official_conversion.go` bridges existing host DTOs, configuration, model suffixes, and SSRF-protected media loading to the module. Responses requests convert directly to Messages; reasoning capabilities and response streaming follow that snapshot rather than the former custom 5.5 patch. Native Messages requests without suffix modifiers retain their native controls. Request-body passthrough bypasses conversion, and channel parameter overrides run afterward. Build `relaykit/` independently with `GOWORK=off go build ./...`; Docker dependency stages must copy its module files before downloading dependencies.
- DeepSeek channels select upstream paths by the exact official host `api.deepseek.com`: official Chat Completions uses `/chat/completions`, Responses uses `/responses`, Messages uses `/anthropic/v1/messages`, and legacy FIM Completions retains `/beta/completions`. Third-party hosts use `/v1/chat/completions`, `/v1/responses`, `/v1/messages`, and `/v1/completions` respectively. Configure the shared service base URL (host plus any common gateway prefix), not a complete endpoint; a trailing `/v1` is de-duplicated for every protocol. Routing preserves query parameters and Bearer authentication and never mutates the shared channel base URL.
- Frontend environment variables must use the `VITE_` prefix. Prefer Bun commands inside `web/default/`.
- `PUT /api/user/self` accepts partial profile/password updates: an omitted username is preserved, while an explicitly empty username is rejected. Password changes require the current password and a new password of 8–20 characters; identity and privileged fields always come from the authenticated account rather than the request body.
- Per-channel and per-tag time-ranged usage statistics are served by `GET /api/channel/:id/usage` and `GET /api/channel/tag/usage` under `authz.ChannelRead`, requiring positive half-open `[start_timestamp, end_timestamp)` bounds up to 366 days. `model/channel_usage.go` aggregates persisted `quota_data` rows (using composite index `idx_qdt_channel_created`) merged with unflushed in-memory `CacheQuotaData` on the current node, returning totals, hourly buckets, per-model breakdowns, and (for tags) per-channel summaries. In `web/default`, clicking a channel or tag row's used-quota badge or row action opens `ChannelUsageDrawer` with presets, custom date range, daily/hourly granularity, metric switching, and model/channel drill-down.

## Internationalization (i18n)

### Backend (`i18n/`)
- Library: `nicksnyder/go-i18n/v2`
- Languages: en, zh

### Frontend (`web/default/src/i18n/`)
- Library: `i18next` + `react-i18next` + `i18next-browser-languagedetector`
- Languages: en (base), zh (fallback), fr, ru, ja, vi
- Translation files: `web/default/src/i18n/locales/{lang}.json` — flat JSON, keys are English source strings
- Usage: `useTranslation()` hook, call `t('English key')` in components
- CLI tools: `bun run i18n:sync` (from `web/default/`)

## Rules

### Common Code Quality

- New code should stay direct and readable. Prefer early returns, clear branches, and well-named local variables to deep nesting or layered control flow.
- Minimize nested function definitions. Use them only when required by a callback API or when keeping the closure local is clearly simpler than adding another symbol.
- Avoid adding package-level or module-level helper functions that have only one caller and do not express a stable business concept. Inline that logic at the call site instead.
- A separate function is appropriate when it represents reusable behavior, a required interface/framework callback, an exported API, a test fixture, or complex business logic that deserves direct tests.
- If a single-use helper is kept, its name must describe a durable domain concept rather than a mechanical step extracted only to shorten the caller.

### Backend Rules

**JSON package:** All JSON marshal/unmarshal operations MUST use the wrapper functions in `common/json.go`:

- `common.Marshal(v any) ([]byte, error)`
- `common.Unmarshal(data []byte, v any) error`
- `common.UnmarshalJsonStr(data string, v any) error`
- `common.DecodeJson(reader io.Reader, v any) error`
- `common.GetJsonType(data json.RawMessage) string`

Do NOT directly import or call `encoding/json` in business code. `json.RawMessage`, `json.Number`, and other type definitions from `encoding/json` may still be referenced as types, but actual marshal/unmarshal calls must go through `common.*`.

**Database compatibility:** All database code MUST work with SQLite, MySQL >= 5.7.8, and PostgreSQL >= 9.6 simultaneously.

- Prefer GORM methods (`Create`, `Find`, `Where`, `Updates`, etc.) over raw SQL.
- Let GORM handle primary key generation; do not use `AUTO_INCREMENT` or `SERIAL` directly.
- Standard `SELECT ... FOR UPDATE` row locks built with GORM query methods in `model/` MUST use `lockForUpdate(tx)`. Do not use the legacy GORM v1 pattern `tx.Set("gorm:query_option", "FOR UPDATE")`, because GORM v2 silently ignores it and no lock is acquired. Do not duplicate `clause.Locking{Strength: "UPDATE"}` at call sites; the shared helper emits `FOR UPDATE` for MySQL/PostgreSQL and skips it for SQLite, where the syntax is unsupported. Dialect-specific locking with different semantics (for example, a MySQL next-key/gap lock) may use raw SQL only behind explicit database-type branches with valid fallbacks for every supported database.
- When raw SQL is unavoidable, account for dialect differences:
  - PostgreSQL uses `"column"` quoting, while MySQL/SQLite use `` `column` ``.
  - Use `commonGroupCol`, `commonKeyCol` from `model/main.go` for reserved-word columns like `group` and `key`.
  - Use `commonTrueVal`/`commonFalseVal` for boolean values.
  - Use `common.UsingMainDatabase(...)` for primary database branches and `common.UsingLogDatabase(...)` for log database branches.
- Do not use database-specific features without cross-DB fallback, including MySQL-only functions, PostgreSQL-only operators, SQLite-unsupported `ALTER COLUMN`, or database-specific JSON column types without a `TEXT` fallback.
- Migrations must work on all three databases. For SQLite, use `ALTER TABLE ... ADD COLUMN` instead of `ALTER COLUMN` (see `model/main.go` for patterns).
- Avoid GORM boolean default tags such as `gorm:"default:true"` when the default is a business rule already enforced by code. MySQL and PostgreSQL can normalize boolean defaults differently, causing GORM `AutoMigrate` to repeatedly issue `ALTER TABLE` on restart. Prefer setting these defaults in request/model normalization, hooks, constructors, or service logic; do not replace `default:true` with `default:1` unless the behavior is verified across SQLite, MySQL, and PostgreSQL.

**Relay and provider behavior:**

- When implementing a new channel, confirm whether the provider supports `StreamOptions`; if supported, add the channel to `streamSupportedChannels`.
- For request structs parsed from client JSON and re-marshaled to upstream providers, optional scalar fields MUST use pointer types with `omitempty` (for example, `*int`, `*uint`, `*float64`, `*bool`).
- Preserve explicit zero values in upstream relay request DTOs: absent client JSON fields must become `nil` and be omitted, while explicit `0`, `0.0`, or `false` values must remain non-`nil` and be sent upstream.
- Avoid non-pointer scalars with `omitempty` for optional request parameters, because zero values will be silently dropped during marshal.

**Billing expression system:** When working on tiered/dynamic billing (expression-based pricing), MUST read `pkg/billingexpr/expr.md` first. It documents the design philosophy, expression language, full architecture, token normalization rules, quota conversion, and expression versioning. All billing expression changes must follow that document.

**Billing safety invariants:** Quota/billing code MUST never produce a negative charge (a credit) from arithmetic overflow or unvalidated input. Apply defense in depth:

- Every user-controlled quantity that becomes a billing multiplier (image `n`, video `seconds`/`duration`, resolution/quality ratios, batch counts) MUST be bounded before it reaches quota calculation. Reject out-of-range values at request validation with a 400. Existing bounds: `dto.MaxImageN` for image generation count, `relaycommon.MaxTaskDurationSeconds` for task video duration, `maxTokensLimit` (`relay/helper/valid_request.go`) for `max_tokens`-family fields on every relay format (OpenAI, Claude, Gemini, Responses). Reuse these constants instead of introducing new ad hoc limits for the same concepts. When adding a new relay format or request DTO, bound its max-tokens and count fields in its validator from day one.
- Watch for validation bypass paths: passthrough fields (e.g. `Extra["parameters"]`), task `metadata` maps, and multipart form fields can carry the same quantities around the standard DTO validation. Any adaptor that reads a multiplier from such a path must enforce the same bound (or clamp) locally.
- Durations parsed from media metadata are user/upstream-controlled too: audio file headers (transcription token counting, TTS response duration) and upstream deduction numbers (e.g. Kling `FinalUnitDeduction`) can claim absurd values. Convert them with saturation before they become token counts.
- Never convert a computed quota or token count to `int` with a bare cast like `int(float64(quota) * ratio)`, `int(math.Round(...))` on unbounded input, or `int(decimal.IntPart())`. All quota rounding/conversion is centralized in `common/quota_math.go`; use those helpers: `common.QuotaFromFloat` (truncating) for float products, `common.QuotaRound` (half-away-from-zero) where rounding is intended, and `common.QuotaFromDecimal` for decimal products. `billingexpr.QuotaRound` delegates to `common.QuotaRound`. Do not reintroduce local conversion helpers or bare casts. Saturation bounds are int32 because quota columns (user/token/log) are 32-bit integers in the database, and every clamp/NaN fallback is logged via `common.SysError` since a single request should never approach those bounds.
- Saturation events are also audited: each helper has a `*Checked` variant (`common.QuotaFromFloatChecked` / `QuotaRoundChecked` / `QuotaFromDecimalChecked`) that additionally returns a `*common.QuotaClamp` when clamping occurred. Billing paths that compute a charge capture that clamp onto `relayInfo.QuotaClamp` (or thread it into task settlement) and, right before writing the consume/task log, call `attachQuotaSaturation` (in `service/log_info_generate.go`) which nests the marker under the log's `other.admin_info.quota_saturation` and emits a request-correlated `logger.LogWarn`. Nesting under `admin_info` makes it admin-only for free (non-admin log views strip `admin_info`). When adding a new billing path, use the `*Checked` variant and surface the clamp the same way so the anomaly stays auditable in both the admin log UI and backend logs.
- Multiplier maps go through `types.PriceData.AddOtherRatio`, which rejects non-positive, NaN, and +Inf ratios. Do not write to `PriceData.OtherRatios` directly, and do not weaken these guards.
- Pre-consume (预扣费) and settle (结算/差额) must both be safe: a saturated oversized quota must fail pre-consume with insufficient-quota, never silently wrap. When adding a new billing path (new relay format, new task platform, new adjustment hook), trace the full chain — validation → EstimateBilling/OtherRatios → quota conversion → pre-consume → settle/refund — and confirm each step preserves these invariants.
- Fields parsed into unsigned types (`*uint`) accept huge positive JSON numbers (e.g. `18446744073686646784`, a wrapped negative); a `>= 0` check is not sufficient, an upper bound is mandatory.
- Regression tests for these invariants belong with the boundary they protect (request validators, converter helpers). See `relay/helper/openai_image_request_test.go`, `relay/common/relay_utils_test.go`, and `common/quota_math_test.go` for the expected style.

**Backend test quality:** Backend tests must protect real behavior, API contracts, billing/accounting invariants, data compatibility, or regression paths.

- Do not add tests that only improve coverage numbers, prove that code happens to run, or lock in implementation details without a user-visible or cross-module contract.
- Avoid fake fuzz/stress/smoke/performance tests built from random inputs, large loop counts, sleeps, timing comparisons, or log-only assertions.
- Avoid duplicate tests that exercise the same branch with different names but no new invariant.
- Avoid tests that force incorrect provider/protocol semantics into production code.
- Avoid tests that assert private constants, select-field lists, helper internals, or file layout when observable behavior is already covered elsewhere.
- Prefer deterministic table tests with explicit inputs and exact expected outputs.
- When tests need database, request context, user group, settings, or cache state, initialize that state explicitly inside the test fixture.
- New or substantially rewritten Go backend tests MUST use `github.com/stretchr/testify/require` for setup and fatal assertions, and `github.com/stretchr/testify/assert` for non-fatal value checks.
- Avoid hand-written assertion helpers unless they encode a reusable project-specific invariant.
- When cleaning tests, preserve meaningful regression coverage. If a deleted test covered a real contract indirectly, replace it with a smaller test that asserts that contract directly.

### Frontend Rules

- Use `bun` as the preferred package manager and script runner for the frontend (`web/default/`):
  - `bun install` for dependency installation
  - `bun run dev` for development server
  - `bun run build` for production build
  - `bun run i18n:*` for i18n tooling
- Frontend UI text must support i18n with `i18next`/`react-i18next`. Use flat JSON locale files in `web/default/src/i18n/locales/{lang}.json`, with English source strings as keys.
- In React components, use `useTranslation()` and call `t('English key')` for user-facing text.
- Follow `web/default/AGENTS.md` for detailed frontend conventions, including TypeScript, component structure, styling, accessibility, testing, and build checks.

### Project Governance

**Protected project information:** Active and retained project files MUST preserve all branding, metadata, attributions, and licensing references related to **new-api** and **QuantumNous**. Do not delete, rename, replace, or remove this information without explicit maintainer authorization.

If a maintainer explicitly requests decommissioning or deletion of a complete obsolete module, duplicate module-local attribution headers or branding may be removed together with that module. This exception does not apply to retained core attribution: the root `LICENSE`, `NOTICE`, `README*.md`, `go.mod`, default-frontend About/Footer, package or module identity, and other core files must continue to preserve **new-api** and **QuantumNous** attribution and licensing. Do not infer permission from routine cleanup or use this exception to remove branding opportunistically.

**Pull requests:** When creating a pull request:

- First compare the current git user (`git config user.name` / `git config user.email`) with the repository's historical core developers, such as the recurring top authors in `git log`. Do not change git config.
- If the current git user is not one of those historical core developers, explicitly state in the PR body that the code was AI-generated or AI-assisted.
- Always use the repository PR template at `.github/PULL_REQUEST_TEMPLATE.md` when drafting the PR title/body. Preserve the template structure and fill in the relevant sections instead of replacing it with an ad hoc format.
