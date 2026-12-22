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
import { api } from '@/lib/api'

import { API_ENDPOINTS } from './constants'
import type {
  ChatCompletionRequest,
  ChatCompletionResponse,
  ChatConversation,
  ChatSkillsConfig,
  ChatWebSearchCitation,
  GeneratedImage,
  GroupOption,
  Message,
  ModelCapabilityMeta,
  ModelOption,
  ReasoningEffort,
} from './types'

export interface UploadedPlaygroundImage {
  url: string
  thumbnail_url?: string
  first_frame_url?: string
  last_frame_url?: string
  filename?: string
  original_size?: number
  compressed_size?: number
  compression_ratio?: number
}

/**
 * Send chat completion request (non-streaming)
 */
export async function sendChatCompletion(
  payload: ChatCompletionRequest,
  signal?: AbortSignal
): Promise<ChatCompletionResponse> {
  const res = await api.post(API_ENDPOINTS.CHAT_COMPLETIONS, payload, {
    signal,
    skipErrorHandler: true,
  } as Record<string, unknown>)
  return res.data
}

/**
 * Upload an image to the configured gallery before sending it to the model.
 */
export async function uploadPlaygroundImage(
  file: File
): Promise<UploadedPlaygroundImage> {
  const form = new FormData()
  form.append('file', file)

  const res = await api.post(API_ENDPOINTS.IMAGE_UPLOAD, form, {
    skipErrorHandler: true,
  } as Record<string, unknown>)
  const response = res.data as {
    success?: boolean
    message?: string
    url?: string
    data?: UploadedPlaygroundImage
  }

  if (!response?.success) {
    throw new Error(response?.message || 'Request failed')
  }

  const url = response.data?.url || response.url
  if (!url) {
    throw new Error('Request failed')
  }

  return {
    ...response.data,
    url,
  }
}

/**
 * Compress a local image file to a data URL (max 1600px) so multimodal chat
 * continues working smoothly even when no external image host is configured.
 */
async function compressImageToDataUrl(file: File): Promise<string> {
  const objectUrl = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.addEventListener('load', () => resolve(el), { once: true })
      el.addEventListener(
        'error',
        () => reject(new Error('Failed to decode image')),
        { once: true }
      )
      el.src = objectUrl
    })
    const maxEdge = 1600
    const scale = Math.min(
      1,
      maxEdge / Math.max(img.width || 1, img.height || 1)
    )
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(img.width * scale))
    canvas.height = Math.max(1, Math.round(img.height * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas unavailable')
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    const mime = file.type === 'image/png' ? 'image/png' : 'image/jpeg'
    return canvas.toDataURL(mime, 0.86)
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

/**
 * Upload an image to the configured gallery, gracefully falling back to a
 * compressed client-side data URL if the image host is not configured.
 */
export async function preparePlaygroundImage(
  file: File
): Promise<UploadedPlaygroundImage> {
  try {
    return await uploadPlaygroundImage(file)
  } catch {
    const dataUrl = await compressImageToDataUrl(file)
    return {
      url: dataUrl,
      thumbnail_url: dataUrl,
      filename: file.name,
    }
  }
}

/**
 * Generate images via platform unified /pg/images/generations endpoint.
 */
export async function generatePlaygroundImage(
  params: {
    model: string
    group?: string
    prompt: string
    size?: string
    n?: number
    referenceImages?: string[]
  },
  signal?: AbortSignal
): Promise<GeneratedImage[]> {
  const payload: Record<string, unknown> = {
    model: params.model,
    group: params.group,
    prompt: params.prompt,
    size: params.size || '1024x1024',
    n: params.n ?? 1,
  }
  if (params.referenceImages && params.referenceImages.length > 0) {
    payload.image = params.referenceImages[0]
    payload.images = params.referenceImages
  }

  const res = await api.post(API_ENDPOINTS.IMAGE_GENERATIONS, payload, {
    signal,
    skipErrorHandler: true,
  } as Record<string, unknown>)

  const body = res.data as {
    data?: Array<{ url?: string; b64_json?: string; revised_prompt?: string }>
    error?: { message?: string }
  }
  if (body?.error?.message) {
    throw new Error(body.error.message)
  }

  const list = Array.isArray(body?.data) ? body.data : []
  const images: GeneratedImage[] = []
  for (const item of list) {
    if (item.url) {
      images.push({ url: item.url, revisedPrompt: item.revised_prompt })
    } else if (item.b64_json) {
      images.push({
        url: `data:image/png;base64,${item.b64_json}`,
        revisedPrompt: item.revised_prompt,
      })
    }
  }
  if (images.length === 0) {
    throw new Error('No image returned by model')
  }
  return images
}

export interface VideoTaskNormalized {
  taskId: string
  status: 'queued' | 'generating' | 'completed' | 'failed'
  progress?: string | number
  videoUrl?: string
  error?: string
  seconds?: number
  size?: string
}

function normalizeVideoStatus(
  rawStatus?: string
): 'queued' | 'generating' | 'completed' | 'failed' {
  const s = String(rawStatus || '')
    .trim()
    .toLowerCase()
  if (
    s === 'completed' ||
    s === 'success' ||
    s === 'succeeded' ||
    s === 'done'
  ) {
    return 'completed'
  }
  if (s === 'failed' || s === 'failure' || s === 'error' || s === 'cancelled') {
    return 'failed'
  }
  if (s === 'in_progress' || s === 'processing' || s === 'running') {
    return 'generating'
  }
  return 'queued'
}

function extractVideoTaskFromPayload(
  raw: Record<string, unknown>,
  fallbackTaskId = ''
): VideoTaskNormalized {
  // Handle generic TaskResponse { code: "success", data: TaskDto }
  const inner =
    raw &&
    typeof raw.data === 'object' &&
    raw.data !== null &&
    !Array.isArray(raw.data)
      ? (raw.data as Record<string, unknown>)
      : raw

  const taskId = String(
    inner.id || inner.task_id || raw.id || raw.task_id || fallbackTaskId || ''
  ).trim()

  const status = normalizeVideoStatus(
    String(inner.status || raw.status || 'queued')
  )
  const progress =
    (inner.progress as string | number | undefined) ??
    (raw.progress as string | number | undefined)

  // Extract video URL from OpenAI video response or generic TaskDto
  let videoUrl = ''
  const nestedData =
    inner.data && typeof inner.data === 'object'
      ? (inner.data as Record<string, unknown>)
      : undefined
  const candidateUrls = [
    inner.video_url,
    inner.url,
    inner.content_url,
    nestedData?.video_url,
    nestedData?.url,
    nestedData?.output,
    raw.video_url,
    raw.url,
  ]
  for (const c of candidateUrls) {
    if (typeof c === 'string' && c.trim()) {
      videoUrl = c.trim()
      break
    }
  }
  if (!videoUrl && status === 'completed' && taskId) {
    videoUrl = `${API_ENDPOINTS.VIDEO_GENERATIONS}/${encodeURIComponent(taskId)}/content`
  }

  let errorMsg = ''
  const rawErr =
    inner.error ?? raw.error ?? inner.fail_reason ?? raw.fail_reason
  if (typeof rawErr === 'string' && rawErr.trim()) {
    errorMsg = rawErr.trim()
  } else if (rawErr && typeof rawErr === 'object') {
    const errObj = rawErr as Record<string, unknown>
    errorMsg = String(errObj.message || errObj.code || '').trim()
  }

  let seconds: number | undefined
  if (typeof inner.seconds === 'number') {
    seconds = inner.seconds
  } else if (typeof inner.seconds === 'string' && Number(inner.seconds) > 0) {
    seconds = Number(inner.seconds)
  }

  return {
    taskId,
    status,
    progress,
    videoUrl: videoUrl || undefined,
    error: errorMsg || undefined,
    seconds,
    size: typeof inner.size === 'string' ? inner.size : undefined,
  }
}

/**
 * Submit a video generation task via platform unified /pg/videos endpoint.
 */
export async function submitPlaygroundVideo(
  params: {
    model: string
    group?: string
    prompt: string
    seconds?: number
    size?: string
    inputReference?: string
  },
  signal?: AbortSignal
): Promise<VideoTaskNormalized> {
  const payload: Record<string, unknown> = {
    model: params.model,
    group: params.group,
    prompt: params.prompt,
  }
  if (params.seconds) {
    payload.seconds = String(params.seconds)
    payload.duration = params.seconds
  }
  if (params.size) {
    payload.size = params.size
  }
  if (params.inputReference) {
    payload.input_reference = params.inputReference
    payload.image = params.inputReference
  }

  const res = await api.post(API_ENDPOINTS.VIDEO_GENERATIONS, payload, {
    signal,
    skipErrorHandler: true,
  } as Record<string, unknown>)

  const body = (res.data ?? {}) as Record<string, unknown>
  if (body.error && typeof body.error === 'object') {
    const msg = String((body.error as Record<string, unknown>).message || '')
    if (msg) throw new Error(msg)
  }
  const normalized = extractVideoTaskFromPayload(body)
  if (!normalized.taskId && normalized.status !== 'completed') {
    throw new Error(normalized.error || 'Video task submission failed')
  }
  return normalized
}

/**
 * Poll video task progress via platform unified GET /pg/videos/:task_id.
 */
export async function fetchPlaygroundVideoStatus(
  taskId: string,
  signal?: AbortSignal
): Promise<VideoTaskNormalized> {
  const res = await api.get(
    `${API_ENDPOINTS.VIDEO_GENERATIONS}/${encodeURIComponent(taskId)}`,
    {
      signal,
      skipErrorHandler: true,
    } as Record<string, unknown>
  )
  const body = (res.data ?? {}) as Record<string, unknown>
  return extractVideoTaskFromPayload(body, taskId)
}

export interface PlaygroundWebSearchResult {
  query: string
  provider: string
  results: ChatWebSearchCitation[]
}

/**
 * Execute built-in web search skill via POST /pg/web-search.
 */
export async function runPlaygroundWebSearch(
  query: string,
  maxResults = 5,
  signal?: AbortSignal
): Promise<PlaygroundWebSearchResult> {
  const res = await api.post(
    API_ENDPOINTS.WEB_SEARCH,
    { query, max_results: maxResults },
    {
      signal,
      skipErrorHandler: true,
    } as Record<string, unknown>
  )
  const body = res.data as {
    success?: boolean
    message?: string
    data?: {
      query?: string
      provider?: string
      results?: Array<{
        title?: string
        url?: string
        snippet?: string
        domain?: string
      }>
    }
  }
  if (!body?.success) {
    throw new Error(body?.message || 'Web search failed')
  }
  const items = Array.isArray(body.data?.results) ? body.data.results : []
  return {
    query: body.data?.query || query,
    provider: body.data?.provider || 'web',
    results: items
      .filter(
        (
          r
        ): r is {
          title?: string
          url: string
          snippet?: string
          domain?: string
        } => Boolean(r?.url)
      )
      .map((r) => ({
        title: r.title || r.url,
        url: r.url,
        snippet: r.snippet || '',
        domain: r.domain || '',
      })),
  }
}

/**
 * Load model type & modality metadata from /api/pricing so the chat skill
 * pickers can accurately separate LLM, image, and video models.
 */
export async function getPlaygroundModelCapabilities(): Promise<
  Record<string, ModelCapabilityMeta>
> {
  try {
    const res = await api.get(API_ENDPOINTS.PRICING, {
      skipErrorHandler: true,
    } as Record<string, unknown>)
    const list = Array.isArray(res.data?.data) ? res.data.data : []
    const map: Record<string, ModelCapabilityMeta> = {}
    for (const item of list) {
      if (!item || typeof item.model_name !== 'string') continue
      map[item.model_name] = {
        modelType:
          typeof item.model_type === 'string' ? item.model_type : undefined,
        inputModalities: Array.isArray(item.input_modalities)
          ? item.input_modalities
          : undefined,
        outputModalities: Array.isArray(item.output_modalities)
          ? item.output_modalities
          : undefined,
        contextLength:
          typeof item.context_length === 'number'
            ? item.context_length
            : undefined,
      }
    }
    return map
  } catch {
    return {}
  }
}

/**
 * Get user available models
 */
export async function getUserModels(group: string): Promise<ModelOption[]> {
  const res = await api.get(API_ENDPOINTS.USER_MODELS, {
    params: { group, include_types: true },
  })
  const { data } = res

  if (!data.success || !Array.isArray(data.data)) {
    return []
  }

  return data.data.map((model: string) => ({
    label: model,
    value: model,
    modelType: data.model_types?.[model],
  }))
}

/**
 * Get user groups
 */
export async function getUserGroups(): Promise<GroupOption[]> {
  const res = await api.get(API_ENDPOINTS.USER_GROUPS)
  const { data } = res

  if (!data.success || !data.data) {
    return []
  }

  const groupData = data.data as Record<string, { desc: string; ratio: number }>

  // label is for button display (name only); desc is for dropdown content
  return Object.entries(groupData).map(([group, info]) => ({
    label: group,
    value: group,
    ratio: info.ratio,
    desc: info.desc,
  }))
}

interface ServerConversationDTO {
  id: string
  title?: string
  group?: string
  model?: string
  systemPrompt?: string
  reasoningEffort?: ReasoningEffort
  skills?: ChatSkillsConfig
  pinned?: boolean
  messageCount?: number
  activeRunId?: string
  runStatus?: '' | 'running' | 'completed' | 'failed' | 'cancelled'
  createdAt?: number
  updatedAt?: number
  messages?: Message[]
}

function normalizeServerConversation(
  dto: ServerConversationDTO,
  messagesLoaded: boolean
): ChatConversation {
  const now = Date.now()
  return {
    id: dto.id,
    title: dto.title ?? '',
    group: dto.group ?? 'default',
    model: dto.model ?? '',
    systemPrompt: dto.systemPrompt ?? '',
    reasoningEffort: dto.reasoningEffort ?? '',
    skills: dto.skills,
    pinned: Boolean(dto.pinned),
    messageCount: dto.messageCount ?? dto.messages?.length ?? 0,
    activeRunId: dto.activeRunId || undefined,
    runStatus: dto.runStatus || '',
    messagesLoaded,
    createdAt: dto.createdAt || now,
    updatedAt: dto.updatedAt || now,
    messages: Array.isArray(dto.messages) ? dto.messages : [],
  }
}

export async function listPlaygroundConversations(): Promise<
  ChatConversation[]
> {
  const res = await api.get(API_ENDPOINTS.CONVERSATIONS, {
    skipErrorHandler: true,
    skipBusinessError: true,
    disableDuplicate: true,
  })
  const body = res.data as {
    success?: boolean
    message?: string
    data?: ServerConversationDTO[]
  }
  if (!body?.success) {
    throw new Error(body?.message || 'Failed to load conversations')
  }
  const items = Array.isArray(body.data) ? body.data : []
  return items.map((item) => normalizeServerConversation(item, false))
}

export async function getPlaygroundConversation(
  id: string,
  signal?: AbortSignal
): Promise<ChatConversation> {
  const res = await api.get(
    `${API_ENDPOINTS.CONVERSATIONS}/${encodeURIComponent(id)}`,
    {
      signal,
      skipErrorHandler: true,
      skipBusinessError: true,
      disableDuplicate: true,
    }
  )
  const body = res.data as {
    success?: boolean
    message?: string
    data?: ServerConversationDTO
  }
  if (!body?.success || !body.data) {
    throw new Error(body?.message || 'Failed to load conversation')
  }
  return normalizeServerConversation(body.data, true)
}

export async function importPlaygroundConversations(
  conversations: ChatConversation[]
): Promise<ChatConversation[]> {
  const res = await api.post(
    API_ENDPOINTS.CONVERSATIONS_IMPORT,
    { conversations },
    { skipErrorHandler: true, skipBusinessError: true }
  )
  const body = res.data as {
    success?: boolean
    message?: string
    data?: ServerConversationDTO[]
  }
  if (!body?.success) {
    throw new Error(body?.message || 'Failed to import conversations')
  }
  const items = Array.isArray(body.data) ? body.data : []
  return items.map((item) => normalizeServerConversation(item, false))
}

export async function updatePlaygroundConversation(
  id: string,
  patch: Partial<{
    title: string
    group: string
    model: string
    systemPrompt: string
    reasoningEffort: ReasoningEffort
    skills: ChatSkillsConfig
    pinned: boolean
    messages: Message[]
  }>
): Promise<ChatConversation> {
  const res = await api.put(
    `${API_ENDPOINTS.CONVERSATIONS}/${encodeURIComponent(id)}`,
    patch,
    { skipErrorHandler: true, skipBusinessError: true }
  )
  const body = res.data as {
    success?: boolean
    message?: string
    data?: ServerConversationDTO
  }
  if (!body?.success || !body.data) {
    throw new Error(body?.message || 'Failed to update conversation')
  }
  return normalizeServerConversation(body.data, patch.messages !== undefined)
}

export async function deletePlaygroundConversation(id: string): Promise<void> {
  const res = await api.delete(
    `${API_ENDPOINTS.CONVERSATIONS}/${encodeURIComponent(id)}`,
    { skipErrorHandler: true, skipBusinessError: true }
  )
  const body = res.data as { success?: boolean; message?: string }
  if (!body?.success) {
    throw new Error(body?.message || 'Failed to delete conversation')
  }
}

export interface StartPlaygroundRunPayload {
  title?: string
  group: string
  model: string
  systemPrompt?: string
  reasoningEffort?: ReasoningEffort
  skills?: ChatSkillsConfig
  pinned?: boolean
  stream?: boolean
  messages: Message[]
  assistantMessageKey: string
}

export interface StartPlaygroundRunResult {
  runId: string
  conversationId: string
  assistantMessageKey: string
  status: 'running' | 'completed' | 'failed' | 'cancelled'
  conversation?: ChatConversation
}

export async function startPlaygroundRun(
  conversationId: string,
  payload: StartPlaygroundRunPayload
): Promise<StartPlaygroundRunResult> {
  const res = await api.post(
    `${API_ENDPOINTS.CONVERSATIONS}/${encodeURIComponent(conversationId)}/runs`,
    payload,
    { skipErrorHandler: true, skipBusinessError: true }
  )
  const body = res.data as {
    success?: boolean
    message?: string
    data?: {
      runId: string
      conversationId: string
      assistantMessageKey: string
      status: 'running' | 'completed' | 'failed' | 'cancelled'
      conversation?: ServerConversationDTO
    }
  }
  if (!body?.success || !body.data) {
    throw new Error(body?.message || 'Failed to start generation')
  }
  return {
    ...body.data,
    conversation: body.data.conversation
      ? normalizeServerConversation(body.data.conversation, true)
      : undefined,
  }
}

export async function stopPlaygroundRun(
  conversationId: string,
  runId: string
): Promise<ChatConversation | undefined> {
  const res = await api.post(
    `${API_ENDPOINTS.CONVERSATIONS}/${encodeURIComponent(conversationId)}/runs/${encodeURIComponent(runId)}/stop`,
    {},
    { skipErrorHandler: true, skipBusinessError: true }
  )
  const body = res.data as {
    success?: boolean
    message?: string
    data?: {
      conversation?: ServerConversationDTO
    }
  }
  if (!body?.success) {
    throw new Error(body?.message || 'Failed to stop generation')
  }
  return body.data?.conversation
    ? normalizeServerConversation(body.data.conversation, true)
    : undefined
}

export function getPlaygroundRunEventsUrl(
  conversationId: string,
  runId: string
): string {
  return `${API_ENDPOINTS.CONVERSATIONS}/${encodeURIComponent(conversationId)}/runs/${encodeURIComponent(runId)}/events`
}
