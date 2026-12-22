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
import { Coins, Dices, Ticket, UsersRound } from 'lucide-react'
import { useFormContext, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldTitle,
} from '@/components/ui/field'
import { FieldHelpTooltip } from '@/components/ui/field-help-tooltip'
import {
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { getCurrencyDisplay, getCurrencyLabel } from '@/lib/currency'

import type { RedemptionFormValues } from '../lib'

const choiceClass =
  'h-auto min-h-9 min-w-0 whitespace-normal px-2 py-1.5 aria-pressed:border-primary/60 aria-pressed:bg-primary/10 aria-pressed:text-primary'

export function RedemptionScopeField(props: { isUpdate: boolean }) {
  const { t } = useTranslation()
  const { control } = useFormContext<RedemptionFormValues>()
  return (
    <FormField
      control={control}
      name='shared'
      render={({ field }) => (
        <Field>
          <FieldTitle>{t('Redemption scope')}</FieldTitle>
          {props.isUpdate ? (
            <span className='text-sm'>
              {field.value ? t('Shared code') : t('Single-use code')}
            </span>
          ) : (
            <ToggleGroup
              aria-label={t('Redemption scope')}
              variant='outline'
              spacing={2}
              className='grid w-full grid-cols-2'
              value={[field.value ? 'shared' : 'single']}
              onValueChange={([value]) => {
                if (value) field.onChange(value === 'shared')
              }}
            >
              <ToggleGroupItem value='single' className={choiceClass}>
                <Ticket aria-hidden />
                {t('Single-use code')}
              </ToggleGroupItem>
              <ToggleGroupItem value='shared' className={choiceClass}>
                <UsersRound aria-hidden />
                {t('Shared code')}
              </ToggleGroupItem>
            </ToggleGroup>
          )}
          <FieldDescription inline>
            {field.value
              ? t(
                  'Everyone is eligible. One claim per account, while supplies last.'
                )
              : t(
                  'Only the first person to redeem each code receives the credit.'
                )}
          </FieldDescription>
        </Field>
      )}
    />
  )
}

function AmountField(props: {
  name: 'quota_dollars' | 'min_quota_dollars' | 'max_quota_dollars'
  label: string
}) {
  const { t } = useTranslation()
  const { control } = useFormContext<RedemptionFormValues>()
  const tokensOnly = getCurrencyDisplay().meta.kind === 'tokens'
  return (
    <FormField
      control={control}
      name={props.name}
      render={({ field }) => (
        <FormItem className='min-w-0'>
          <FormLabel>{props.label}</FormLabel>
          <FormControl>
            <Input
              {...field}
              type='number'
              min={0}
              step={tokensOnly ? 1 : 'any'}
              inputMode={tokensOnly ? 'numeric' : 'decimal'}
              placeholder={
                tokensOnly
                  ? t('Enter quota in tokens')
                  : t('Enter quota in {{currency}}', {
                      currency: getCurrencyLabel(),
                    })
              }
              value={field.value || ''}
              onChange={(event) =>
                field.onChange(event.target.valueAsNumber || 0)
              }
            />
          </FormControl>
          <FormMessage />
        </FormItem>
      )}
    />
  )
}

export function RedemptionAwardFields() {
  const { t } = useTranslation()
  const { control } = useFormContext<RedemptionFormValues>()
  const [shared, random] = useWatch({ control, name: ['shared', 'random'] })
  const currency = getCurrencyLabel()

  return (
    <FieldGroup className='gap-4'>
      {shared && (
        <FormField
          control={control}
          name='random'
          render={({ field }) => (
            <Field>
              <FieldTitle>
                {t('Award per account')}
                <FieldHelpTooltip>
                  {t(
                    'Each account draws an independent amount within the range. Previous awards never change.'
                  )}
                </FieldHelpTooltip>
              </FieldTitle>
              <ToggleGroup
                aria-label={t('Award per account')}
                variant='outline'
                spacing={2}
                className='grid w-full grid-cols-2'
                value={[field.value ? 'random' : 'fixed']}
                onValueChange={([value]) => {
                  if (value) field.onChange(value === 'random')
                }}
              >
                <ToggleGroupItem value='fixed' className={choiceClass}>
                  <Coins aria-hidden />
                  {t('Fixed amount')}
                </ToggleGroupItem>
                <ToggleGroupItem value='random' className={choiceClass}>
                  <Dices aria-hidden />
                  {t('Random amount')}
                </ToggleGroupItem>
              </ToggleGroup>
            </Field>
          )}
        />
      )}
      {shared && random ? (
        <div className='grid grid-cols-2 items-start gap-3'>
          <AmountField
            name='min_quota_dollars'
            label={t('Minimum ({{currency}})', { currency })}
          />
          <AmountField
            name='max_quota_dollars'
            label={t('Maximum ({{currency}})', { currency })}
          />
        </div>
      ) : (
        <AmountField
          name='quota_dollars'
          label={t('Quota ({{currency}})', { currency })}
        />
      )}
    </FieldGroup>
  )
}
