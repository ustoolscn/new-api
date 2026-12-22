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
import { FileText, Upload, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { IconBadge } from '@/components/ui/icon-badge'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { formatNumber } from '@/lib/format'

import {
  invoiceReviewSchema,
  invoiceURLSchema,
  validInvoicePDF,
  type InvoiceReviewFormValues,
} from '../lib/invoice-schema'
import type { InvoiceDecision, InvoiceRequest } from '../types'

type AdminReviewDialogProps = {
  request: InvoiceRequest
  submitting: boolean
  onOpenChange: (open: boolean) => void
  onSubmit: (input: InvoiceDecision) => void
}

function formatPdfSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
  }
  return `${Math.max(1, Math.ceil(bytes / 1024))} KB`
}

export function AdminReviewDialog({
  request,
  submitting,
  onOpenChange,
  onSubmit,
}: AdminReviewDialogProps) {
  const { t } = useTranslation()
  const pending = request.status === 'pending'
  const [file, setFile] = useState<File | null>(null)
  const [dragging, setDragging] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const form = useForm<InvoiceReviewFormValues>({
    resolver: zodResolver(invoiceReviewSchema),
    defaultValues: {
      remark: request.review_remark ?? '',
      invoiceURL: request.invoice_url ?? '',
    },
  })
  const selectFile = (files: FileList) => {
    if (submitting || !files.length) return
    form.setValue('invoiceURL', '')
    if (files.length !== 1 || !validInvoicePDF(files[0])) {
      setFile(null)
      form.setError('invoiceURL', {
        message: t('Choose one PDF file up to 10 MB'),
      })
      return
    }
    form.clearErrors('invoiceURL')
    setFile(files[0])
  }

  const deliver = form.handleSubmit(({ remark, invoiceURL }) => {
    const action = pending ? 'approve' : 'issue'
    if (file) {
      onSubmit({ action, remark, file })
      return
    }
    const parsed = invoiceURLSchema.safeParse({ invoiceURL })
    if (!parsed.success) {
      form.setError(
        'invoiceURL',
        {
          message: invoiceURL
            ? t(parsed.error.issues[0].message)
            : t('Upload a PDF or enter its download URL'),
        },
        { shouldFocus: true }
      )
      return
    }
    onSubmit({ action, remark, invoice_url: parsed.data.invoiceURL })
  })

  let title = t('Review invoice request')
  if (!pending) {
    title =
      request.status === 'issued' ? t('Replace invoice') : t('Issue invoice')
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className='max-h-[90dvh] overflow-y-auto sm:max-w-lg'>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {t('Upload a PDF or enter its download URL')}
          </DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form className='space-y-4' onSubmit={deliver} noValidate>
            <div className='bg-muted/35 border-border/70 grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4 rounded-xl border p-3.5 text-sm'>
              <div className='min-w-0 space-y-1'>
                <div className='text-muted-foreground flex flex-wrap items-center gap-1.5 text-xs'>
                  <span className='font-mono'>#{request.id}</span>
                  <span>·</span>
                  <span>{t('Invoice title')}</span>
                </div>
                <p className='text-foreground font-medium [overflow-wrap:anywhere]'>
                  {request.invoice_title}
                </p>
                {request.order_count > 0 && (
                  <p className='text-muted-foreground text-xs tabular-nums'>
                    {t('Included orders')}: {request.order_count}
                  </p>
                )}
              </div>
              <div className='text-right'>
                <p className='text-muted-foreground text-xs'>
                  {t('Invoice amount')}
                </p>
                <p className='text-foreground mt-1 font-mono text-lg leading-tight font-semibold tabular-nums'>
                  {formatNumber(request.amount)}
                </p>
              </div>
            </div>

            <input
              ref={picker}
              hidden
              type='file'
              accept='.pdf,application/pdf'
              onChange={(event) => {
                if (event.target.files) selectFile(event.target.files)
                event.target.value = ''
              }}
            />

            {file ? (
              <div className='border-primary/35 bg-primary/5 flex items-center gap-3 rounded-xl border p-3'>
                <IconBadge tone='primary' size='md'>
                  <FileText />
                </IconBadge>
                <div className='min-w-0 flex-1'>
                  <p className='text-foreground truncate text-sm font-medium'>
                    {file.name}
                  </p>
                  <p className='text-muted-foreground font-mono text-xs tabular-nums'>
                    PDF · {formatPdfSize(file.size)}
                  </p>
                </div>
                <div className='flex shrink-0 items-center gap-1'>
                  <Button
                    type='button'
                    variant='outline'
                    size='xs'
                    disabled={submitting}
                    onClick={() => picker.current?.click()}
                  >
                    {t('Replace')}
                  </Button>
                  <Button
                    type='button'
                    variant='ghost'
                    size='icon-sm'
                    aria-label={t('Remove file')}
                    title={t('Remove file')}
                    disabled={submitting}
                    onClick={() => setFile(null)}
                  >
                    <X className='size-4' />
                  </Button>
                </div>
              </div>
            ) : (
              <>
                <div
                  onDragOver={(event) => {
                    event.preventDefault()
                    setDragging(true)
                  }}
                  onDragLeave={(event) => {
                    if (
                      !(event.relatedTarget instanceof Node) ||
                      !event.currentTarget.contains(event.relatedTarget)
                    ) {
                      setDragging(false)
                    }
                  }}
                  onDrop={(event) => {
                    event.preventDefault()
                    setDragging(false)
                    selectFile(event.dataTransfer.files)
                  }}
                  data-dragging={dragging}
                  className='border-border/80 bg-muted/20 hover:border-primary/45 hover:bg-muted/35 data-[dragging=true]:border-primary data-[dragging=true]:bg-primary/5 rounded-xl border border-dashed transition-colors'
                >
                  <button
                    type='button'
                    className='flex w-full flex-col items-center gap-2 px-4 py-5 text-center text-sm'
                    onClick={() => picker.current?.click()}
                    disabled={submitting}
                  >
                    <IconBadge
                      tone={dragging ? 'primary' : 'neutral'}
                      size='md'
                    >
                      <Upload />
                    </IconBadge>
                    <div className='space-y-0.5'>
                      <span className='text-foreground block font-medium [overflow-wrap:anywhere]'>
                        {t('Drop a PDF here or click to select')}
                      </span>
                      <span className='text-muted-foreground block font-mono text-xs'>
                        PDF · ≤ 10 MB
                      </span>
                    </div>
                  </button>
                </div>

                <div className='relative flex items-center py-0.5'>
                  <div className='border-border/70 flex-1 border-t' />
                  <span className='text-muted-foreground px-3 text-xs uppercase'>
                    {t('or')}
                  </span>
                  <div className='border-border/70 flex-1 border-t' />
                </div>

                <FormField
                  control={form.control}
                  name='invoiceURL'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('PDF download URL')}</FormLabel>
                      <FormControl>
                        <Input
                          type='url'
                          inputMode='url'
                          placeholder='https://example.com/invoice.pdf'
                          disabled={submitting}
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </>
            )}

            {pending && (
              <FormField
                control={form.control}
                name='remark'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Review remark')}</FormLabel>
                    <FormControl>
                      <Textarea
                        rows={2}
                        disabled={submitting}
                        placeholder={t(
                          'Optional for approval, recommended when rejecting'
                        )}
                        {...field}
                      />
                    </FormControl>
                    <FormDescription>
                      {t('The user can see this remark in the invoice folder.')}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            )}

            <DialogFooter className='gap-2 sm:gap-2'>
              {pending ? (
                <Button
                  type='button'
                  variant='destructive'
                  className='sm:me-auto'
                  disabled={submitting}
                  onClick={form.handleSubmit(({ remark }) =>
                    onSubmit({ action: 'reject', remark })
                  )}
                >
                  {t('Reject')}
                </Button>
              ) : (
                <Button
                  type='button'
                  variant='outline'
                  disabled={submitting}
                  onClick={() => onOpenChange(false)}
                >
                  {t('Cancel')}
                </Button>
              )}
              <Button type='submit' disabled={submitting}>
                {submitting && <Spinner data-icon='inline-start' />}
                {pending
                  ? t('Approve and issue invoice')
                  : t('Save and issue invoice')}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  )
}
