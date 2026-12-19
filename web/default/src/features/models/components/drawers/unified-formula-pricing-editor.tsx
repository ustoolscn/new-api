/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.
*/
import { Calculator, Code2, Plus, Trash2, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'

import {
  buildFlatFormula,
  buildResolutionPerCallFormula,
  buildTieredTokenFormula,
  buildTokenFormula,
  buildVideoSecondsFormula,
  formatUsdPriceCompact,
  parseResolutionPerCallFormula,
} from '../../lib/use-model-pricing-map'

type FormulaBuilderMode = 'token' | 'tiered' | 'per_call' | 'per_second' | 'raw'
type PerCallSubMode = 'fixed' | 'by_resolution'

type PerCallResolutionRow = {
  resolution: string
  priceUsd: string
}

type VideoRateRow = {
  resolution: string
  pricePerSecond: string
}

const FORMULA_TOKENS = [
  { token: 'p', hint: 'Input tokens ($/1M)' },
  { token: 'c', hint: 'Output tokens ($/1M)' },
  { token: 'len', hint: 'Total context tokens' },
  { token: 'cr', hint: 'Cache read ($/1M)' },
  { token: 'cc', hint: 'Cache write ($/1M)' },
  { token: 'flat(0.05)', hint: 'Fixed USD per call' },
  { token: 'usd(sec * 0.1)', hint: 'Per-second USD' },
  { token: 'sec', hint: 'Output seconds' },
  { token: 'in_sec', hint: 'Input video seconds' },
  { token: 'fps', hint: 'Frame rate' },
  { token: 'res', hint: 'Resolution (720p/1080p)' },
] as const

function detectInitialMode(expr: string): FormulaBuilderMode {
  const clean = expr.trim()
  if (!clean) return 'token'
  if (
    /^tier\(\s*"[^"]*"\s*,\s*flat\(\s*[0-9.]+\s*\)\s*\)$/.test(clean) ||
    parseResolutionPerCallFormula(clean) !== null
  ) {
    return 'per_call'
  }
  if (/\bsec\b/.test(clean)) {
    return 'per_second'
  }
  if (clean.includes('?') || (clean.match(/tier\(/g)?.length ?? 0) > 1) {
    return 'tiered'
  }
  if (/\bp\s*\*/.test(clean)) {
    return 'token'
  }
  return 'raw'
}

/**
 * Lightweight client-side preview evaluator for unified billing formulas.
 * Supports tier(), flat(), usd(), arithmetic, ternary conditions, and standard variables.
 */
function simulateBillingFormula(
  expr: string,
  sample: {
    p: number
    c: number
    cr: number
    sec: number
    in_sec: number
    fps: number
    res: string
  }
): { usd: number | null; matchedTier: string; error?: string } {
  const clean = expr.split('|||')[0]?.trim()
  if (!clean) return { usd: null, matchedTier: '' }
  try {
    let matchedTier = ''
    const tier = (name: string, val: number) => {
      matchedTier = String(name)
      return Number(val)
    }
    const flat = (amount: number) => Number(amount) * 1_000_000
    const usd = (amount: number) => Number(amount) * 1_000_000
    const max = Math.max
    const min = Math.min
    const abs = Math.abs
    const ceil = Math.ceil
    const floor = Math.floor
    const has = (src: unknown, sub: string) =>
      src != null && String(src).includes(sub)
    const param = () => null
    const header = () => ''
    const hour = () => new Date().getHours()

    const fn = new Function(
      'p',
      'c',
      'len',
      'cr',
      'cc',
      'cc1h',
      'img',
      'img_o',
      'ai',
      'ao',
      'sec',
      'in_sec',
      'fps',
      'res',
      'has_input_video',
      'has_input_content',
      'tier',
      'flat',
      'usd',
      'max',
      'min',
      'abs',
      'ceil',
      'floor',
      'has',
      'param',
      'header',
      'hour',
      `"use strict"; return (${clean});`
    )
    const raw = Number(
      fn(
        sample.p,
        sample.c,
        sample.p + sample.cr,
        sample.cr,
        0,
        0,
        0,
        0,
        0,
        0,
        sample.sec,
        sample.in_sec,
        sample.fps,
        sample.res,
        sample.in_sec > 0,
        false,
        tier,
        flat,
        usd,
        max,
        min,
        abs,
        ceil,
        floor,
        has,
        param,
        header,
        hour
      )
    )
    if (!Number.isFinite(raw) || raw < 0) {
      return { usd: null, matchedTier: '', error: 'Invalid or negative result' }
    }
    return { usd: raw / 1_000_000, matchedTier }
  } catch (err) {
    return {
      usd: null,
      matchedTier: '',
      error: err instanceof Error ? err.message : 'Syntax error',
    }
  }
}

export function UnifiedFormulaPricingEditor({
  value,
  onChange,
}: {
  value: string
  onChange: (nextExpr: string) => void
}) {
  const { t } = useTranslation()
  const [mode, setMode] = useState<FormulaBuilderMode>(() =>
    detectInitialMode(value)
  )

  // Token mode quick fields
  const [inputUsd, setInputUsd] = useState(() => {
    const m = value.match(/\bp\s*\*\s*([0-9.]+)/)
    return m ? m[1] : ''
  })
  const [outputUsd, setOutputUsd] = useState(() => {
    const m = value.match(/\bc\s*\*\s*([0-9.]+)/)
    return m ? m[1] : ''
  })
  const [cacheReadUsd, setCacheReadUsd] = useState(() => {
    const m = value.match(/\bcr\s*\*\s*([0-9.]+)/)
    return m ? m[1] : ''
  })
  const [cacheWriteUsd, setCacheWriteUsd] = useState(() => {
    const m = value.match(/\bcc\s*\*\s*([0-9.]+)/)
    return m ? m[1] : ''
  })

  // Tiered mode quick fields
  const [tierThreshold, setTierThreshold] = useState('200000')
  const [tier1In, setTier1In] = useState('3')
  const [tier1Out, setTier1Out] = useState('15')
  const [tier2In, setTier2In] = useState('6')
  const [tier2Out, setTier2Out] = useState('22.5')

  // Per-call mode: fixed flat price OR tiered per-call by resolution (480p/720p/1080p/2k/4k)
  const initialResPerCall = useMemo(
    () => parseResolutionPerCallFormula(value),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  )
  const [perCallSubMode, setPerCallSubMode] = useState<PerCallSubMode>(() =>
    initialResPerCall ? 'by_resolution' : 'fixed'
  )
  const [flatUsd, setFlatUsd] = useState(() => {
    const m = value.match(/flat\(\s*([0-9.]+)\s*\)/)
    return m ? m[1] : '0.05'
  })
  const [perCallResRows, setPerCallResRows] = useState<PerCallResolutionRow[]>(
    () =>
      initialResPerCall?.rows ?? [
        { resolution: '480p', priceUsd: '0.02' },
        { resolution: '720p', priceUsd: '0.04' },
        { resolution: '1080p', priceUsd: '0.08' },
      ]
  )
  const [perCallDefaultUsd, setPerCallDefaultUsd] = useState(
    () => initialResPerCall?.defaultPriceUsd ?? '0.04'
  )

  // Per-second video/audio mode
  const [videoRows, setVideoRows] = useState<VideoRateRow[]>([
    { resolution: '720p', pricePerSecond: '0.08' },
    { resolution: '1080p', pricePerSecond: '0.15' },
  ])
  const [inputVideoSecUsd, setInputVideoSecUsd] = useState('')
  const [baseFps, setBaseFps] = useState('24')

  // Live simulator inputs
  const [simPromptK, setSimPromptK] = useState('10')
  const [simCompletionK, setSimCompletionK] = useState('2')
  const [simSec, setSimSec] = useState('5')
  const [simRes, setSimRes] = useState('1080p')

  const syncToken = (
    nextIn: string,
    nextOut: string,
    nextCr: string,
    nextCc: string
  ) => {
    const pNum = Number(nextIn)
    if (nextIn.trim() === '' || !Number.isFinite(pNum)) return
    onChange(
      buildTokenFormula({
        inputUsd: pNum,
        outputUsd: nextOut.trim() !== '' ? Number(nextOut) : pNum,
        cacheReadUsd: nextCr.trim() !== '' ? Number(nextCr) : undefined,
        cacheWriteUsd: nextCc.trim() !== '' ? Number(nextCc) : undefined,
      })
    )
  }

  const syncTiered = (
    th: string,
    bIn: string,
    bOut: string,
    lIn: string,
    lOut: string
  ) => {
    onChange(
      buildTieredTokenFormula({
        threshold: Number(th) || 200000,
        baseInputUsd: Number(bIn) || 0,
        baseOutputUsd: Number(bOut) || 0,
        longInputUsd: Number(lIn) || 0,
        longOutputUsd: Number(lOut) || 0,
      })
    )
  }

  const syncVideo = (
    nextRows: VideoRateRow[],
    nextInSec: string,
    nextFps: string
  ) => {
    onChange(
      buildVideoSecondsFormula({
        rows: nextRows.map((r) => ({
          resolution: r.resolution,
          pricePerSecond: Number(r.pricePerSecond) || 0,
        })),
        inputVideoPerSecond:
          nextInSec.trim() !== '' ? Number(nextInSec) : undefined,
        baseFps: Number(nextFps) || 24,
      })
    )
  }

  const syncPerCallByRes = (
    nextRows: PerCallResolutionRow[],
    nextDefault: string
  ) => {
    onChange(
      buildResolutionPerCallFormula({
        rows: nextRows.map((r) => ({
          resolution: r.resolution,
          priceUsd: Number(r.priceUsd) || 0,
        })),
        defaultPriceUsd:
          nextDefault.trim() !== '' ? Number(nextDefault) : undefined,
      })
    )
  }

  const switchMode = (next: FormulaBuilderMode) => {
    setMode(next)
    if (next === 'token') {
      const pVal = inputUsd.trim() ? inputUsd : '3'
      const cVal = outputUsd.trim() ? outputUsd : '15'
      setInputUsd(pVal)
      setOutputUsd(cVal)
      syncToken(pVal, cVal, cacheReadUsd, cacheWriteUsd)
    } else if (next === 'tiered') {
      syncTiered(tierThreshold, tier1In, tier1Out, tier2In, tier2Out)
    } else if (next === 'per_call') {
      if (perCallSubMode === 'by_resolution') {
        syncPerCallByRes(perCallResRows, perCallDefaultUsd)
      } else {
        const fVal = flatUsd.trim() ? flatUsd : '0.05'
        setFlatUsd(fVal)
        onChange(buildFlatFormula(Number(fVal) || 0))
      }
    } else if (next === 'per_second') {
      syncVideo(videoRows, inputVideoSecUsd, baseFps)
    }
  }

  const usesSeconds = /\b(sec|in_sec|fps)\b/.test(value)
  const usesResolutionOnly = !usesSeconds && /\bres\b/.test(value)

  const simulation = useMemo(
    () =>
      simulateBillingFormula(value, {
        p: (Number(simPromptK) || 0) * 1000,
        c: (Number(simCompletionK) || 0) * 1000,
        cr: 0,
        sec: Number(simSec) || 0,
        in_sec: 0,
        fps: Number(baseFps) || 24,
        res: simRes,
      }),
    [value, simPromptK, simCompletionK, simSec, baseFps, simRes]
  )

  const modes: Array<{ id: FormulaBuilderMode; labelKey: string }> = [
    { id: 'token', labelKey: 'Per-token' },
    { id: 'tiered', labelKey: 'Tiered' },
    { id: 'per_call', labelKey: 'Per-call' },
    { id: 'per_second', labelKey: 'Per-second' },
    { id: 'raw', labelKey: 'Custom Formula' },
  ]

  return (
    <div className='space-y-3'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <div className='bg-muted/55 border-border/70 inline-flex flex-wrap items-center rounded-lg border p-0.5'>
          {modes.map((m) => (
            <button
              key={m.id}
              type='button'
              onClick={() => switchMode(m.id)}
              className={cn(
                'cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                mode === m.id
                  ? 'bg-background text-foreground shadow-2xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {t(m.labelKey)}
            </button>
          ))}
        </div>

        {value.trim() ? (
          <Button
            type='button'
            variant='ghost'
            size='sm'
            className='text-muted-foreground hover:text-destructive h-7 gap-1 px-2 text-xs'
            onClick={() => onChange('')}
          >
            <X className='size-3.5' />
            {t('Clear price')}
          </Button>
        ) : null}
      </div>

      {/* Mode-specific quick visual builders */}
      {mode === 'token' ? (
        <div className='grid grid-cols-2 gap-2.5'>
          <div className='space-y-1'>
            <Label className='text-xs'>{t('Input ($ / 1M tokens)')}</Label>
            <Input
              type='number'
              step='any'
              min='0'
              value={inputUsd}
              onChange={(e) => {
                setInputUsd(e.target.value)
                syncToken(e.target.value, outputUsd, cacheReadUsd, cacheWriteUsd)
              }}
              placeholder='3'
              className='h-8 font-mono text-xs tabular-nums'
            />
          </div>
          <div className='space-y-1'>
            <Label className='text-xs'>{t('Output ($ / 1M tokens)')}</Label>
            <Input
              type='number'
              step='any'
              min='0'
              value={outputUsd}
              onChange={(e) => {
                setOutputUsd(e.target.value)
                syncToken(inputUsd, e.target.value, cacheReadUsd, cacheWriteUsd)
              }}
              placeholder='15'
              className='h-8 font-mono text-xs tabular-nums'
            />
          </div>
          <div className='space-y-1'>
            <Label className='text-xs'>{t('Cache Read ($ / 1M)')}</Label>
            <Input
              type='number'
              step='any'
              min='0'
              value={cacheReadUsd}
              onChange={(e) => {
                setCacheReadUsd(e.target.value)
                syncToken(inputUsd, outputUsd, e.target.value, cacheWriteUsd)
              }}
              placeholder={t('Optional')}
              className='h-8 font-mono text-xs tabular-nums'
            />
          </div>
          <div className='space-y-1'>
            <Label className='text-xs'>{t('Cache Write ($ / 1M)')}</Label>
            <Input
              type='number'
              step='any'
              min='0'
              value={cacheWriteUsd}
              onChange={(e) => {
                setCacheWriteUsd(e.target.value)
                syncToken(inputUsd, outputUsd, cacheReadUsd, e.target.value)
              }}
              placeholder={t('Optional')}
              className='h-8 font-mono text-xs tabular-nums'
            />
          </div>
        </div>
      ) : null}

      {mode === 'tiered' ? (
        <div className='space-y-2.5'>
          <div className='grid grid-cols-3 gap-2'>
            <div className='space-y-1'>
              <Label className='text-xs'>{t('Context threshold')}</Label>
              <Input
                type='number'
                min='1000'
                value={tierThreshold}
                onChange={(e) => {
                  setTierThreshold(e.target.value)
                  syncTiered(e.target.value, tier1In, tier1Out, tier2In, tier2Out)
                }}
                className='h-8 font-mono text-xs tabular-nums'
              />
            </div>
            <div className='space-y-1'>
              <Label className='text-xs'>{t('Standard In ($/1M)')}</Label>
              <Input
                type='number'
                step='any'
                value={tier1In}
                onChange={(e) => {
                  setTier1In(e.target.value)
                  syncTiered(tierThreshold, e.target.value, tier1Out, tier2In, tier2Out)
                }}
                className='h-8 font-mono text-xs tabular-nums'
              />
            </div>
            <div className='space-y-1'>
              <Label className='text-xs'>{t('Standard Out ($/1M)')}</Label>
              <Input
                type='number'
                step='any'
                value={tier1Out}
                onChange={(e) => {
                  setTier1Out(e.target.value)
                  syncTiered(tierThreshold, tier1In, e.target.value, tier2In, tier2Out)
                }}
                className='h-8 font-mono text-xs tabular-nums'
              />
            </div>
          </div>
          <div className='grid grid-cols-2 gap-2'>
            <div className='space-y-1'>
              <Label className='text-xs'>{t('Long-Context In ($/1M)')}</Label>
              <Input
                type='number'
                step='any'
                value={tier2In}
                onChange={(e) => {
                  setTier2In(e.target.value)
                  syncTiered(tierThreshold, tier1In, tier1Out, e.target.value, tier2Out)
                }}
                className='h-8 font-mono text-xs tabular-nums'
              />
            </div>
            <div className='space-y-1'>
              <Label className='text-xs'>{t('Long-Context Out ($/1M)')}</Label>
              <Input
                type='number'
                step='any'
                value={tier2Out}
                onChange={(e) => {
                  setTier2Out(e.target.value)
                  syncTiered(tierThreshold, tier1In, tier1Out, tier2In, e.target.value)
                }}
                className='h-8 font-mono text-xs tabular-nums'
              />
            </div>
          </div>
        </div>
      ) : null}

      {mode === 'per_call' ? (
        <div className='space-y-2.5'>
          <div className='inline-flex items-center gap-1 rounded-md border bg-muted/40 p-0.5'>
            <button
              type='button'
              onClick={() => {
                setPerCallSubMode('fixed')
                const n = Number(flatUsd) || 0.05
                onChange(buildFlatFormula(n))
              }}
              className={cn(
                'cursor-pointer rounded px-2.5 py-1 text-[11px] font-medium transition-colors',
                perCallSubMode === 'fixed'
                  ? 'bg-background text-foreground shadow-2xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {t('Fixed per call')}
            </button>
            <button
              type='button'
              onClick={() => {
                setPerCallSubMode('by_resolution')
                syncPerCallByRes(perCallResRows, perCallDefaultUsd)
              }}
              className={cn(
                'cursor-pointer rounded px-2.5 py-1 text-[11px] font-medium transition-colors',
                perCallSubMode === 'by_resolution'
                  ? 'bg-background text-foreground shadow-2xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {t('By resolution')}
            </button>
          </div>

          {perCallSubMode === 'fixed' ? (
            <div className='space-y-1'>
              <Label className='text-xs'>{t('Fixed Price ($ / call)')}</Label>
              <Input
                type='number'
                step='any'
                min='0'
                value={flatUsd}
                onChange={(e) => {
                  setFlatUsd(e.target.value)
                  const n = Number(e.target.value)
                  if (e.target.value.trim() !== '' && Number.isFinite(n)) {
                    onChange(buildFlatFormula(n))
                  }
                }}
                placeholder='0.05'
                className='h-8 max-w-xs font-mono text-xs tabular-nums'
              />
            </div>
          ) : (
            <div className='space-y-2'>
              <div className='flex items-center justify-between'>
                <Label className='text-xs'>
                  {t('Per-call price by resolution ($ / call)')}
                </Label>
                <Button
                  type='button'
                  variant='ghost'
                  size='sm'
                  className='h-6 gap-1 px-1.5 text-xs'
                  onClick={() => {
                    const next = [
                      ...perCallResRows,
                      { resolution: '2k', priceUsd: '0.12' },
                    ]
                    setPerCallResRows(next)
                    syncPerCallByRes(next, perCallDefaultUsd)
                  }}
                >
                  <Plus className='size-3' />
                  {t('Add resolution')}
                </Button>
              </div>
              {perCallResRows.map((row, idx) => (
                <div key={idx} className='flex items-center gap-2'>
                  <Input
                    value={row.resolution}
                    onChange={(e) => {
                      const next = perCallResRows.map((r, i) =>
                        i === idx ? { ...r, resolution: e.target.value } : r
                      )
                      setPerCallResRows(next)
                      syncPerCallByRes(next, perCallDefaultUsd)
                    }}
                    placeholder='480p / 720p / 1080p / 2k'
                    className='h-8 w-32 font-mono text-xs'
                  />
                  <Input
                    type='number'
                    step='any'
                    min='0'
                    value={row.priceUsd}
                    onChange={(e) => {
                      const next = perCallResRows.map((r, i) =>
                        i === idx ? { ...r, priceUsd: e.target.value } : r
                      )
                      setPerCallResRows(next)
                      syncPerCallByRes(next, perCallDefaultUsd)
                    }}
                    placeholder='0.04'
                    className='h-8 flex-1 font-mono text-xs tabular-nums'
                  />
                  <span className='text-muted-foreground text-xs'>USD/call</span>
                  {perCallResRows.length > 1 ? (
                    <Button
                      type='button'
                      variant='ghost'
                      size='icon-sm'
                      className='text-muted-foreground hover:text-destructive size-7'
                      onClick={() => {
                        const next = perCallResRows.filter((_, i) => i !== idx)
                        setPerCallResRows(next)
                        syncPerCallByRes(next, perCallDefaultUsd)
                      }}
                    >
                      <Trash2 className='size-3.5' />
                    </Button>
                  ) : null}
                </div>
              ))}
              <div className='flex items-center gap-2 pt-0.5'>
                <Label className='text-muted-foreground w-32 shrink-0 text-xs'>
                  {t('Default fallback')}
                </Label>
                <Input
                  type='number'
                  step='any'
                  min='0'
                  value={perCallDefaultUsd}
                  onChange={(e) => {
                    setPerCallDefaultUsd(e.target.value)
                    syncPerCallByRes(perCallResRows, e.target.value)
                  }}
                  placeholder='0.04'
                  className='h-8 flex-1 font-mono text-xs tabular-nums'
                />
                <span className='text-muted-foreground text-xs'>USD/call</span>
              </div>
            </div>
          )}
        </div>
      ) : null}

      {mode === 'per_second' ? (
        <div className='space-y-2.5'>
          <div className='space-y-1.5'>
            <div className='flex items-center justify-between'>
              <Label className='text-xs'>
                {t('Resolution rates ($ / second)')}
              </Label>
              <Button
                type='button'
                variant='ghost'
                size='sm'
                className='h-6 gap-1 px-1.5 text-xs'
                onClick={() => {
                  const next = [
                    ...videoRows,
                    { resolution: '4k', pricePerSecond: '0.3' },
                  ]
                  setVideoRows(next)
                  syncVideo(next, inputVideoSecUsd, baseFps)
                }}
              >
                <Plus className='size-3' />
                {t('Add resolution')}
              </Button>
            </div>
            {videoRows.map((row, idx) => (
              <div key={idx} className='flex items-center gap-2'>
                <Input
                  value={row.resolution}
                  onChange={(e) => {
                    const next = videoRows.map((r, i) =>
                      i === idx ? { ...r, resolution: e.target.value } : r
                    )
                    setVideoRows(next)
                    syncVideo(next, inputVideoSecUsd, baseFps)
                  }}
                  placeholder='720p'
                  className='h-8 w-28 font-mono text-xs'
                />
                <Input
                  type='number'
                  step='any'
                  min='0'
                  value={row.pricePerSecond}
                  onChange={(e) => {
                    const next = videoRows.map((r, i) =>
                      i === idx ? { ...r, pricePerSecond: e.target.value } : r
                    )
                    setVideoRows(next)
                    syncVideo(next, inputVideoSecUsd, baseFps)
                  }}
                  placeholder='0.10'
                  className='h-8 flex-1 font-mono text-xs tabular-nums'
                />
                <span className='text-muted-foreground text-xs'>USD/s</span>
                {videoRows.length > 1 ? (
                  <Button
                    type='button'
                    variant='ghost'
                    size='icon-sm'
                    className='text-muted-foreground hover:text-destructive size-7'
                    onClick={() => {
                      const next = videoRows.filter((_, i) => i !== idx)
                      setVideoRows(next)
                      syncVideo(next, inputVideoSecUsd, baseFps)
                    }}
                  >
                    <Trash2 className='size-3.5' />
                  </Button>
                ) : null}
              </div>
            ))}
          </div>
          <div className='grid grid-cols-2 gap-2.5'>
            <div className='space-y-1'>
              <Label className='text-xs'>
                {t('Input video ($ / second)')}
              </Label>
              <Input
                type='number'
                step='any'
                min='0'
                value={inputVideoSecUsd}
                onChange={(e) => {
                  setInputVideoSecUsd(e.target.value)
                  syncVideo(videoRows, e.target.value, baseFps)
                }}
                placeholder={t('Optional')}
                className='h-8 font-mono text-xs tabular-nums'
              />
            </div>
            <div className='space-y-1'>
              <Label className='text-xs'>{t('Base FPS')}</Label>
              <Input
                type='number'
                min='1'
                value={baseFps}
                onChange={(e) => {
                  setBaseFps(e.target.value)
                  syncVideo(videoRows, inputVideoSecUsd, e.target.value)
                }}
                placeholder='24'
                className='h-8 font-mono text-xs tabular-nums'
              />
            </div>
          </div>
        </div>
      ) : null}

      {/* Unified live formula code editor */}
      <div className='border-border/70 bg-muted/25 space-y-2 rounded-lg border p-2.5'>
        <div className='flex items-center justify-between gap-2'>
          <div className='flex items-center gap-1.5 text-xs font-medium'>
            <Code2 className='text-primary size-3.5' />
            <span>{t('Billing Formula')}</span>
          </div>
          <span className='text-muted-foreground text-[11px]'>
            {t('Single source of truth · supports tokens, calls, seconds & tiers')}
          </span>
        </div>

        <Textarea
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder='tier("base", p * 3 + c * 15)'
          rows={2}
          className='bg-background/80 min-h-[58px] font-mono text-xs leading-relaxed'
        />

        <div className='flex flex-wrap items-center gap-1'>
          {FORMULA_TOKENS.map((item) => (
            <button
              key={item.token}
              type='button'
              title={item.hint}
              onClick={() =>
                onChange(value ? `${value} + ${item.token}` : item.token)
              }
              className='border-border/60 bg-background/70 hover:border-primary/40 hover:text-primary cursor-pointer rounded border px-1.5 py-0.5 font-mono text-[10px] transition-colors'
            >
              {item.token}
            </button>
          ))}
        </div>

        {/* Live dry-run simulator */}
        {value.trim() ? (
          <div className='border-border/60 flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-xs'>
            <div className='flex flex-wrap items-center gap-1.5'>
              <Calculator className='text-muted-foreground size-3.5' />
              {usesSeconds ? (
                <>
                  <span className='text-muted-foreground text-[11px]'>
                    {t('Test')}:
                  </span>
                  <Input
                    type='number'
                    min='1'
                    value={simSec}
                    onChange={(e) => setSimSec(e.target.value)}
                    className='h-6 w-14 px-1.5 font-mono text-[11px]'
                  />
                  <span className='text-muted-foreground text-[11px]'>s</span>
                  <Input
                    value={simRes}
                    onChange={(e) => setSimRes(e.target.value)}
                    className='h-6 w-16 px-1.5 font-mono text-[11px]'
                  />
                </>
              ) : usesResolutionOnly ? (
                <>
                  <span className='text-muted-foreground text-[11px]'>
                    {t('Resolution')}:
                  </span>
                  {['480p', '720p', '1080p', '2k'].map((preset) => (
                    <button
                      key={preset}
                      type='button'
                      onClick={() => setSimRes(preset)}
                      className={cn(
                        'cursor-pointer rounded border px-1.5 py-0.5 font-mono text-[10px] transition-colors',
                        simRes === preset
                          ? 'border-primary bg-primary/10 text-primary'
                          : 'border-border/60 text-muted-foreground hover:text-foreground'
                      )}
                    >
                      {preset}
                    </button>
                  ))}
                  <Input
                    value={simRes}
                    onChange={(e) => setSimRes(e.target.value)}
                    className='h-6 w-16 px-1.5 font-mono text-[11px]'
                  />
                </>
              ) : (
                <>
                  <span className='text-muted-foreground text-[11px]'>
                    {t('Test')}:
                  </span>
                  <Input
                    type='number'
                    min='0'
                    value={simPromptK}
                    onChange={(e) => setSimPromptK(e.target.value)}
                    className='h-6 w-14 px-1.5 font-mono text-[11px]'
                  />
                  <span className='text-muted-foreground text-[11px]'>
                    K in /
                  </span>
                  <Input
                    type='number'
                    min='0'
                    value={simCompletionK}
                    onChange={(e) => setSimCompletionK(e.target.value)}
                    className='h-6 w-14 px-1.5 font-mono text-[11px]'
                  />
                  <span className='text-muted-foreground text-[11px]'>
                    K out
                  </span>
                </>
              )}
            </div>

            <div className='font-mono text-xs tabular-nums'>
              {simulation.error ? (
                <span className='text-destructive text-[11px]'>
                  {simulation.error}
                </span>
              ) : simulation.usd != null ? (
                <span className='text-primary font-semibold'>
                  ≈ {formatUsdPriceCompact(simulation.usd)}
                  {simulation.matchedTier ? (
                    <span className='text-muted-foreground ml-1 font-normal'>
                      ({simulation.matchedTier})
                    </span>
                  ) : null}
                </span>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  )
}
