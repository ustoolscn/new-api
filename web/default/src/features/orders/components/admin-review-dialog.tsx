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
            <div className='bg-muted/40 grid grid-cols-[minmax(0,1fr)_auto] gap-3 rounded-lg border p-3 text-sm'>
              <div>
                <p className='text-muted-foreground'>{t('Invoice title')}</p>
                <p className='mt-1 font-medium [overflow-wrap:anywhere]'>
                  {request.invoice_title}
                </p>
              </div>
              <div>
                <p className='text-muted-foreground'>{t('Invoice amount')}</p>
                <p className='mt-1 font-semibold tabular-nums'>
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
              className='data-[dragging=true]:border-primary data-[dragging=true]:bg-primary/5 hover:bg-muted/30 flex min-w-0 items-center gap-2 rounded-lg border border-dashed px-3 py-2 transition-colors'
            >
              <button
                type='button'
                className='flex min-w-0 flex-1 flex-col items-center gap-1.5 rounded-md py-3 text-sm'
                onClick={() => picker.current?.click()}
                disabled={submitting}
              >
                {file ? (
                  <FileText className='text-primary size-5' />
                ) : (
                  <Upload className='text-muted-foreground size-5' />
                )}
                <span className='font-medium [overflow-wrap:anywhere]'>
                  {file?.name ?? t('Drop a PDF here or click to select')}
                </span>
                <span className='text-muted-foreground text-xs'>
                  {file ? `${Math.ceil(file.size / 1024)} KB` : 'PDF · ≤ 10 MB'}
                </span>
              </button>
              {file && (
                <Button
                  type='button'
                  variant='ghost'
                  size='icon-sm'
                  aria-label={t('Remove file')}
                  disabled={submitting}
                  onClick={() => setFile(null)}
                >
                  <X />
                </Button>
              )}
            </div>
            {!file && (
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
            <DialogFooter>
              {pending ? (
                <Button
                  type='button'
                  variant='destructive'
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
