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
import { Download, Expand, ImagePlus, Minimize2, Sparkles } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import {
  CodeBlock,
  CodeBlockCopyButton,
} from '@/components/ai-elements/code-block'
import { Loader } from '@/components/ai-elements/loader'
import { MessageContent } from '@/components/ai-elements/message'
import {
  Reasoning,
  ReasoningContent,
  ReasoningTrigger,
} from '@/components/ai-elements/reasoning'
import { Response } from '@/components/ai-elements/response'
import { Shimmer } from '@/components/ai-elements/shimmer'
import {
  Source,
  Sources,
  SourcesContent,
  SourcesTrigger,
} from '@/components/ai-elements/sources'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { getLobeIcon } from '@/lib/lobe-icon'
import { cn } from '@/lib/utils'

function inferModelIconKey(modelName: string): string {
  const n = modelName.toLowerCase()
  if (n.includes('claude')) return 'Anthropic'
  if (n.includes('gpt') || n.includes('o1') || n.includes('o3') || n.includes('dall-e') || n.includes('sora')) return 'OpenAI'
  if (n.includes('gemini') || n.includes('veo') || n.includes('imagen')) return 'Google'
  if (n.includes('deepseek')) return 'DeepSeek'
  if (n.includes('qwen')) return 'Qwen'
  if (n.includes('glm')) return 'Zhipu'
  if (n.includes('grok')) return 'XAI'
  if (n.includes('kimi') || n.includes('moonshot')) return 'Moonshot'
  return 'OpenAI'
}

import { MESSAGE_STATUS } from '../../constants'
import {
  getMessageAlignmentClass,
  getMessageContentState,
  isErrorMessage,
  type MessageAlignment,
} from '../../lib'
import { getMessageContentStyles } from '../../lib/message/message-styles'
import type { ChatMediaItem, Message } from '../../types'
import { ChatMediaResultCard } from './chat-media-result-card'
import { ChatWebSearchCard } from './chat-web-search-card'
import { MessageError } from './message-error'
import { MessageMetadata } from './message-metadata'

type PlaygroundMessageContentProps = {
  actions: ReactNode
  alignment: MessageAlignment
  errorActions?: ReactNode
  isSourceVisible?: boolean
  message: Message
  versionContent: string
  onUseReferenceImage?: (url: string) => void
  onUpdateMediaItem?: (nextItem: ChatMediaItem) => void
}

function triggerDownload(url: string, filename: string) {
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.target = '_blank'
  a.rel = 'noreferrer'
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
}

export function PlaygroundMessageContent({
  actions,
  alignment,
  errorActions,
  isSourceVisible = false,
  message,
  versionContent,
  onUseReferenceImage,
  onUpdateMediaItem,
}: PlaygroundMessageContentProps) {
  const { t } = useTranslation()
  const [previewImage, setPreviewImage] = useState<{
    url: string
    caption?: string
  } | null>(null)
  const {
    displayContent,
    hasReasoning,
    hasSources,
    reasoningContent,
    showLoader,
    showMessageContent,
    sources,
  } = getMessageContentState(message, versionContent)
  const isError = isErrorMessage(message)
  const isMessageFinal =
    message.status !== MESSAGE_STATUS.LOADING &&
    message.status !== MESSAGE_STATUS.STREAMING
  const hasGeneratedImages = Boolean(message.generatedImages?.length)
  const hasMediaItems = Boolean(message.mediaItems?.length)
  const hasWebSearch = Boolean(
    message.webSearch &&
      (message.webSearch.calls.length > 0 ||
        message.webSearch.citations.length > 0)
  )
  const shouldRenderBody =
    showMessageContent || hasGeneratedImages || hasMediaItems || hasWebSearch

  return (
    <div
      className={cn(
        'flex w-full min-w-0 flex-col',
        getMessageAlignmentClass(alignment)
      )}
    >
      {/* Assistant model header badge (Z-API style) */}
      {message.from === 'assistant' && (
        <div className='mb-1.5 flex items-center gap-1.5'>
          <span className='bg-primary/10 text-primary grid size-5 shrink-0 place-items-center rounded-md'>
            {message.model ? (
              getLobeIcon(inferModelIconKey(message.model), 13)
            ) : (
              <Sparkles className='size-3' />
            )}
          </span>
          <span className='text-muted-foreground truncate font-mono text-[11px] font-medium'>
            {message.model || t('Assistant')}
          </span>
          {message.isCompactionSummary && (
            <span className='bg-muted text-muted-foreground inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px]'>
              <Minimize2 className='size-2.5' />
              {t('Compacted memory')}
            </span>
          )}
        </div>
      )}

      {hasSources && (
        <Sources>
          <SourcesTrigger count={sources.length} />
          <SourcesContent>
            {sources.map((source) => (
              <Source
                href={source.href}
                key={`${source.href}-${source.title}`}
                title={source.title}
              />
            ))}
          </SourcesContent>
        </Sources>
      )}

      {hasReasoning && (
        <Reasoning
          defaultOpen
          duration={message.reasoning?.duration}
          isStreaming={message.isReasoningStreaming}
        >
          <ReasoningTrigger />
          <ReasoningContent>{reasoningContent}</ReasoningContent>
        </Reasoning>
      )}

      {hasWebSearch && message.webSearch && (
        <ChatWebSearchCard trace={message.webSearch} />
      )}

      {showLoader && (
        <div className='flex items-center gap-2 py-2'>
          <Loader />
          <Shimmer className='text-sm' duration={1}>
            {message.activeToolHint || t('Responding...')}
          </Shimmer>
        </div>
      )}

      {!showLoader && message.activeToolHint && !isMessageFinal && (
        <div className='text-muted-foreground mb-2 flex items-center gap-2 text-xs'>
          <Loader />
          <span>{message.activeToolHint}</span>
        </div>
      )}

      {isError && (
        <>
          <MessageError message={message} className='mb-2' />
          <MessageMetadata alignment={alignment} message={message} />
          {errorActions}
        </>
      )}

      {!isError && shouldRenderBody && (
        <>
          {isSourceVisible ? (
            <CodeBlock
              code={versionContent}
              className='my-0 group-[.is-assistant]:w-full group-[.is-assistant]:max-w-[78ch]'
              collapsedLines={24}
              defaultCollapsed={false}
              language='markdown'
              maxExpandedLines={48}
              showLineNumbers
              showToolbar
              title={t('Raw response')}
            >
              <CodeBlockCopyButton />
            </CodeBlock>
          ) : (
            <MessageContent
              variant='flat'
              className={cn(getMessageContentStyles())}
            >
              {displayContent && (
                <Response final={isMessageFinal}>{displayContent}</Response>
              )}

              {message.imageUrls?.length ? (
                <div className='mt-2 flex flex-wrap gap-2'>
                  {message.imageUrls.map((imageUrl, imageIndex) => (
                    <div
                      key={`${message.key}-image-${imageIndex}`}
                      className='group/img border-border bg-muted relative size-32 overflow-hidden rounded-xl border'
                    >
                      <button
                        type='button'
                        onClick={() => setPreviewImage({ url: imageUrl })}
                        className='block size-full cursor-pointer'
                        title={t('Preview')}
                      >
                        <img
                          alt=''
                          className='size-full object-cover'
                          src={imageUrl}
                        />
                      </button>
                      {onUseReferenceImage && (
                        <button
                          type='button'
                          onClick={() => onUseReferenceImage(imageUrl)}
                          title={t('Use as reference')}
                          className='bg-background/85 text-foreground hover:bg-background absolute right-1.5 bottom-1.5 inline-flex h-6 cursor-pointer items-center gap-1 rounded-md border px-1.5 text-[10px] font-medium opacity-0 shadow-xs transition-opacity group-hover/img:opacity-100'
                        >
                          <ImagePlus className='size-3' />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              ) : null}

              {message.mediaItems?.length ? (
                <div className='mt-2 space-y-3'>
                  {message.mediaItems.map((mediaItem) => (
                    <ChatMediaResultCard
                      key={mediaItem.id}
                      item={mediaItem}
                      onUpdateItem={onUpdateMediaItem}
                      onPreviewImage={(url) =>
                        setPreviewImage({ url, caption: mediaItem.prompt })
                      }
                      onUseReferenceImage={onUseReferenceImage}
                    />
                  ))}
                </div>
              ) : null}

              {message.generatedImages?.length ? (
                <div className='mt-2.5 grid max-w-[600px] grid-cols-1 gap-3 sm:grid-cols-2'>
                  {message.generatedImages.map((img, idx) => (
                    <div
                      key={`${message.key}-gen-${idx}`}
                      className='bg-card border-border/75 overflow-hidden rounded-xl border shadow-xs'
                    >
                      <button
                        type='button'
                        onClick={() =>
                          setPreviewImage({
                            url: img.url,
                            caption: img.revisedPrompt,
                          })
                        }
                        className='group/genimg bg-muted/40 relative block aspect-square w-full cursor-pointer overflow-hidden'
                      >
                        <img
                          src={img.url}
                          alt={img.revisedPrompt || t('Generated image')}
                          className='size-full object-cover transition-transform duration-300 group-hover/genimg:scale-[1.02]'
                        />
                        <span className='bg-background/85 text-foreground absolute top-2 right-2 grid size-7 place-items-center rounded-md border opacity-80 shadow-xs transition-opacity group-hover/genimg:opacity-100'>
                          <Expand className='size-3.5' />
                        </span>
                      </button>
                      <div className='border-border/60 flex items-center justify-between gap-2 border-t px-2.5 py-2'>
                        {onUseReferenceImage ? (
                          <Button
                            type='button'
                            size='xs'
                            variant='ghost'
                            className='h-6 gap-1 px-2 text-[11px]'
                            onClick={() => onUseReferenceImage(img.url)}
                          >
                            <ImagePlus className='size-3' />
                            {t('Use as reference')}
                          </Button>
                        ) : (
                          <span />
                        )}
                        <Button
                          type='button'
                          size='xs'
                          variant='outline'
                          className='h-6 gap-1 px-2 text-[11px]'
                          onClick={() =>
                            triggerDownload(
                              img.url,
                              `generated-${Date.now()}-${idx + 1}.png`
                            )
                          }
                        >
                          <Download className='size-3' />
                          {t('Download')}
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}
            </MessageContent>
          )}
          <MessageMetadata alignment={alignment} message={message} />
          {actions}
        </>
      )}

      <Dialog
        open={Boolean(previewImage)}
        onOpenChange={(open) => {
          if (!open) setPreviewImage(null)
        }}
      >
        <DialogContent className='sm:max-w-3xl'>
          <DialogHeader className='pr-8'>
            <DialogTitle className='text-sm'>
              {t('Image preview')}
            </DialogTitle>
          </DialogHeader>
          {previewImage && (
            <div className='space-y-3'>
              <div className='bg-muted/30 flex max-h-[70vh] items-center justify-center overflow-hidden rounded-lg border'>
                <img
                  src={previewImage.url}
                  alt={previewImage.caption || ''}
                  className='max-h-[70vh] w-auto object-contain'
                />
              </div>
              {previewImage.caption && (
                <p className='text-muted-foreground text-xs leading-relaxed'>
                  {previewImage.caption}
                </p>
              )}
              <div className='flex items-center justify-end gap-2'>
                {onUseReferenceImage && (
                  <Button
                    type='button'
                    size='sm'
                    variant='outline'
                    onClick={() => {
                      onUseReferenceImage(previewImage.url)
                      setPreviewImage(null)
                    }}
                  >
                    <ImagePlus className='size-3.5' />
                    {t('Use as reference')}
                  </Button>
                )}
                <Button
                  type='button'
                  size='sm'
                  onClick={() =>
                    triggerDownload(
                      previewImage.url,
                      `image-${Date.now()}.png`
                    )
                  }
                >
                  <Download className='size-3.5' />
                  {t('Download')}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
