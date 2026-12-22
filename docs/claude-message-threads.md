# Claude Messages 增量传输

`POST /v1/messages` 支持 [Anthropic Message Threads](https://platform.claude.com/docs/zh-CN/build-with-claude/message-threads)。客户端仍然使用 HTTP，可选 SSE 流式输出。只有请求体包含 `thread` 才会建立或续传会话。普通请求保持原有行为。

## Claude Code 接入

已使用第三方 `ANTHROPIC_BASE_URL` 和 Claude Code 2.1.355 验证过 `ANTHROPIC_AUTH_TOKEN` 与 `ANTHROPIC_API_KEY` 两种方式。已有地址和令牌可以保留。在客户端的 `~/.claude/settings.json` 中合并以下 `env` 配置，再启动新会话。

```json
{
  "env": {
    "CLAUDE_CODE_TETHER_LIVE": "1",
    "CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS": "0"
  }
}
```

`CLAUDE_CODE_TETHER_LIVE` 是上述版本的实验开关，后续版本可能变化。若管理策略禁用实验功能，请遵循策略。仅添加 beta 请求头无法让客户端只上传新消息。管理员可在使用日志的流式标记和详情中的传输方式查看 `create`、`continue` 或 `bridge`，对应 `other.admin_info.claude_thread_mode`。

## 渠道设置

在渠道编辑的额外设置中选择「Claude 消息增量传输」。对应配置字段为 `setting.claude_message_threads_mode`。Anthropic 渠道和直接转发 Messages 的高级自定义路由支持原生传输。

| 模式 | 行为 |
| --- | --- |
| 自动 `auto`（默认） | 首轮带完整历史尝试创建。直连 `https://api.anthropic.com`、上游返回 `X-New-Api-Message-Threads: 1` 或明确回传对应 beta 时，后续可只发新增消息。其他服务即使返回 200 也可能忽略 `thread`，后续会发送完整历史。 |
| 优先使用原生增量 `native` | 适用于已验证支持协议但没有确认响应头的上游。显式拒绝时仍会回退。若上游会静默丢弃未知字段，请勿使用这个选项。 |
| 发送完整历史 `bridge` | 客户端仍可增量上传。网关每次向上游发送完整对话，移除 `thread` 和相应的 beta 标记。 |

网关在处理增量请求时返回 `X-New-Api-Message-Threads: 1`，供多层网关识别。上游明确拒绝协议且普通请求成功后，当前进程会记住该路由 10 分钟。特定请求选项冲突仅影响当前对话。需要转换成其他协议的渠道会先还原对话再转换。

## 自定义客户端

请求使用相同的用户和 API 令牌，携带 `anthropic-version: 2023-06-01` 与 `anthropic-beta: message-threads-2026-08-12`。示例中的模型名请换成渠道支持的实际名称。

首轮带上系统提示、工具定义和全部消息。

```json
{
  "model": "claude-sonnet-4-5-20250929",
  "max_tokens": 256,
  "thread": {"type": "create"},
  "system": "请使用中文回答。",
  "messages": [{"role": "user", "content": "项目代号是蓝鲸。"}]
}
```

下一轮使用上一个回答的 `id`，仅发送新消息。流式请求从 `message_start.message.id` 取得 ID，收到 `message_stop` 后才能续传。工具调用结果同样作为新消息提交。只有上一轮以 `pause_turn` 结束时才传 `"messages": []`。

```json
{
  "model": "claude-sonnet-4-5-20250929",
  "max_tokens": 128,
  "thread": {"type": "continue", "previous_message_id": "msg_上一轮返回的实际ID"},
  "messages": [{"role": "user", "content": "项目代号是什么？"}]
}
```

`system` 和 `tools` 在首次创建时提供即可。兼容重复发送这两个字段的客户端，网关会在原生续传时移除它们。按[协议要求](https://platform.claude.com/docs/en/build-with-claude/message-threads)在每轮重复发送固定的模型、思考配置、工具选择、MCP 配置和 beta 集合等参数。`max_tokens` 与 `stream` 可以改变。

## 恢复与留存

- 网关按用户、令牌和上一轮消息 ID 查找最近完成的回复。切换渠道、密钥、模型或固定参数时，用原始对话在目标渠道重新创建或完整回放。网关重新应用目标渠道的设置，不会把其他渠道的上游会话 ID 当作当前渠道的续传凭据。
- 上游找不到会话时，网关会带完整历史重新创建。只有明确的协议错误会触发同渠道回退。一般上游错误沿用现有重试策略。已开始输出内容的流不会自动重发，未完成的回复也不会进入历史。并行续传同一个 ID 会收到 `400 thread_continue_in_flight`，请等待前一请求结束。
- 客户端需保留完整对话。缓存过期、被淘汰、超出限制、令牌不匹配或旧 ID 已使用时，网关返回 `404`，并给出 `error.details.error_code = thread_not_found`。用 `create` 重发系统提示、工具、全部历史与当前新消息。网关不会把缺少上下文的增量直接发给模型。
- 单节点默认使用内存。启用 Redis 后，网关用压缩后加密的短期快照共享历史。多节点须使用同一 Redis 和相同的 `CRYPTO_SECRET`（未指定时使用 `SESSION_SECRET`）。未共享状态的实例之间需要会话粘性。Redis 的持久化和备份策略可能影响实际留存，请依部署的数据保护要求配置。
- 增量传输减少重复上传。上下文检查和预估使用还原后的请求，每轮只对完成的请求结算一次。模型仍然处理完整上下文，实际费用以用量及缓存命中情况为准。

| 环境变量 | 默认值 | 含义 |
| --- | ---: | --- |
| `CLAUDE_THREAD_TTL_SECONDS` | 600 | 每次成功回复后的保存秒数，上限 3600 秒 |
| `CLAUDE_THREAD_HISTORY_LIMIT_MB` | 64 | 单条会话历史上限，同时受 `MAX_REQUEST_BODY_MB` 和 1024 MiB 上限约束 |
| `CLAUDE_THREAD_PROCESS_LIMIT_MB` | 512 | 未启用 Redis 时的进程内历史缓存总预算，超限时淘汰最早的历史 |
