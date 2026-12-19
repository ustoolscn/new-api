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
import { ChevronLeft, ChevronRight, Download, ExternalLink } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Skeleton } from '@/components/ui/skeleton'

interface ImageDialogProps {
  imageUrl: string
  imageUrls?: string[]
  downloadUrl?: string
  downloadUrls?: string[]
  taskId?: string
  open: boolean
  onOpenChange: (open: boolean) => void
}

function toDisplayUrl(url: string): string {
  if (url.startsWith('/') && typeof window !== 'undefined') {
    return `${window.location.origin}${url}`
  }
  return url
}

export function ImageDialog({
  imageUrl,
  imageUrls,
  downloadUrl,
  downloadUrls,
  taskId,
  open,
  onOpenChange,
}: ImageDialogProps) {
  const { t } = useTranslation()
  const [activeIndex, setActiveIndex] = useState(0)
  const [isLoading, setIsLoading] = useState(true)
  const [hasError, setHasError] = useState(false)

  const urls = imageUrls && imageUrls.length > 0 ? imageUrls : [imageUrl]
  const safeIndex = activeIndex < urls.length ? activeIndex : 0
  const currentUrl = urls[safeIndex] || imageUrl
  const currentDownloadUrl =
    downloadUrls?.[safeIndex] || downloadUrl || currentUrl
  const displayUrl = toDisplayUrl(currentUrl)

  // Reset loading state when dialog opens
  const handleOpenChange = (newOpen: boolean) => {
    if (newOpen) {
      setActiveIndex(0)
      setIsLoading(true)
      setHasError(false)
    }
    onOpenChange(newOpen)
  }

  const switchIndex = (nextIndex: number) => {
    setActiveIndex(nextIndex)
    setIsLoading(true)
    setHasError(false)
  }

  const handleImageLoad = () => {
    setIsLoading(false)
    setHasError(false)
  }

  const handleImageError = () => {
    setIsLoading(false)
    setHasError(true)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={handleOpenChange}
      title={t('Image Preview')}
      description={
        taskId ? `${t('Task ID:')} ${taskId}` : t('View the generated image')
      }
      contentClassName='sm:max-w-3xl'
      contentHeight='auto'
      bodyClassName='space-y-4'
    >
      <ScrollArea className='max-h-[600px]'>
        <div className='py-4'>
          <div className='bg-muted/50 relative flex min-h-[300px] items-center justify-center rounded-lg border'>
            {/* Skeleton - show when loading or error */}
            {(isLoading || hasError) && (
              <Skeleton className='absolute inset-0 h-full w-full rounded-lg' />
            )}

            {/* Actual Image */}
            <img
              key={currentUrl}
              src={currentUrl}
              alt={t('Generated image')}
              className={`max-h-[550px] w-full rounded-lg object-contain ${
                isLoading || hasError ? 'opacity-0' : 'opacity-100'
              }`}
              onLoad={handleImageLoad}
              onError={handleImageError}
              loading='lazy'
            />

            {/* Error text overlay (shown on skeleton) */}
            {hasError && (
              <div className='absolute inset-0 flex items-center justify-center'>
                <p className='text-muted-foreground text-sm'>
                  {t('Failed to load image')}
                </p>
              </div>
            )}
          </div>

          {urls.length > 1 && (
            <div className='mt-3 flex items-center justify-between gap-2'>
              <Button
                type='button'
                size='sm'
                variant='outline'
                disabled={safeIndex === 0}
                onClick={() => switchIndex(safeIndex - 1)}
              >
                <ChevronLeft className='size-3.5' />
                {t('Previous')}
              </Button>
              <span className='text-muted-foreground font-mono text-xs tabular-nums'>
                {safeIndex + 1} / {urls.length}
              </span>
              <Button
                type='button'
                size='sm'
                variant='outline'
                disabled={safeIndex >= urls.length - 1}
                onClick={() => switchIndex(safeIndex + 1)}
              >
                {t('Next')}
                <ChevronRight className='size-3.5' />
              </Button>
            </div>
          )}

          {/* Image URL & Actions */}
          <div className='bg-muted mt-4 flex flex-wrap items-center justify-between gap-2 rounded-md p-3'>
            <p className='text-muted-foreground min-w-0 flex-1 font-mono text-xs break-all'>
              {displayUrl}
            </p>
            <div className='flex shrink-0 items-center gap-1.5'>
              <Button
                size='sm'
                variant='outline'
                render={
                  <a
                    href={currentUrl}
                    target='_blank'
                    rel='noopener noreferrer'
                  />
                }
              >
                <ExternalLink className='size-3.5' />
                {t('Open')}
              </Button>
              <Button
                size='sm'
                render={
                  <a
                    href={currentDownloadUrl}
                    download
                    target='_blank'
                    rel='noopener noreferrer'
                  />
                }
              >
                <Download className='size-3.5' />
                {t('Download')}
              </Button>
            </div>
          </div>
        </div>
      </ScrollArea>
    </Dialog>
  )
}
