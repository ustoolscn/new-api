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
// Message types
export type MessageRole = 'user' | 'assistant' | 'system'

export type MessageStatus = 'loading' | 'streaming' | 'complete' | 'error'

export type PlaygroundMessageLayoutMode = 'alternating' | 'left'

export type ReasoningEffort = '' | 'low' | 'medium' | 'high'

export type ImageGenerationSize = '1024x1024' | '1536x1024' | '1024x1536'

export interface GeneratedImage {
  url: string
  revisedPrompt?: string
}

export interface MediaSkillSelection {
  group: string
  model: string
}

export interface ChatSkillsConfig {
  image?: MediaSkillSelection
  video?: MediaSkillSelection
  webSearch?: boolean
}

export interface ChatMediaItem {
  id: string
  kind: 'image' | 'video'
  model: string
  group: string
  prompt: string
  status: 'generating' | 'queued' | 'completed' | 'failed'
  taskId?: string
  progress?: string | number
  outputs: string[]
  error?: string
  seconds?: number
  size?: string
  createdAt: number
  elapsedMs?: number
}

export interface ChatWebSearchCall {
  id: string
  query: string
  status: 'searching' | 'completed' | 'failed'
  provider?: string
  error?: string
}

export interface ChatWebSearchCitation {
  title: string
  url: string
  snippet?: string
  domain?: string
}

export interface ChatWebSearchTrace {
  calls: ChatWebSearchCall[]
  citations: ChatWebSearchCitation[]
}

export interface ChatConversation {
  id: string
  title: string
  group: string
  model: string
  systemPrompt?: string
  reasoningEffort?: ReasoningEffort
  skills?: ChatSkillsConfig
  pinned?: boolean
  messageCount?: number
  activeRunId?: string
  runStatus?: '' | 'running' | 'completed' | 'failed' | 'cancelled'
  messagesLoaded?: boolean
  createdAt: number
  updatedAt: number
  messages: Message[]
}

export interface MessageVersion {
  id: string
  content: string
}

export interface Message {
  key: string
  from: MessageRole
  versions: MessageVersion[]
  model?: string
  imageUrls?: string[]
  generatedImages?: GeneratedImage[]
  mediaItems?: ChatMediaItem[]
  webSearch?: ChatWebSearchTrace
  activeToolHint?: string
  isCompactionSummary?: boolean
  createdAt?: number
  startedAt?: number
  completedAt?: number
  durationMs?: number
  sources?: { href: string; title: string }[]
  reasoning?: {
    content: string
    duration: number
    startedAt?: number
    completedAt?: number
    durationMs?: number
  }
  isReasoningStreaming?: boolean
  isReasoningComplete?: boolean
  isContentComplete?: boolean
  status?: MessageStatus
  errorCode?: string | null
}

// OpenAI tool-calling types
export interface ChatToolDefinition {
  type: 'function'
  function: {
    name: string
    description: string
    parameters: Record<string, unknown>
  }
}

export interface ChatToolCall {
  id: string
  type: 'function'
  function: {
    name: string
    arguments: string
  }
}

// API payload types
export interface ChatCompletionMessage {
  role: MessageRole | 'tool'
  content: string | ContentPart[] | null
  tool_calls?: ChatToolCall[]
  tool_call_id?: string
  name?: string
}

export interface ContentPart {
  type: 'text' | 'image_url'
  text?: string
  image_url?: {
    url: string
  }
}

export interface ChatCompletionRequest {
  model: string
  group?: string
  messages: ChatCompletionMessage[]
  stream: boolean
  temperature?: number
  top_p?: number
  max_tokens?: number
  frequency_penalty?: number
  presence_penalty?: number
  seed?: number
  reasoning_effort?: 'low' | 'medium' | 'high'
  tools?: ChatToolDefinition[]
  tool_choice?: 'auto' | 'none'
}

export interface ChatCompletionChunk {
  id: string
  object: string
  created: number
  model: string
  citations?: string[]
  choices: Array<{
    index: number
    delta: {
      role?: MessageRole
      content?: string
      reasoning_content?: string
      tool_calls?: Array<{
        index?: number
        id?: string
        type?: string
        function?: {
          name?: string
          arguments?: string
        }
      }>
      annotations?: Array<{
        type?: string
        url_citation?: {
          url?: string
          title?: string
        }
      }>
    }
    finish_reason: string | null
  }>
}

export interface ChatCompletionResponse {
  id: string
  object: string
  created: number
  model: string
  citations?: string[]
  choices: Array<{
    index: number
    message: {
      role: MessageRole
      content: string | null
      reasoning_content?: string
      tool_calls?: ChatToolCall[]
      annotations?: Array<{
        type?: string
        url_citation?: {
          url?: string
          title?: string
        }
      }>
    }
    finish_reason: string
  }>
  usage?: {
    prompt_tokens: number
    completion_tokens: number
    total_tokens: number
  }
}

// Configuration types
export interface PlaygroundConfig {
  model: string
  group: string
  temperature: number
  top_p: number
  max_tokens: number
  frequency_penalty: number
  presence_penalty: number
  seed: number | null
  stream: boolean
  systemPrompt?: string
  reasoningEffort?: ReasoningEffort
  skills?: ChatSkillsConfig
}

export interface ModelCapabilityMeta {
  modelType?: string
  inputModalities?: string[]
  outputModalities?: string[]
  contextLength?: number
}

export interface ParameterEnabled {
  temperature: boolean
  top_p: boolean
  max_tokens: boolean
  frequency_penalty: boolean
  presence_penalty: boolean
  seed: boolean
}

// Model and group options
export interface ModelOption {
  label: string
  value: string
  modelType?: string
}

export interface GroupOption {
  label: string
  value: string
  ratio: number
  desc?: string
}
