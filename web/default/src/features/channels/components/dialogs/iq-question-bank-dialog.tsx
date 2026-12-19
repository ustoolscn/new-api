/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.
*/
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { BookOpen, Check, Loader2, Pencil, Plus, Trash2, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { FieldHelpTooltip } from '@/components/ui/field-help-tooltip'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { api } from '@/lib/api'

export type IQQuestionItem = {
  id: string
  title: string
  category: string
  question: string
  keywords: string
}

export const IQ_QUESTION_BANK_QUERY_KEY = ['channel-iq-question-bank'] as const

type IQQuestionBankDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  items: IQQuestionItem[]
  onSelectQuestion?: (item: IQQuestionItem) => void
}

export function IQQuestionBankDialog({
  open,
  onOpenChange,
  items,
  onSelectQuestion,
}: IQQuestionBankDialogProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [draftItems, setDraftItems] = useState<IQQuestionItem[]>(items)
  const [editingIndex, setEditingIndex] = useState<number | null>(null)
  const [formTitle, setFormTitle] = useState('')
  const [formCategory, setFormCategory] = useState('')
  const [formQuestion, setFormQuestion] = useState('')
  const [formKeywords, setFormKeywords] = useState('')
  const [showAddForm, setShowAddForm] = useState(false)

  useEffect(() => {
    if (!open) return
    setDraftItems(items)
    setEditingIndex(null)
    setShowAddForm(false)
  }, [items, open])

  const saveMutation = useMutation({
    mutationFn: async (nextItems: IQQuestionItem[]) => {
      const { data } = await api.put<{
        success: boolean
        message?: string
        data?: { items: IQQuestionItem[] }
      }>('/api/channel/iq-questions', { items: nextItems })
      if (!data.success) {
        throw new Error(data.message || t('Operation failed'))
      }
      return data.data?.items ?? nextItems
    },
    onSuccess: (saved) => {
      setDraftItems(saved)
      queryClient.setQueryData(IQ_QUESTION_BANK_QUERY_KEY, saved)
      toast.success(t('Question bank saved'))
    },
    onError: (err: Error) => {
      toast.error(err.message || t('Operation failed'))
    },
  })

  const openNewForm = () => {
    setEditingIndex(null)
    setFormTitle('')
    setFormCategory('')
    setFormQuestion('')
    setFormKeywords('')
    setShowAddForm(true)
  }

  const openEditForm = (index: number) => {
    const target = draftItems[index]
    if (!target) return
    setEditingIndex(index)
    setFormTitle(target.title)
    setFormCategory(target.category)
    setFormQuestion(target.question)
    setFormKeywords(target.keywords)
    setShowAddForm(true)
  }

  const handleApplyForm = () => {
    const q = formQuestion.trim()
    const kw = formKeywords.trim()
    if (!q) {
      toast.error(t('Question prompt is required'))
      return
    }
    if (!kw) {
      toast.error(t('Expected keywords are required'))
      return
    }
    const nextItem: IQQuestionItem = {
      id:
        editingIndex !== null && draftItems[editingIndex]
          ? draftItems[editingIndex].id
          : `custom_${Date.now()}`,
      title: formTitle.trim() || q.slice(0, 18),
      category: formCategory.trim() || t('Custom'),
      question: q,
      keywords: kw,
    }
    const nextList =
      editingIndex !== null
        ? draftItems.map((it, idx) => (idx === editingIndex ? nextItem : it))
        : [...draftItems, nextItem]
    setShowAddForm(false)
    setEditingIndex(null)
    saveMutation.mutate(nextList)
  }

  const handleDelete = (index: number) => {
    const nextList = draftItems.filter((_, idx) => idx !== index)
    saveMutation.mutate(nextList)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='sm:max-w-[660px]'>
        <DialogHeader>
          <DialogTitle className='flex items-center gap-2'>
            <BookOpen className='text-primary size-4' />
            <span>{t('IQ Question Bank')}</span>
            <FieldHelpTooltip>
              {t(
                'Maintain reusable IQ verification questions and expected answer keywords across all channels.'
              )}
            </FieldHelpTooltip>
          </DialogTitle>
        </DialogHeader>

        <div className='max-h-[65vh] space-y-3 overflow-y-auto pr-1'>
          <div className='flex items-center justify-between gap-2'>
            <span className='text-muted-foreground text-xs'>
              {t('{{count}} questions', { count: draftItems.length })}
            </span>
            {!showAddForm && (
              <Button
                type='button'
                size='sm'
                variant='outline'
                className='h-7 gap-1 text-xs'
                onClick={openNewForm}
              >
                <Plus className='size-3.5' />
                {t('Add question')}
              </Button>
            )}
          </div>

          {showAddForm && (
            <div className='border-primary/30 bg-muted/20 space-y-2.5 rounded-lg border p-3'>
              <div className='grid grid-cols-1 gap-2 sm:grid-cols-[1fr_140px]'>
                <div className='space-y-1'>
                  <Label className='text-xs'>{t('Question title')}</Label>
                  <Input
                    value={formTitle}
                    onChange={(e) => setFormTitle(e.target.value)}
                    placeholder={t('e.g., Arithmetic check')}
                    className='h-8 text-xs'
                  />
                </div>
                <div className='space-y-1'>
                  <Label className='text-xs'>{t('Category')}</Label>
                  <Input
                    value={formCategory}
                    onChange={(e) => setFormCategory(e.target.value)}
                    placeholder={t('e.g., Logic, Code')}
                    className='h-8 text-xs'
                  />
                </div>
              </div>
              <div className='space-y-1'>
                <Label className='text-xs'>{t('Verification prompt')}</Label>
                <Textarea
                  rows={3}
                  value={formQuestion}
                  onChange={(e) => setFormQuestion(e.target.value)}
                  placeholder={t('Enter the question sent to the model...')}
                  className='text-xs'
                />
              </div>
              <div className='space-y-1'>
                <Label className='text-xs'>
                  {t('Expected keywords (comma-separated)')}
                </Label>
                <Input
                  value={formKeywords}
                  onChange={(e) => setFormKeywords(e.target.value)}
                  placeholder='408, ANSWER:408'
                  className='h-8 font-mono text-xs'
                />
              </div>
              <div className='flex items-center justify-end gap-1.5'>
                <Button
                  type='button'
                  size='sm'
                  variant='ghost'
                  className='h-7 text-xs'
                  onClick={() => {
                    setShowAddForm(false)
                    setEditingIndex(null)
                  }}
                >
                  <X className='mr-1 size-3' />
                  {t('Cancel')}
                </Button>
                <Button
                  type='button'
                  size='sm'
                  className='h-7 text-xs'
                  disabled={saveMutation.isPending}
                  onClick={handleApplyForm}
                >
                  {saveMutation.isPending ? (
                    <Loader2 className='mr-1 size-3 animate-spin' />
                  ) : (
                    <Check className='mr-1 size-3' />
                  )}
                  {editingIndex !== null ? t('Update') : t('Save to bank')}
                </Button>
              </div>
            </div>
          )}

          <div className='space-y-2'>
            {draftItems.map((item, idx) => (
              <div
                key={item.id}
                className='border-border/70 bg-card/60 flex flex-col gap-1.5 rounded-lg border p-3'
              >
                <div className='flex flex-wrap items-center justify-between gap-2'>
                  <div className='flex items-center gap-1.5'>
                    <Badge
                      variant='secondary'
                      className='h-5 px-1.5 text-[10px] font-normal'
                    >
                      {item.category}
                    </Badge>
                    <span className='text-xs font-semibold'>{item.title}</span>
                  </div>
                  <div className='flex items-center gap-1'>
                    {onSelectQuestion && (
                      <Button
                        type='button'
                        size='sm'
                        variant='outline'
                        className='h-6 px-2 text-[11px]'
                        onClick={() => {
                          onSelectQuestion(item)
                          onOpenChange(false)
                        }}
                      >
                        {t('Use')}
                      </Button>
                    )}
                    <Button
                      type='button'
                      size='icon'
                      variant='ghost'
                      className='size-6'
                      aria-label={t('Edit')}
                      onClick={() => openEditForm(idx)}
                    >
                      <Pencil className='size-3' />
                    </Button>
                    <Button
                      type='button'
                      size='icon'
                      variant='ghost'
                      className='text-muted-foreground hover:text-destructive size-6'
                      aria-label={t('Delete')}
                      disabled={saveMutation.isPending}
                      onClick={() => handleDelete(idx)}
                    >
                      <Trash2 className='size-3' />
                    </Button>
                  </div>
                </div>
                <p className='text-muted-foreground line-clamp-2 whitespace-pre-wrap text-xs'>
                  {item.question}
                </p>
                <div className='flex flex-wrap items-center gap-1 text-[11px]'>
                  <span className='text-muted-foreground'>
                    {t('Expected keywords')}:
                  </span>
                  <code className='bg-muted rounded px-1.5 py-0.5 font-mono text-[11px]'>
                    {item.keywords}
                  </code>
                </div>
              </div>
            ))}
          </div>
        </div>

        <DialogFooter>
          <Button
            type='button'
            variant='outline'
            onClick={() => onOpenChange(false)}
          >
            {t('Close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
