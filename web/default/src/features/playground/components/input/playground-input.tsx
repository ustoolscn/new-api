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
import {
  ArrowUp,
  Globe,
  Image as ImageIcon,
  Loader2,
  Square,
  X,
} from 'lucide-react'
import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
} from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { cn } from '@/lib/utils'

import { preparePlaygroundImage } from '../../api'
import type {
  ChatSkillsConfig,
  GroupOption,
  Message,
  ModelCapabilityMeta,
  ModelOption,
  PlaygroundConfig,
  ReasoningEffort,
} from '../../types'
import { ChatContextUsage } from './chat-context-usage'
import { ChatMediaSkillPicker } from './chat-media-skill-picker'
import { ChatModelPicker } from './chat-model-picker'

const MAX_ATTACHED_IMAGES = 6

export interface PendingReferenceImage {
  id: string
  url: string
  name: string
}

interface PlaygroundInputProps {
  config: PlaygroundConfig
  messages: Message[]
  disabled?: boolean
  isGenerating?: boolean
  isCompacting?: boolean
  models: ModelOption[]
  modelValue: string
  isModelLoading?: boolean
  groups: GroupOption[]
  groupValue: string
  capabilities: Record<string, ModelCapabilityMeta>
  pendingReferences: PendingReferenceImage[]
  onRemovePendingReference: (id: string) => void
  onSkillsChange: (skills: ChatSkillsConfig) => void
  onSelectGroupAndModel: (group: string, model: string) => void
  onReasoningChange: (effort: ReasoningEffort) => void
  onCompactContext: () => Promise<void>
  onStop?: () => void
  onSubmit: (text: string, imageUrls?: string[]) => void
}

interface UploadedImage {
  id: string
  name: string
  url: string
}

export function PlaygroundInput({
  config,
  messages,
  disabled = false,
  isGenerating = false,
  isCompacting = false,
  models,
  modelValue,
  isModelLoading = false,
  groups,
  groupValue,
  capabilities,
  pendingReferences,
  onRemovePendingReference,
  onSkillsChange,
  onSelectGroupAndModel,
  onReasoningChange,
  onCompactContext,
  onStop,
  onSubmit,
}: PlaygroundInputProps) {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const [uploadedImages, setUploadedImages] = useState<UploadedImage[]>([])
  const [isUploadingImage, setIsUploadingImage] = useState(false)
  const [isDragging, setIsDragging] = useState(false)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)

  const skills: ChatSkillsConfig = config.skills ?? {}

  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(180, Math.max(44, el.scrollHeight))}px`
  }, [text])

  const totalImagesCount = uploadedImages.length + pendingReferences.length

  const attachFiles = async (rawFiles: FileList | File[]) => {
    const files = [...rawFiles]
    const imageFiles = files.filter((file) => file.type.startsWith('image/'))
    if (files.length > 0 && imageFiles.length === 0) {
      toast.error(t('No files match the accepted types.'))
      return
    }
    if (imageFiles.length === 0) return

    const remaining = MAX_ATTACHED_IMAGES - totalImagesCount
    if (remaining <= 0) {
      toast.error(
        t('Up to {{count}} images per message', { count: MAX_ATTACHED_IMAGES })
      )
      return
    }

    const batch = imageFiles.slice(0, remaining)
    setIsUploadingImage(true)
    try {
      const prepared = await Promise.all(
        batch.map((file) => preparePlaygroundImage(file))
      )
      setUploadedImages((prev) => [
        ...prev,
        ...prepared.map((img, idx) => ({
          id: `${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
          name: img.filename || batch[idx]?.name || t('Image'),
          url: img.url,
        })),
      ])
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('Request failed'))
    } finally {
      setIsUploadingImage(false)
    }
  }

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files
    event.target.value = ''
    if (files && files.length > 0) {
      void attachFiles(files)
    }
  }

  const handlePaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = [...event.clipboardData.files].filter((f) =>
      f.type.startsWith('image/')
    )
    if (files.length > 0) {
      event.preventDefault()
      void attachFiles(files)
    }
  }

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setIsDragging(false)
    if (event.dataTransfer.files?.length) {
      void attachFiles(event.dataTransfer.files)
    }
  }

  const allAttachmentUrls = [
    ...pendingReferences.map((r) => r.url),
    ...uploadedImages.map((img) => img.url),
  ]

  const canSend =
    !disabled &&
    !isUploadingImage &&
    (text.trim().length > 0 || allAttachmentUrls.length > 0) &&
    Boolean(modelValue)

  const handleSend = () => {
    const trimmed = text.trim()
    if (!canSend) return
    onSubmit(trimmed, allAttachmentUrls)
    setText('')
    setUploadedImages([])
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      event.key === 'Enter' &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault()
      handleSend()
    }
  }

  const placeholder = modelValue
    ? t('Message {{model}}...', { model: modelValue })
    : t('Ask anything')

  return (
    <div className='shrink-0 px-3 pt-2 pb-3 sm:px-6 sm:pb-4'>
      <div className='mx-auto w-full max-w-[820px]'>
        <div
          onDragOver={(e) => {
            e.preventDefault()
            setIsDragging(true)
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className={cn(
            'border-border/80 bg-card/85 relative flex flex-col rounded-2xl border shadow-xs backdrop-blur-sm transition-all',
            'focus-within:border-primary/45 focus-within:ring-primary/10 focus-within:ring-2',
            isDragging && 'border-primary ring-primary/20 ring-2'
          )}
        >
          {/* Reference / uploaded image strip */}
          {(pendingReferences.length > 0 || uploadedImages.length > 0) && (
            <div className='flex flex-wrap items-center gap-2 px-3 pt-3 pb-1'>
              {pendingReferences.map((ref) => (
                <div
                  key={ref.id}
                  className='border-primary/40 bg-primary/5 group relative flex items-center gap-1.5 rounded-lg border p-1 pr-2'
                >
                  <img
                    src={ref.url}
                    alt={ref.name}
                    className='size-9 rounded-md object-cover'
                  />
                  <div className='max-w-[110px] leading-tight'>
                    <div className='text-primary text-[10px] font-medium'>
                      {t('Reference')}
                    </div>
                    <div className='text-muted-foreground truncate text-[10.5px]'>
                      {ref.name}
                    </div>
                  </div>
                  <button
                    type='button'
                    onClick={() => onRemovePendingReference(ref.id)}
                    aria-label={t('Remove image')}
                    className='bg-background/90 text-muted-foreground hover:text-foreground border-border absolute -top-1.5 -right-1.5 flex size-4 cursor-pointer items-center justify-center rounded-full border shadow-xs'
                  >
                    <X className='size-2.5' />
                  </button>
                </div>
              ))}
              {uploadedImages.map((img) => (
                <div
                  key={img.id}
                  className='border-border/70 bg-muted/40 group relative size-12 overflow-hidden rounded-lg border'
                >
                  <img
                    src={img.url}
                    alt={img.name}
                    className='size-full object-cover'
                  />
                  <button
                    type='button'
                    onClick={() =>
                      setUploadedImages((prev) =>
                        prev.filter((item) => item.id !== img.id)
                      )
                    }
                    aria-label={t('Remove image')}
                    className='bg-background/90 text-muted-foreground hover:text-foreground border-border absolute top-0.5 right-0.5 flex size-4 cursor-pointer items-center justify-center rounded-full border opacity-90 shadow-xs transition-opacity'
                  >
                    <X className='size-2.5' />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Textarea */}
          <textarea
            ref={textareaRef}
            rows={1}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            placeholder={placeholder}
            disabled={disabled && !isGenerating}
            className='placeholder:text-muted-foreground/75 text-foreground max-h-[180px] min-h-[44px] w-full resize-none bg-transparent px-3.5 pt-3 pb-1.5 text-sm leading-relaxed focus:outline-none disabled:opacity-60'
          />

          <input
            ref={fileInputRef}
            type='file'
            accept='image/png,image/jpeg,image/webp,image/gif'
            multiple
            className='hidden'
            onChange={handleFileChange}
          />

          {/* Compact Z-API-inspired bottom skill & model toolbar (no legacy sampling parameters) */}
          <div className='flex flex-wrap items-center justify-between gap-2 px-2.5 pt-1 pb-2.5'>
            {/* Left skills cluster: Attach Image | Image Skill (model) | Video Skill (model) | Web Search */}
            <div className='flex min-w-0 flex-wrap items-center gap-1'>
              <button
                type='button'
                disabled={
                  disabled ||
                  isUploadingImage ||
                  totalImagesCount >= MAX_ATTACHED_IMAGES
                }
                onClick={() => fileInputRef.current?.click()}
                title={t('Attach images (or paste / drag & drop)')}
                aria-label={t('Attach images')}
                className='text-muted-foreground hover:bg-muted/70 hover:text-foreground inline-flex size-7 cursor-pointer items-center justify-center rounded-lg transition-colors disabled:opacity-45'
              >
                {isUploadingImage ? (
                  <Loader2 className='size-3.5 animate-spin' />
                ) : (
                  <ImageIcon className='size-4' />
                )}
              </button>

              <span
                className='bg-border/70 mx-0.5 h-3.5 w-px shrink-0'
                aria-hidden='true'
              />

              {/* Image Generation Skill (cascading group -> image model) */}
              <ChatMediaSkillPicker
                kind='image'
                selection={skills.image}
                groups={groups}
                activeGroup={groupValue}
                activeGroupModels={models}
                capabilities={capabilities}
                disabled={disabled}
                onChange={(image) => onSkillsChange({ ...skills, image })}
              />

              {/* Video Generation Skill (cascading group -> video model) */}
              <ChatMediaSkillPicker
                kind='video'
                selection={skills.video}
                groups={groups}
                activeGroup={groupValue}
                activeGroupModels={models}
                capabilities={capabilities}
                disabled={disabled}
                onChange={(video) => onSkillsChange({ ...skills, video })}
              />

              {/* Web Search Skill toggle */}
              <button
                type='button'
                disabled={disabled}
                aria-pressed={Boolean(skills.webSearch)}
                onClick={() =>
                  onSkillsChange({ ...skills, webSearch: !skills.webSearch })
                }
                title={t('Enable live web search skill for the chat model')}
                className={cn(
                  'inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg border px-2 text-xs font-medium transition-colors disabled:opacity-50',
                  skills.webSearch
                    ? 'border-primary/40 bg-primary/10 text-primary hover:bg-primary/15'
                    : 'text-muted-foreground hover:bg-muted/70 hover:text-foreground border-transparent bg-transparent'
                )}
              >
                <Globe className='size-3.5 shrink-0' />
                <span>{t('Web Search Skill')}</span>
              </button>
            </div>

            {/* Right controls cluster: Context ring + Base Chat Model Picker + Send/Stop */}
            <div className='ms-auto flex items-center gap-1.5'>
              <ChatContextUsage
                messages={messages}
                model={modelValue}
                systemPrompt={config.systemPrompt}
                disabled={disabled}
                isCompacting={isCompacting}
                onCompact={onCompactContext}
              />

              <ChatModelPicker
                groups={groups}
                groupValue={groupValue}
                models={models}
                modelValue={modelValue}
                reasoningEffort={config.reasoningEffort ?? ''}
                capabilities={capabilities}
                disabled={disabled}
                isLoading={isModelLoading}
                onSelectGroupAndModel={onSelectGroupAndModel}
                onReasoningChange={onReasoningChange}
              />

              {isGenerating ? (
                <button
                  type='button'
                  onClick={onStop}
                  aria-label={t('Stop generating')}
                  title={t('Stop generating')}
                  className='bg-destructive text-destructive-foreground hover:bg-destructive/90 inline-flex size-8 cursor-pointer items-center justify-center rounded-full transition-colors'
                >
                  <Square className='size-3 fill-current' />
                </button>
              ) : (
                <button
                  type='button'
                  disabled={!canSend}
                  onClick={handleSend}
                  aria-label={t('Send message')}
                  title={t('Send message')}
                  className={cn(
                    'inline-flex size-8 cursor-pointer items-center justify-center rounded-full transition-colors',
                    canSend
                      ? 'bg-primary text-primary-foreground hover:bg-primary/90'
                      : 'bg-muted text-muted-foreground cursor-not-allowed opacity-60'
                  )}
                >
                  <ArrowUp className='size-4' />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Subtle footer hint matching Z-API */}
        <div className='text-muted-foreground/75 mt-1.5 flex items-center justify-between px-1 text-[11px]'>
          <span>
            {t('Web chat shares your account balance and group permissions.')}
          </span>
          <span className='hidden sm:inline'>
            {t('Enter to send, Shift + Enter for new line.')}
          </span>
        </div>
      </div>
    </div>
  )
}
