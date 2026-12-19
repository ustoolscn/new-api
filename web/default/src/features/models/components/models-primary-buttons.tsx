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
import { Building2, Plus, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { OpenRouterPriceSyncDialog } from '@/features/system-settings/models/openrouter-price-sync-dialog'

import { useModelPricingMap } from '../lib/use-model-pricing-map'
import { useModels } from './models-provider'

export function ModelsPrimaryButtons({
  defaultOnlyUnset = false,
}: {
  defaultOnlyUnset?: boolean
}) {
  const { t } = useTranslation()
  const { setOpen, setCurrentRow } = useModels()
  const { canManagePricing, configuredModelNames, applyOpenRouterPrices } =
    useModelPricingMap()
  const [syncDialogOpen, setSyncDialogOpen] = useState(false)

  const handleCreateModel = () => {
    setCurrentRow(null)
    setOpen('create-model')
  }

  const handleManageVendors = () => {
    setOpen('create-vendor')
  }

  return (
    <>
      <div className='flex flex-wrap items-center gap-2'>
        {canManagePricing ? (
          <Button
            type='button'
            variant='outline'
            size='sm'
            className='gap-1.5'
            onClick={() => setSyncDialogOpen(true)}
          >
            <Sparkles className='h-3.5 w-3.5' />
            {t('Sync Prices from OpenRouter')}
          </Button>
        ) : null}

        <Button
          type='button'
          variant='outline'
          size='sm'
          className='gap-1.5'
          onClick={handleManageVendors}
        >
          <Building2 className='h-3.5 w-3.5' />
          {t('Manage Vendors')}
        </Button>

        <Button onClick={handleCreateModel} size='sm' className='gap-1.5'>
          <Plus className='h-4 w-4' />
          {t('Add Model')}
        </Button>
      </div>

      {canManagePricing ? (
        <OpenRouterPriceSyncDialog
          open={syncDialogOpen}
          onOpenChange={setSyncDialogOpen}
          existingModelNames={[...configuredModelNames]}
          configuredPriceModelNames={configuredModelNames}
          defaultOnlyUnset={defaultOnlyUnset}
          onApply={async (items) => {
            await applyOpenRouterPrices(items)
            toast.success(
              t('Synced OpenRouter prices for {{count}} models', {
                count: items.length,
              })
            )
          }}
        />
      ) : null}
    </>
  )
}
