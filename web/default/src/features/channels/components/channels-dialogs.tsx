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
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

import { handleBatchSetTag } from '../lib'
import { useChannels } from './channels-provider'
import { BalanceQueryDialog } from './dialogs/balance-query-dialog'
import { ChannelTestDialog } from './dialogs/channel-test-dialog'
import { CopyChannelDialog } from './dialogs/copy-channel-dialog'
import { EditTagDialog } from './dialogs/edit-tag-dialog'
import { FetchModelsDialog } from './dialogs/fetch-models-dialog'
import { MultiKeyManageDialog } from './dialogs/multi-key-manage-dialog'
import { OllamaModelsDialog } from './dialogs/ollama-models-dialog'
import { TagBatchEditDialog } from './dialogs/tag-batch-edit-dialog'
import { UpstreamUpdateDialog } from './dialogs/upstream-update-dialog'
import { ChannelMutateDrawer } from './drawers/channel-mutate-drawer'
import { ChannelUsageDrawer } from './drawers/channel-usage-drawer'

function BatchSetTagDialog(props: {
  open: boolean
  ids: number[]
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [tagValue, setTagValue] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const handleClose = () => {
    setTagValue('')
    props.onOpenChange(false)
  }

  const handleConfirm = async () => {
    if (submitting || props.ids.length === 0) return
    setSubmitting(true)
    try {
      await handleBatchSetTag(
        props.ids,
        tagValue.trim() || null,
        queryClient,
        handleClose
      )
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={(next) => {
        if (!next) handleClose()
      }}
      title={t('Set Tag')}
      description={
        <>
          {t('Set a tag for')} {props.ids.length}{' '}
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
            onClick={handleClose}
            disabled={submitting}
          >
            {t('Cancel')}
          </Button>
          <Button
            type='button'
            onClick={() => void handleConfirm()}
            disabled={submitting}
          >
            {t('Set Tag')}
          </Button>
        </>
      }
    >
      <div className='grid gap-2 py-2'>
        <Label htmlFor='group-batch-tag'>{t('Tag')}</Label>
        <Input
          id='group-batch-tag'
          placeholder={t('Enter tag name (optional)')}
          value={tagValue}
          onChange={(e) => setTagValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              void handleConfirm()
            }
          }}
        />
      </div>
    </Dialog>
  )
}

export function ChannelsDialogs() {
  const {
    open,
    setOpen,
    currentRow,
    batchTagTargetIds,
    usageTarget,
    setUsageTarget,
    upstream,
    sensitiveVisible,
  } = useChannels()

  return (
    <>
      <ChannelMutateDrawer
        open={open === 'create-channel' || open === 'update-channel'}
        onOpenChange={(v) => !v && setOpen(null)}
        currentRow={open === 'update-channel' ? currentRow : null}
      />

      <ChannelUsageDrawer
        sensitiveVisible={sensitiveVisible}
        open={open === 'channel-usage'}
        onOpenChange={(v) => !v && setOpen(null)}
        target={usageTarget}
        onSelectTarget={setUsageTarget}
      />

      <ChannelTestDialog
        open={open === 'test-channel'}
        onOpenChange={(v) => !v && setOpen(null)}
      />

      <BalanceQueryDialog
        open={open === 'balance-query'}
        onOpenChange={(v) => !v && setOpen(null)}
      />

      <FetchModelsDialog
        open={open === 'fetch-models'}
        onOpenChange={(v) => !v && setOpen(null)}
      />

      <OllamaModelsDialog
        open={open === 'ollama-models'}
        onOpenChange={(v) => !v && setOpen(null)}
      />

      <CopyChannelDialog
        open={open === 'copy-channel'}
        onOpenChange={(v) => !v && setOpen(null)}
      />

      <MultiKeyManageDialog
        open={open === 'multi-key-manage'}
        onOpenChange={(v) => !v && setOpen(null)}
      />

      <TagBatchEditDialog
        open={open === 'tag-batch-edit'}
        onOpenChange={(v) => !v && setOpen(null)}
      />

      <EditTagDialog
        open={open === 'edit-tag'}
        onOpenChange={(v) => !v && setOpen(null)}
      />

      <BatchSetTagDialog
        open={open === 'batch-set-tag'}
        ids={batchTagTargetIds}
        onOpenChange={(v) => !v && setOpen(null)}
      />

      <UpstreamUpdateDialog
        open={upstream.showModal}
        addModels={upstream.addModels}
        removeModels={upstream.removeModels}
        preferredTab={upstream.preferredTab}
        confirmLoading={upstream.applyLoading}
        onConfirm={upstream.applyUpdates}
        onCancel={upstream.closeModal}
      />
    </>
  )
}
