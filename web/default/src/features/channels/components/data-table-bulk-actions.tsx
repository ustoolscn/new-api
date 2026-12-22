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
import { useQueryClient } from '@tanstack/react-query'
import { Power, PowerOff, Tag, Trash2, X } from 'lucide-react'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import {
  ADMIN_PERMISSION_ACTIONS,
  ADMIN_PERMISSION_RESOURCES,
  hasPermission,
} from '@/lib/admin-permissions'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import {
  handleBatchDelete,
  handleBatchDisable,
  handleBatchEnable,
  handleBatchSetTag,
} from '../lib'

interface ChannelsBulkActionsProps {
  selectedIds: number[]
  onClearSelection: () => void
}

export function DataTableBulkActions(props: ChannelsBulkActionsProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [showTagDialog, setShowTagDialog] = useState(false)
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
  const [tagValue, setTagValue] = useState('')
  const currentUser = useAuthStore((s) => s.auth.user)
  const canEditSensitive = hasPermission(
    currentUser,
    ADMIN_PERMISSION_RESOURCES.CHANNEL,
    ADMIN_PERMISSION_ACTIONS.SENSITIVE_WRITE
  )

  const selectedIds = props.selectedIds
  const selectedCount = selectedIds.length

  if (selectedCount === 0) {
    return null
  }

  const handleEnableAll = () => {
    void handleBatchEnable(selectedIds, queryClient, props.onClearSelection)
  }

  const handleDisableAll = () => {
    void handleBatchDisable(selectedIds, queryClient, props.onClearSelection)
  }

  const handleDeleteAll = () => {
    if (!canEditSensitive) return
    void handleBatchDelete(selectedIds, queryClient, () => {
      setShowDeleteConfirm(false)
      props.onClearSelection()
    })
  }

  const handleSetTag = () => {
    void handleBatchSetTag(
      selectedIds,
      tagValue.trim() || null,
      queryClient,
      () => {
        setShowTagDialog(false)
        setTagValue('')
        props.onClearSelection()
      }
    )
  }

  const toolbarNode = (
    <div
      role='toolbar'
      aria-label={t('Batch Operations')}
      className={cn(
        'fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-xl',
        'transition-all duration-200 ease-out'
      )}
    >
      <div className='bg-background/95 supports-[backdrop-filter]:bg-background/85 flex items-center gap-x-2 rounded-xl border p-2 shadow-xl backdrop-blur-lg'>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type='button'
                variant='outline'
                size='icon-sm'
                onClick={props.onClearSelection}
                aria-label={t('Clear selection')}
              />
            }
          >
            <X className='size-4' />
          </TooltipTrigger>
          <TooltipContent>{t('Clear selection')}</TooltipContent>
        </Tooltip>

        <Separator className='h-5' orientation='vertical' aria-hidden='true' />

        <div className='flex items-center gap-x-1.5 text-sm whitespace-nowrap'>
          <Badge variant='default' className='min-w-7 rounded-lg tabular-nums'>
            {selectedCount}
          </Badge>
          <span className='text-muted-foreground hidden sm:inline'>
            {t('selected')}
          </span>
        </div>

        <Separator className='h-5' orientation='vertical' aria-hidden='true' />

        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type='button'
                variant='outline'
                size='icon-sm'
                onClick={handleEnableAll}
                aria-label={t('Enable selected channels')}
              />
            }
          >
            <Power className='size-4' />
          </TooltipTrigger>
          <TooltipContent>{t('Enable selected channels')}</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type='button'
                variant='outline'
                size='icon-sm'
                onClick={handleDisableAll}
                aria-label={t('Disable selected channels')}
              />
            }
          >
            <PowerOff className='size-4' />
          </TooltipTrigger>
          <TooltipContent>{t('Disable selected channels')}</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type='button'
                variant='outline'
                size='icon-sm'
                onClick={() => setShowTagDialog(true)}
                aria-label={t('Set tag for selected channels')}
              />
            }
          >
            <Tag className='size-4' />
          </TooltipTrigger>
          <TooltipContent>{t('Set tag for selected channels')}</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type='button'
                variant='destructive'
                size='icon-sm'
                onClick={() => {
                  if (!canEditSensitive) return
                  setShowDeleteConfirm(true)
                }}
                disabled={!canEditSensitive}
                aria-label={t('Delete selected channels')}
              />
            }
          >
            <Trash2 className='size-4' />
          </TooltipTrigger>
          <TooltipContent>
            {canEditSensitive
              ? t('Delete selected channels')
              : t('No permission to perform this action')}
          </TooltipContent>
        </Tooltip>
      </div>
    </div>
  )

  return (
    <>
      {typeof document === 'undefined'
        ? toolbarNode
        : createPortal(toolbarNode, document.body)}

      <Dialog
        open={showTagDialog}
        onOpenChange={setShowTagDialog}
        title={t('Set Tag')}
        description={
          <>
            {t('Set a tag for')} {selectedIds.length}{' '}
            {t('selected channel(s). Leave empty to remove tag.')}
          </>
        }
        contentHeight='auto'
        bodyClassName='space-y-4'
        footer={
          <>
            <Button
              type='button'
              variant='outline'
              onClick={() => {
                setShowTagDialog(false)
                setTagValue('')
              }}
            >
              {t('Cancel')}
            </Button>
            <Button type='button' onClick={handleSetTag}>
              {t('Set Tag')}
            </Button>
          </>
        }
      >
        <div className='grid gap-2 py-2'>
          <Label htmlFor='bulk-tag-input'>{t('Tag')}</Label>
          <Input
            id='bulk-tag-input'
            placeholder={t('Enter tag name (optional)')}
            value={tagValue}
            onChange={(e) => setTagValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                handleSetTag()
              }
            }}
          />
        </div>
      </Dialog>

      <Dialog
        open={showDeleteConfirm}
        onOpenChange={setShowDeleteConfirm}
        title={t('Delete Channels?')}
        description={
          <>
            {t('Are you sure you want to delete')} {selectedIds.length}{' '}
            {t('channel(s)? This action cannot be undone.')}
          </>
        }
        contentHeight='auto'
        footer={
          <>
            <Button
              type='button'
              variant='outline'
              onClick={() => setShowDeleteConfirm(false)}
            >
              {t('Cancel')}
            </Button>
            <Button
              type='button'
              variant='destructive'
              onClick={handleDeleteAll}
              disabled={!canEditSensitive}
            >
              {t('Delete')}
            </Button>
          </>
        }
      >
        {' '}
      </Dialog>
    </>
  )
}
