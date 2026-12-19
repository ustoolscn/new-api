/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import type {
  ChatCompletionMessage,
  ChatCompletionRequest,
  ChatSkillsConfig,
  ChatToolDefinition,
  Message,
  ParameterEnabled,
  PlaygroundConfig,
} from '../../types'
import { formatMessageForAPI, isValidMessage } from '../message/message-utils'

export function buildSkillTools(skills?: ChatSkillsConfig): ChatToolDefinition[] {
  const tools: ChatToolDefinition[] = []
  if (!skills) return tools

  if (skills.image?.model) {
    tools.push({
      type: 'function',
      function: {
        name: 'generate_image',
        description: `Generate or edit an image using the user-selected image model (${skills.image.model}). Call ONLY when the user explicitly asks to draw, create, design, or edit an image. Never invent an image URL or claim generation finished before calling this tool.`,
        parameters: {
          type: 'object',
          properties: {
            prompt: {
              type: 'string',
              description:
                'Detailed visual prompt describing subject, style, lighting, and composition.',
            },
            size: {
              type: 'string',
              enum: ['1024x1024', '1536x1024', '1024x1536'],
              description: 'Output image aspect size. Default 1024x1024.',
            },
            reference_image: {
              type: 'boolean',
              description:
                'Set true when editing or referencing an image already uploaded/generated in this conversation.',
            },
          },
          required: ['prompt'],
          additionalProperties: false,
        },
      },
    })
  }

  if (skills.video?.model) {
    tools.push({
      type: 'function',
      function: {
        name: 'generate_video',
        description: `Generate a short video clip using the user-selected video model (${skills.video.model}). Call ONLY when the user explicitly asks to create or animate a video. Never invent a video URL or resubmit once queued.`,
        parameters: {
          type: 'object',
          properties: {
            prompt: {
              type: 'string',
              description:
                'Detailed cinematic video prompt describing motion, camera movement, and scene.',
            },
            seconds: {
              type: 'integer',
              enum: [4, 5, 6, 8, 10],
              description: 'Desired video duration in seconds (default 5 or 6).',
            },
            size: {
              type: 'string',
              description: 'Optional resolution such as 1280x720 or 720p.',
            },
            reference_image: {
              type: 'boolean',
              description:
                'Set true for image-to-video using an image attached in this conversation.',
            },
          },
          required: ['prompt'],
          additionalProperties: false,
        },
      },
    })
  }

  if (skills.webSearch) {
    tools.push({
      type: 'function',
      function: {
        name: 'web_search',
        description:
          'Search the live web for up-to-date facts, news, documentation, prices, or current events. Use concise search queries and cite sources with [1], [2] in your answer.',
        parameters: {
          type: 'object',
          properties: {
            query: {
              type: 'string',
              description: 'Focused web search query.',
            },
          },
          required: ['query'],
          additionalProperties: false,
        },
      },
    })
  }

  return tools
}

function buildSkillSystemAddendum(skills?: ChatSkillsConfig): string {
  const parts: string[] = []
  if (skills?.image?.model) {
    parts.push(
      `生图技能已启用（模型：${skills.image.model}）：仅当用户明确要求画图/生图/改图时调用 generate_image，成品由聊天界面卡片展示，不要编造图片链接。`
    )
  }
  if (skills?.video?.model) {
    parts.push(
      `生视频技能已启用（模型：${skills.video.model}）：仅当用户明确要求生成或动画化视频时调用 generate_video，视频任务提交后界面卡片会自动轮询并播放，不要重复提交或编造视频链接。`
    )
  }
  if (skills?.webSearch) {
    parts.push(
      '联网查询技能已启用：遇到需要实时信息、最新动态、事实核查或网页资料的问题时，主动调用 web_search，并在回答中结合结果准确作答（可用 [1][2] 标注来源序号）。'
    )
  }
  if (parts.length === 0) return ''
  return `\n\n[已注入对话技能]\n${parts.join('\n')}`
}

/**
 * Build API request payload from messages and config.
 * Note: Legacy sampling parameter panel has been removed; requests cleanly send
 * model, group, messages, stream, optional reasoning_effort, and injected skill tools.
 */
export function buildChatCompletionPayload(
  messages: Message[],
  config: PlaygroundConfig,
  _parameterEnabled?: ParameterEnabled,
  options?: {
    extraMessages?: ChatCompletionMessage[]
    disableTools?: boolean
    disableMediaTools?: boolean
  }
): ChatCompletionRequest {
  const processedMessages: ChatCompletionMessage[] = messages
    .filter(isValidMessage)
    .map(formatMessageForAPI)

  const effectiveSkills: ChatSkillsConfig | undefined = options?.disableTools
    ? undefined
    : options?.disableMediaTools
      ? { webSearch: config.skills?.webSearch }
      : config.skills

  const tools = buildSkillTools(effectiveSkills)
  const baseSystem = config.systemPrompt?.trim() || ''
  const addendum =
    tools.length > 0 ? buildSkillSystemAddendum(effectiveSkills) : ''
  const combinedSystem = (baseSystem + addendum).trim()

  const finalMessages: ChatCompletionMessage[] = [
    ...(combinedSystem
      ? [{ role: 'system' as const, content: combinedSystem }]
      : []),
    ...processedMessages,
    ...(options?.extraMessages ?? []),
  ]

  const payload: ChatCompletionRequest = {
    model: config.model,
    group: config.group,
    messages: finalMessages,
    stream: config.stream,
  }

  if (
    config.reasoningEffort === 'low' ||
    config.reasoningEffort === 'medium' ||
    config.reasoningEffort === 'high'
  ) {
    payload.reasoning_effort = config.reasoningEffort
  }

  if (tools.length > 0) {
    payload.tools = tools
    payload.tool_choice = 'auto'
  }

  return payload
}
