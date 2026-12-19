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
import { useEffect, useMemo } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import * as z from 'zod'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { getGroups, getUserRoleGroups } from '@/features/users/api'

const parseOptionalInt = (value: string, fallback: number) =>
  value === '' ? undefined : parseInt(value) || fallback

const rateLimitDialogSchema = z
  .object({
    groupName: z.string().min(1, 'Group name is required'),
    maxRequests: z
      .number()
      .min(0, 'Must be >= 0')
      .max(2147483647, 'Must be <= 2,147,483,647')
      .optional(),
    maxSuccess: z
      .number()
      .min(1, 'Must be >= 1')
      .max(2147483647, 'Must be <= 2,147,483,647')
      .optional(),
    maxConcurrent: z
      .number()
      .min(0, 'Must be >= 0')
      .max(2147483647, 'Must be <= 2,147,483,647')
      .optional(),
  })
  .superRefine((data, ctx) => {
    const hasRateLimit =
      data.maxRequests !== undefined || data.maxSuccess !== undefined

    if (hasRateLimit) {
      if (data.maxRequests === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['maxRequests'],
          message: 'Required when successful request limit is set',
        })
      }
      if (data.maxSuccess === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['maxSuccess'],
          message: 'Required when total request limit is set',
        })
      }
    }

    if (!hasRateLimit && data.maxConcurrent === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['maxConcurrent'],
        message: 'Set at least one group limit',
      })
    }
  })

type RateLimitDialogFormValues = z.infer<typeof rateLimitDialogSchema>

const RATE_LIMIT_FORM_ID = 'rate-limit-form'

export type RateLimitEntryData = {
  groupName: string
  maxRequests?: number
  maxSuccess?: number
  maxConcurrent?: number
}

type RateLimitDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSave: (data: RateLimitEntryData) => void
  editData?: RateLimitEntryData | null
  existingGroupNames?: string[]
}

export function RateLimitDialog({
  open,
  onOpenChange,
  onSave,
  editData,
  existingGroupNames = [],
}: RateLimitDialogProps) {
  const { t } = useTranslation()
  const isEditMode = !!editData

  const { data: groupBuckets, isLoading: isLoadingGroups } = useQuery({
    queryKey: ['rate-limit-selectable-groups'],
    enabled: open,
    staleTime: 30_000,
    queryFn: async () => {
      const [userRes, modelRes] = await Promise.all([
        getUserRoleGroups().catch(() => ({ success: false, data: [] as string[] })),
        getGroups().catch(() => ({ success: false, data: [] as string[] })),
      ])
      const userGroups = Array.isArray(userRes.data)
        ? userRes.data.filter(Boolean)
        : []
      const modelGroups = Array.isArray(modelRes.data)
        ? modelRes.data.filter(Boolean)
        : []
      return { userGroups, modelGroups }
    },
  })

  const { membershipOptions, modelOnlyOptions, allSelectItems } = useMemo(() => {
    const taken = new Set(isEditMode ? [] : existingGroupNames)
    const userSet = new Set(groupBuckets?.userGroups ?? [])
    if (editData?.groupName && !userSet.has(editData.groupName)) {
      userSet.add(editData.groupName)
    }
    const membership = [...userSet]
      .filter((name) => !taken.has(name))
      .sort((a, b) => a.localeCompare(b))
    const modelOnly = (groupBuckets?.modelGroups ?? [])
      .filter((name) => !userSet.has(name) && !taken.has(name))
      .sort((a, b) => a.localeCompare(b))
    const items = [...membership, ...modelOnly].map((name) => ({
      value: name,
      label: name,
    }))
    return {
      membershipOptions: membership,
      modelOnlyOptions: modelOnly,
      allSelectItems: items,
    }
  }, [editData?.groupName, existingGroupNames, groupBuckets, isEditMode])

  const noAvailableGroups =
    !isEditMode && !isLoadingGroups && allSelectItems.length === 0

  const form = useForm<RateLimitDialogFormValues>({
    resolver: zodResolver(rateLimitDialogSchema),
    defaultValues: {
      groupName: '',
      maxRequests: undefined,
      maxSuccess: undefined,
      maxConcurrent: undefined,
    },
  })

  useEffect(() => {
    if (editData) {
      form.reset(editData)
    } else {
      form.reset({
        groupName: '',
        maxRequests: undefined,
        maxSuccess: undefined,
        maxConcurrent: undefined,
      })
    }
  }, [editData, form, open])

  const handleSubmit = (values: RateLimitDialogFormValues) => {
    onSave(values)
    form.reset()
    onOpenChange(false)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        isEditMode
          ? t('Edit group request limits')
          : t('Add group request limits')
      }
      description={t(
        'Configure rate and concurrency limits for a specific user group.'
      )}
      contentClassName='sm:max-w-[500px]'
      contentHeight='auto'
      bodyClassName='space-y-4'
      footer={
        <>
          <Button
            type='button'
            variant='outline'
            onClick={() => onOpenChange(false)}
          >
            {t('Cancel')}
          </Button>
          <Button
            type='submit'
            form={RATE_LIMIT_FORM_ID}
            disabled={noAvailableGroups}
          >
            {isEditMode ? t('Update') : t('Add')}
          </Button>
        </>
      }
    >
      <Form {...form}>
        <form
          id={RATE_LIMIT_FORM_ID}
          onSubmit={form.handleSubmit(handleSubmit)}
          className='space-y-4'
        >
          <FormField
            control={form.control}
            name='groupName'
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('Group Name')}</FormLabel>
                <Select
                  items={allSelectItems}
                  value={field.value || null}
                  onValueChange={(next) => field.onChange(next ?? '')}
                  disabled={isEditMode || noAvailableGroups}
                >
                  <FormControl>
                    <SelectTrigger className='w-full'>
                      <SelectValue
                        placeholder={
                          isLoadingGroups
                            ? t('Loading')
                            : noAvailableGroups
                              ? t('All existing groups already have custom limits.')
                              : t('Select a group')
                        }
                      />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent alignItemWithTrigger={false}>
                    {membershipOptions.length > 0 && (
                      <SelectGroup>
                        <SelectLabel>{t('Membership Groups')}</SelectLabel>
                        {membershipOptions.map((name) => (
                          <SelectItem key={name} value={name}>
                            {name}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    )}
                    {modelOnlyOptions.length > 0 && (
                      <SelectGroup>
                        <SelectLabel>{t('Model Groups')}</SelectLabel>
                        {modelOnlyOptions.map((name) => (
                          <SelectItem key={name} value={name}>
                            {name}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    )}
                  </SelectContent>
                </Select>
                <FormDescription>
                  {isEditMode
                    ? t('Group name cannot be changed when editing.')
                    : t('Select an existing group to apply custom rate and concurrency limits.')}
                </FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name='maxRequests'
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('Max Requests (including failures)')}</FormLabel>
                <FormControl>
                  <div className='flex items-center gap-2'>
                    <Input
                      type='number'
                      min={0}
                      max={2147483647}
                      step={1}
                      value={field.value ?? ''}
                      onChange={(e) =>
                        field.onChange(parseOptionalInt(e.target.value, 0))
                      }
                    />
                    <span className='text-muted-foreground shrink-0 whitespace-nowrap text-sm'>
                      {t('times')}
                    </span>
                  </div>
                </FormControl>
                <FormDescription>
                  {t(
                    'Leave blank to use the global rate limit for this group. 0 = unlimited.'
                  )}
                </FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name='maxSuccess'
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('Max Successful Requests')}</FormLabel>
                <FormControl>
                  <div className='flex items-center gap-2'>
                    <Input
                      type='number'
                      min={1}
                      max={2147483647}
                      step={1}
                      value={field.value ?? ''}
                      onChange={(e) =>
                        field.onChange(parseOptionalInt(e.target.value, 1))
                      }
                    />
                    <span className='text-muted-foreground shrink-0 whitespace-nowrap text-sm'>
                      {t('times')}
                    </span>
                  </div>
                </FormControl>
                <FormDescription>
                  {t('Required when total request limit is set.')}
                </FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name='maxConcurrent'
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('Max concurrent requests')}</FormLabel>
                <FormControl>
                  <div className='flex items-center gap-2'>
                    <Input
                      type='number'
                      min={0}
                      max={2147483647}
                      step={1}
                      value={field.value ?? ''}
                      onChange={(e) =>
                        field.onChange(parseOptionalInt(e.target.value, 0))
                      }
                    />
                    <span className='text-muted-foreground shrink-0 whitespace-nowrap text-sm'>
                      {t('requests')}
                    </span>
                  </div>
                </FormControl>
                <FormDescription>
                  {t(
                    'Concurrent in-flight model requests per user, 0 = unlimited'
                  )}
                </FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
        </form>
      </Form>
    </Dialog>
  )
}
