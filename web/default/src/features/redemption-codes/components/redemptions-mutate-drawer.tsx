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
import { zodResolver } from '@hookform/resolvers/zod'
import { useQuery } from '@tanstack/react-query'
import { type FormEvent, useEffect, useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { DateTimePicker } from '@/components/datetime-picker'
import {
  SideDrawerSection,
  sideDrawerContentClassName,
  sideDrawerFooterClassName,
  sideDrawerFormClassName,
  sideDrawerHeaderClassName,
} from '@/components/drawer-layout'
import { Button } from '@/components/ui/button'
import {
  Form,
  FormControl,
  FormDescription,
  FormDescriptionModeProvider,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { useDebounce } from '@/hooks'
import { formatQuota, parseQuotaFromDollars } from '@/lib/format'
import { addTimeToDate } from '@/lib/time'

import {
  checkRedemptionKey,
  createRedemption,
  updateRedemption,
  getRedemption,
} from '../api'
import { REDEMPTION_VALIDATION, SUCCESS_MESSAGES } from '../constants'
import {
  getRedemptionFormSchema,
  CUSTOM_REDEMPTION_KEY,
  type RedemptionFormValues,
  REDEMPTION_FORM_DEFAULT_VALUES,
  transformFormDataToPayload,
  transformRedemptionToFormDefaults,
} from '../lib'
import type { Redemption } from '../types'
import {
  RedemptionAwardFields,
  RedemptionScopeField,
} from './redemption-award-fields'
import { useRedemptions } from './redemptions-provider'

type RedemptionsMutateDrawerProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  currentRow?: Redemption
}

export function RedemptionsMutateDrawer({
  open,
  onOpenChange,
  currentRow,
}: RedemptionsMutateDrawerProps) {
  const { t } = useTranslation()
  const isUpdate = !!currentRow
  const { triggerRefresh } = useRedemptions()
  const [isSubmitting, setIsSubmitting] = useState(false)

  const form = useForm<RedemptionFormValues>({
    resolver: zodResolver(getRedemptionFormSchema(t)),
    defaultValues: REDEMPTION_FORM_DEFAULT_VALUES,
  })

  const shared = useWatch({ control: form.control, name: 'shared' })
  const key = useWatch({ control: form.control, name: 'key' }).trim()
  const debouncedKey = useDebounce(key, 350)
  const checkingKey =
    open && !isUpdate && key === debouncedKey && CUSTOM_REDEMPTION_KEY.test(key)
  const availability = useQuery({
    queryKey: ['redemption-key', debouncedKey],
    queryFn: ({ signal }) => checkRedemptionKey(debouncedKey, signal),
    enabled: checkingKey,
    retry: false,
    gcTime: 0,
  })
  const taken = checkingKey && availability.data === false

  useEffect(() => {
    if (!open) return
    if (!currentRow) {
      form.reset(REDEMPTION_FORM_DEFAULT_VALUES)
      return
    }
    form.reset(transformRedemptionToFormDefaults(currentRow))
    let active = true
    void getRedemption(currentRow.id).then((result) => {
      if (active && result.success && result.data) {
        form.reset(transformRedemptionToFormDefaults(result.data), {
          keepDirtyValues: true,
        })
      }
    })
    return () => {
      active = false
    }
  }, [open, currentRow, form])

  const onSubmit = async (data: RedemptionFormValues) => {
    if (taken || isSubmitting) return
    setIsSubmitting(true)
    try {
      const basePayload = transformFormDataToPayload(data)

      if (isUpdate && currentRow) {
        const result = await updateRedemption({
          ...basePayload,
          id: currentRow.id,
        })
        if (result.success) {
          toast.success(t(SUCCESS_MESSAGES.REDEMPTION_UPDATED))
          onOpenChange(false)
          triggerRefresh()
        }
      } else {
        // Create mode
        const result = await createRedemption(basePayload)
        if (result.success) {
          const count = result.data?.length || 0
          const singleCode = count === 1 && result.data?.[0]
          toast.success(
            count > 1
              ? t('Successfully created {{count}} redemption codes', {
                  count,
                })
              : t(SUCCESS_MESSAGES.REDEMPTION_CREATED),
            singleCode
              ? {
                  duration: 10000,
                  action: (
                    <CopyButton
                      value={singleCode}
                      size='sm'
                      variant='outline'
                      aria-label={t('Copy redemption code')}
                    >
                      {t('Copy code')}
                    </CopyButton>
                  ),
                }
              : undefined
          )
          onOpenChange(false)
          triggerRefresh()
        } else if (checkingKey) {
          // A second administrator may have claimed the name since the check.
          void availability.refetch()
        }
      }
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    if (!isUpdate) {
      const values = form.getValues()
      if (!values.name.trim()) {
        const name =
          values.shared && values.random
            ? t('Random amount')
            : formatQuota(parseQuotaFromDollars(values.quota_dollars))
        form.setValue('name', name, { shouldValidate: true })
      }
    }

    void form.handleSubmit(onSubmit)(event)
  }

  const handleSetExpiry = (months: number, days: number, hours: number) => {
    const newDate = addTimeToDate(months, days, hours)
    form.setValue('expired_time', newDate, {
      shouldValidate: true,
      shouldDirty: true,
    })
  }

  return (
    <Sheet
      open={open}
      onOpenChange={(v) => {
        onOpenChange(v)
        if (!v) {
          form.reset()
        }
      }}
    >
      <SheetContent className={sideDrawerContentClassName('sm:max-w-[600px]')}>
        <SheetHeader className={sideDrawerHeaderClassName()}>
          <SheetTitle>
            {isUpdate
              ? t('Update Redemption Code')
              : t('Create Redemption Code')}
          </SheetTitle>
          <SheetDescription className='sr-only'>
            {isUpdate
              ? t('Update the redemption code by providing necessary info.')
              : t('Add new redemption code(s) by providing necessary info.')}
          </SheetDescription>
        </SheetHeader>
        <Form {...form}>
          <FormDescriptionModeProvider mode='tooltip'>
            <form
              id='redemption-form'
              noValidate
              onSubmit={handleSubmit}
              className={sideDrawerFormClassName()}
            >
              <SideDrawerSection>
                <RedemptionScopeField isUpdate={isUpdate} />
                <div className='grid grid-cols-1 items-start gap-4 sm:grid-cols-[1fr_auto]'>
                  <FormField
                    control={form.control}
                    name='name'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('Name')}</FormLabel>
                        <FormControl>
                          <Input {...field} placeholder={t('Enter a name')} />
                        </FormControl>
                        <FormDescription>
                          {t('Name for this redemption code (1-20 characters)')}
                        </FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  {shared && (
                    <FormField
                      control={form.control}
                      name='claim_limit'
                      render={({ field }) => (
                        <FormItem className='min-w-0 sm:w-48'>
                          <FormLabel>{t('Total claims')}</FormLabel>
                          <FormControl>
                            <Input
                              {...field}
                              type='number'
                              inputMode='numeric'
                              min={1}
                              max={REDEMPTION_VALIDATION.CLAIM_LIMIT_MAX}
                              readOnly={isUpdate}
                              placeholder={t('Number of recipients')}
                              value={field.value || ''}
                              onChange={(e) =>
                                field.onChange(e.target.valueAsNumber || 0)
                              }
                            />
                          </FormControl>
                          <FormDescription>
                            {t(
                              'Use Add claims in the list to increase this limit without changing the code.'
                            )}
                          </FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  )}
                </div>

                {!isUpdate && (
                  <FormField
                    control={form.control}
                    name='key'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>
                          {t('Custom redemption code (optional)')}
                        </FormLabel>
                        <FormControl>
                          <Input
                            {...field}
                            autoComplete='off'
                            autoCapitalize='none'
                            spellCheck={false}
                            placeholder={t(
                              'Leave blank to generate a code automatically'
                            )}
                            aria-invalid={taken || undefined}
                          />
                        </FormControl>
                        <FormDescription>
                          {t(
                            'Use 1–32 letters, numbers, hyphens or underscores.'
                          )}{' '}
                          {t('Codes are case-insensitive.')}
                        </FormDescription>
                        <FormMessage />
                        <div
                          aria-live='polite'
                          className='text-xs empty:hidden'
                        >
                          {taken && (
                            <span className='text-destructive'>
                              {t(
                                'This code already exists. Even deleted codes cannot be reused.'
                              )}
                            </span>
                          )}
                          {checkingKey && availability.data === true && (
                            <span className='text-emerald-700 dark:text-emerald-400'>
                              {t('This code is available.')}
                            </span>
                          )}
                        </div>
                      </FormItem>
                    )}
                  />
                )}

                <RedemptionAwardFields />

                <FormField
                  control={form.control}
                  name='expired_time'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Expiration Time')}</FormLabel>
                      <div className='flex flex-col gap-2'>
                        <FormControl>
                          <DateTimePicker
                            value={field.value}
                            onChange={field.onChange}
                            placeholder={t('Never expires')}
                          />
                        </FormControl>
                        <div className='grid grid-cols-4 gap-1.5 sm:flex sm:gap-2'>
                          <Button
                            type='button'
                            variant='outline'
                            size='sm'
                            onClick={() => handleSetExpiry(0, 0, 0)}
                          >
                            {t('Never')}
                          </Button>
                          <Button
                            type='button'
                            variant='outline'
                            size='sm'
                            onClick={() => handleSetExpiry(1, 0, 0)}
                          >
                            {t('1M')}
                          </Button>
                          <Button
                            type='button'
                            variant='outline'
                            size='sm'
                            onClick={() => handleSetExpiry(0, 7, 0)}
                          >
                            {t('1W')}
                          </Button>
                          <Button
                            type='button'
                            variant='outline'
                            size='sm'
                            onClick={() => handleSetExpiry(0, 1, 0)}
                          >
                            {t('1 Day')}
                          </Button>
                        </div>
                      </div>
                      <FormDescription>
                        {t('Leave empty for never expires')}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                {!isUpdate && !shared && !key && (
                  <FormField
                    control={form.control}
                    name='count'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('Quantity')}</FormLabel>
                        <FormControl>
                          <Input
                            {...field}
                            type='number'
                            min='1'
                            max='100'
                            placeholder={t('Number of codes to create')}
                            value={field.value || ''}
                            onChange={(e) =>
                              field.onChange(e.target.valueAsNumber || 0)
                            }
                          />
                        </FormControl>
                        <FormDescription>
                          {t(
                            'Create multiple redemption codes at once (1-100)'
                          )}
                        </FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                )}
              </SideDrawerSection>
            </form>
          </FormDescriptionModeProvider>
        </Form>
        <SheetFooter className={sideDrawerFooterClassName()}>
          <SheetClose render={<Button variant='outline' />}>
            {t('Close')}
          </SheetClose>
          <Button
            form='redemption-form'
            type='submit'
            disabled={isSubmitting || taken}
          >
            {isSubmitting ? t('Saving...') : t('Save changes')}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
