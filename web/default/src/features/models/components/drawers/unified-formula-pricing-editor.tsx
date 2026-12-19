/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.
*/
import { Calculator, Code2, Info, Plus, Trash2, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'

import {
  buildFlatFormula,
  buildMultiTierTokenFormula,
  buildResolutionPerCallFormula,
  buildTokenFormula,
  buildVideoSecondsFormula,
  formatUsdPriceCompact,
  parseFlatFormula,
  parseResolutionPerCallFormula,
  parseTieredTokenFormula,
  parseTokenFormula,
  parseVideoSecondsFormula,
  type ParsedTieredTokenBand,
} from '../../lib/use-model-pricing-map'

type FormulaBuilderMode = 'token' | 'tiered' | 'per_call' | 'per_second' | 'raw'
type PerCallSubMode = 'fixed' | 'by_resolution'

type TierBandRow = ParsedTieredTokenBand & {
  rowKey: string
}

type PerCallResolutionRow = {
  rowKey: string
  resolution: string
  priceUsd: string
}

type VideoRateRow = {
  rowKey: string
  resolution: string
  pricePerSecond: string
}

let rowKeySeq = 0
function nextRowKey(prefix: string): string {
  rowKeySeq += 1
  return `${prefix}-${rowKeySeq}`
}

function getDefaultTierName(idx: number, total: number): string {
  if (idx === 0) return 'standard'
  if (idx === total - 1) return 'long_context'
  return `tier_${idx + 1}`
}

function toTierBandRows(bands: ParsedTieredTokenBand[]): TierBandRow[] {
  return bands.map((band) => ({ ...band, rowKey: nextRowKey('tier') }))
}

function toPerCallRows(
  rows: Array<{ resolution: string; priceUsd: string }>
): PerCallResolutionRow[] {
  return rows.map((row) => ({ ...row, rowKey: nextRowKey('res') }))
}

function toVideoRows(
  rows: Array<{ resolution: string; pricePerSecond: string }>
): VideoRateRow[] {
  return rows.map((row) => ({ ...row, rowKey: nextRowKey('vid') }))
}

const DEFAULT_TIER_BANDS: ParsedTieredTokenBand[] = [
  {
    tierName: 'standard',
    threshold: '200000',
    inputUsd: '3',
    outputUsd: '15',
    cacheReadUsd: '',
    cacheWriteUsd: '',
  },
  {
    tierName: 'long_context',
    inputUsd: '6',
    outputUsd: '22.5',
    cacheReadUsd: '',
    cacheWriteUsd: '',
  },
]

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
  if (parseFlatFormula(clean) || parseResolutionPerCallFormula(clean)) {
    return 'per_call'
  }
  if (parseVideoSecondsFormula(clean)) {
    return 'per_second'
  }
  if (parseTieredTokenFormula(clean)) {
    return 'tiered'
  }
  if (parseTokenFormula(clean)) {
    return 'token'
  }
  return 'raw'
}

function parseOptionalNumber(raw: string): number | undefined {
  const trimmed = raw.trim()
  if (trimmed === '') return undefined
  const num = Number(trimmed)
  return Number.isFinite(num) && num >= 0 ? num : undefined
}

function formatThresholdReadable(raw?: string): string {
  const num = Number(raw)
  if (!Number.isFinite(num) || num <= 0) return raw || '0'
  return num.toLocaleString('en-US')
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

  const initialToken = useMemo(
    () => parseTokenFormula(value),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  )
  const initialTiered = useMemo(
    () => parseTieredTokenFormula(value),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  )
  const initialFlat = useMemo(
    () => parseFlatFormula(value),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  )
  const initialResPerCall = useMemo(
    () => parseResolutionPerCallFormula(value),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  )
  const initialVideo = useMemo(
    () => parseVideoSecondsFormula(value),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  )

  const [mode, setMode] = useState<FormulaBuilderMode>(() =>
    detectInitialMode(value)
  )

  // Token mode quick fields
  const [tokenTierName, setTokenTierName] = useState(
    () => initialToken?.tierName ?? 'base'
  )
  const [inputUsd, setInputUsd] = useState(() => initialToken?.inputUsd ?? '')
  const [outputUsd, setOutputUsd] = useState(
    () => initialToken?.outputUsd ?? ''
  )
  const [cacheReadUsd, setCacheReadUsd] = useState(
    () => initialToken?.cacheReadUsd ?? ''
  )
  const [cacheWriteUsd, setCacheWriteUsd] = useState(
    () => initialToken?.cacheWriteUsd ?? ''
  )

  // Tiered mode quick fields (dynamic N bands, each with p / c / cr / cc)
  const [tierCondVar, setTierCondVar] = useState<'len' | 'p'>(
    () => initialTiered?.conditionVar ?? 'len'
  )
  const [tierOperator, setTierOperator] = useState<'<=' | '<'>(
    () => initialTiered?.operator ?? '<='
  )
  const [tierBands, setTierBands] = useState<TierBandRow[]>(() =>
    toTierBandRows(initialTiered?.tiers ?? DEFAULT_TIER_BANDS)
  )

  // Per-call mode: fixed flat price OR tiered per-call by resolution (480p/720p/1080p/2k/4k)
  const [perCallSubMode, setPerCallSubMode] = useState<PerCallSubMode>(() =>
    initialResPerCall ? 'by_resolution' : 'fixed'
  )
  const [flatUsd, setFlatUsd] = useState(() => initialFlat?.priceUsd ?? '0.05')
  const [perCallResRows, setPerCallResRows] = useState<PerCallResolutionRow[]>(
    () =>
      toPerCallRows(
        initialResPerCall?.rows ?? [
          { resolution: '480p', priceUsd: '0.02' },
          { resolution: '720p', priceUsd: '0.04' },
          { resolution: '1080p', priceUsd: '0.08' },
        ]
      )
  )
  const [perCallDefaultUsd, setPerCallDefaultUsd] = useState(
    () => initialResPerCall?.defaultPriceUsd ?? '0.04'
  )

  // Per-second video/audio mode
  const [videoRows, setVideoRows] = useState<VideoRateRow[]>(() =>
    toVideoRows(
      initialVideo?.rows ?? [
        { resolution: '720p', pricePerSecond: '0.08' },
        { resolution: '1080p', pricePerSecond: '0.15' },
      ]
    )
  )
  const [inputVideoSecUsd, setInputVideoSecUsd] = useState(
    () => initialVideo?.inputVideoPerSecond ?? ''
  )
  const [baseFps, setBaseFps] = useState(() => initialVideo?.baseFps ?? '24')

  // Live simulator inputs
  const [simPromptK, setSimPromptK] = useState('10')
  const [simCompletionK, setSimCompletionK] = useState('2')
  const [simCacheReadK, setSimCacheReadK] = useState('0')
  const [simSec, setSimSec] = useState('5')
  const [simRes, setSimRes] = useState('1080p')

  const syncToken = (
    nextIn: string,
    nextOut: string,
    nextCr: string,
    nextCc: string,
    nextTierName = tokenTierName
  ) => {
    const pNum = Number(nextIn)
    if (nextIn.trim() === '' || !Number.isFinite(pNum)) return
    onChange(
      buildTokenFormula({
        tierName: nextTierName || 'base',
        inputUsd: pNum,
        outputUsd: nextOut.trim() !== '' ? Number(nextOut) : pNum,
        cacheReadUsd: parseOptionalNumber(nextCr),
        cacheWriteUsd: parseOptionalNumber(nextCc),
      })
    )
  }

  const syncTiered = (
    nextBands: TierBandRow[],
    nextCondVar = tierCondVar,
    nextOperator = tierOperator
  ) => {
    onChange(
      buildMultiTierTokenFormula({
        conditionVar: nextCondVar,
        operator: nextOperator,
        tiers: nextBands.map((band, idx) => ({
          tierName:
            band.tierName.trim() || getDefaultTierName(idx, nextBands.length),
          threshold:
            idx < nextBands.length - 1
              ? Number(band.threshold) || 200000
              : undefined,
          inputUsd: Number(band.inputUsd) || 0,
          outputUsd: Number(band.outputUsd) || 0,
          cacheReadUsd: parseOptionalNumber(band.cacheReadUsd),
          cacheWriteUsd: parseOptionalNumber(band.cacheWriteUsd),
        })),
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
        inputVideoPerSecond: parseOptionalNumber(nextInSec),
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
        defaultPriceUsd: parseOptionalNumber(nextDefault),
      })
    )
  }

  const hydrateFromFormula = (expr: string): FormulaBuilderMode => {
    const clean = expr.trim()
    if (!clean) return mode

    const parsedFlat = parseFlatFormula(clean)
    if (parsedFlat) {
      setPerCallSubMode('fixed')
      setFlatUsd(parsedFlat.priceUsd)
      return 'per_call'
    }
    const parsedRes = parseResolutionPerCallFormula(clean)
    if (parsedRes) {
      setPerCallSubMode('by_resolution')
      setPerCallResRows(toPerCallRows(parsedRes.rows))
      setPerCallDefaultUsd(parsedRes.defaultPriceUsd)
      return 'per_call'
    }
    const parsedVideo = parseVideoSecondsFormula(clean)
    if (parsedVideo) {
      setVideoRows(toVideoRows(parsedVideo.rows))
      setInputVideoSecUsd(parsedVideo.inputVideoPerSecond)
      setBaseFps(parsedVideo.baseFps)
      return 'per_second'
    }
    const parsedTiered = parseTieredTokenFormula(clean)
    if (parsedTiered) {
      setTierCondVar(parsedTiered.conditionVar)
      setTierOperator(parsedTiered.operator)
      setTierBands(toTierBandRows(parsedTiered.tiers))
      return 'tiered'
    }
    const parsedToken = parseTokenFormula(clean)
    if (parsedToken) {
      setTokenTierName(parsedToken.tierName)
      setInputUsd(parsedToken.inputUsd)
      setOutputUsd(parsedToken.outputUsd)
      setCacheReadUsd(parsedToken.cacheReadUsd)
      setCacheWriteUsd(parsedToken.cacheWriteUsd)
      return 'token'
    }
    return 'raw'
  }

  const handleFormulaTextChange = (nextExpr: string) => {
    onChange(nextExpr)
    if (!nextExpr.trim()) return
    const detected = hydrateFromFormula(nextExpr)
    if (mode !== 'raw' && detected !== mode) {
      setMode(detected)
    }
  }

  const switchMode = (next: FormulaBuilderMode) => {
    if (next === mode) return
    setMode(next)

    if (next === 'raw') {
      return
    }

    // If current formula already parses cleanly into the target visual mode,
    // load its values instead of overwriting the user's formula.
    if (next === 'token') {
      const parsed = parseTokenFormula(value)
      if (parsed) {
        setTokenTierName(parsed.tierName)
        setInputUsd(parsed.inputUsd)
        setOutputUsd(parsed.outputUsd)
        setCacheReadUsd(parsed.cacheReadUsd)
        setCacheWriteUsd(parsed.cacheWriteUsd)
        return
      }
      // Inherit tier 1 rates if switching from tiered mode
      const parsedTiered = parseTieredTokenFormula(value)
      const firstBand = parsedTiered?.tiers[0]
      const pVal = firstBand?.inputUsd || (inputUsd.trim() ? inputUsd : '3')
      const cVal = firstBand?.outputUsd || (outputUsd.trim() ? outputUsd : '15')
      const crVal = firstBand ? firstBand.cacheReadUsd : cacheReadUsd
      const ccVal = firstBand ? firstBand.cacheWriteUsd : cacheWriteUsd
      setInputUsd(pVal)
      setOutputUsd(cVal)
      setCacheReadUsd(crVal)
      setCacheWriteUsd(ccVal)
      syncToken(pVal, cVal, crVal, ccVal)
      return
    }

    if (next === 'tiered') {
      const parsed = parseTieredTokenFormula(value)
      if (parsed) {
        setTierCondVar(parsed.conditionVar)
        setTierOperator(parsed.operator)
        setTierBands(toTierBandRows(parsed.tiers))
        return
      }
      // Inherit current single-tier token rates when converting from token mode
      const parsedToken = parseTokenFormula(value)
      if (parsedToken && parsedToken.inputUsd) {
        const baseIn = Number(parsedToken.inputUsd) || 3
        const baseOut = Number(parsedToken.outputUsd) || baseIn
        const baseCr = parseOptionalNumber(parsedToken.cacheReadUsd)
        const baseCc = parseOptionalNumber(parsedToken.cacheWriteUsd)
        const nextBands = toTierBandRows([
          {
            tierName: 'standard',
            threshold: tierBands[0]?.threshold || '200000',
            inputUsd: String(baseIn),
            outputUsd: String(baseOut),
            cacheReadUsd: baseCr != null ? String(baseCr) : '',
            cacheWriteUsd: baseCc != null ? String(baseCc) : '',
          },
          {
            tierName: 'long_context',
            inputUsd: String(Number((baseIn * 2).toFixed(6))),
            outputUsd: String(Number((baseOut * 1.5).toFixed(6))),
            cacheReadUsd:
              baseCr != null ? String(Number((baseCr * 2).toFixed(6))) : '',
            cacheWriteUsd:
              baseCc != null ? String(Number((baseCc * 2).toFixed(6))) : '',
          },
        ])
        setTierBands(nextBands)
        syncTiered(nextBands, tierCondVar, tierOperator)
        return
      }
      syncTiered(tierBands, tierCondVar, tierOperator)
      return
    }

    if (next === 'per_call') {
      const parsedRes = parseResolutionPerCallFormula(value)
      if (parsedRes) {
        setPerCallSubMode('by_resolution')
        setPerCallResRows(toPerCallRows(parsedRes.rows))
        setPerCallDefaultUsd(parsedRes.defaultPriceUsd)
        return
      }
      const parsedFlat = parseFlatFormula(value)
      if (parsedFlat) {
        setPerCallSubMode('fixed')
        setFlatUsd(parsedFlat.priceUsd)
        return
      }
      if (perCallSubMode === 'by_resolution') {
        syncPerCallByRes(perCallResRows, perCallDefaultUsd)
      } else {
        const fVal = flatUsd.trim() ? flatUsd : '0.05'
        setFlatUsd(fVal)
        onChange(buildFlatFormula(Number(fVal) || 0))
      }
      return
    }

    if (next === 'per_second') {
      const parsedVideo = parseVideoSecondsFormula(value)
      if (parsedVideo) {
        setVideoRows(toVideoRows(parsedVideo.rows))
        setInputVideoSecUsd(parsedVideo.inputVideoPerSecond)
        setBaseFps(parsedVideo.baseFps)
        return
      }
      syncVideo(videoRows, inputVideoSecUsd, baseFps)
    }
  }

  const updateTierBand = (
    idx: number,
    patch: Partial<ParsedTieredTokenBand>
  ) => {
    const next = tierBands.map((band, i) =>
      i === idx ? { ...band, ...patch } : band
    )
    setTierBands(next)
    syncTiered(next)
  }

  const addTierBand = () => {
    const lastIdx = tierBands.length - 1
    const prevThreshold = Number(tierBands[lastIdx - 1]?.threshold) || 200000
    const nextThreshold = String(prevThreshold * 2)
    const lastBand = tierBands[lastIdx]
    const lastIn = Number(lastBand?.inputUsd) || 6
    const lastOut = Number(lastBand?.outputUsd) || 22.5
    const lastCr = parseOptionalNumber(lastBand?.cacheReadUsd ?? '')
    const lastCc = parseOptionalNumber(lastBand?.cacheWriteUsd ?? '')

    const next: TierBandRow[] = [
      ...tierBands.slice(0, lastIdx),
      {
        ...lastBand,
        tierName:
          lastBand.tierName === 'long_context'
            ? `tier_${lastIdx + 1}`
            : lastBand.tierName,
        threshold: nextThreshold,
      },
      {
        rowKey: nextRowKey('tier'),
        tierName: 'long_context',
        inputUsd: String(Number((lastIn * 1.5).toFixed(6))),
        outputUsd: String(Number((lastOut * 1.5).toFixed(6))),
        cacheReadUsd:
          lastCr != null ? String(Number((lastCr * 1.5).toFixed(6))) : '',
        cacheWriteUsd:
          lastCc != null ? String(Number((lastCc * 1.5).toFixed(6))) : '',
      },
    ]
    setTierBands(next)
    syncTiered(next)
  }

  const removeTierBand = (idx: number) => {
    if (tierBands.length <= 2) return
    const filtered = tierBands.filter((_, i) => i !== idx)
    const normalized = filtered.map((band, i) =>
      i === filtered.length - 1 ? { ...band, threshold: undefined } : band
    )
    setTierBands(normalized)
    syncTiered(normalized)
  }

  const usesSeconds = /\b(sec|in_sec|fps)\b/.test(value)
  const usesResolutionOnly = !usesSeconds && /\bres\b/.test(value)
  const usesCacheRead = /\bcr\b/.test(value)

  const simulation = useMemo(
    () =>
      simulateBillingFormula(value, {
        p: (Number(simPromptK) || 0) * 1000,
        c: (Number(simCompletionK) || 0) * 1000,
        cr: (Number(simCacheReadK) || 0) * 1000,
        sec: Number(simSec) || 0,
        in_sec: 0,
        fps: Number(baseFps) || 24,
        res: simRes,
      }),
    [value, simPromptK, simCompletionK, simCacheReadK, simSec, baseFps, simRes]
  )

  const isComplexRawFormula = useMemo(() => {
    if (mode !== 'raw' || !value.trim()) return false
    return detectInitialMode(value) === 'raw'
  }, [mode, value])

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
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <div className='flex flex-wrap items-center gap-1.5 text-[11px]'>
              <span className='text-muted-foreground'>
                {t('Tier condition')}:
              </span>
              <div className='bg-muted/40 inline-flex items-center rounded border p-0.5 font-mono'>
                {(['len', 'p'] as const).map((v) => (
                  <button
                    key={v}
                    type='button'
                    onClick={() => {
                      setTierCondVar(v)
                      syncTiered(tierBands, v, tierOperator)
                    }}
                    className={cn(
                      'cursor-pointer rounded px-1.5 py-0.5 text-[11px] transition-colors',
                      tierCondVar === v
                        ? 'bg-background text-foreground shadow-2xs'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {v}
                  </button>
                ))}
              </div>
              <div className='bg-muted/40 inline-flex items-center rounded border p-0.5 font-mono'>
                {(['<=', '<'] as const).map((op) => (
                  <button
                    key={op}
                    type='button'
                    onClick={() => {
                      setTierOperator(op)
                      syncTiered(tierBands, tierCondVar, op)
                    }}
                    className={cn(
                      'cursor-pointer rounded px-1.5 py-0.5 text-[11px] transition-colors',
                      tierOperator === op
                        ? 'bg-background text-foreground shadow-2xs'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {op}
                  </button>
                ))}
              </div>
            </div>

            <Button
              type='button'
              variant='ghost'
              size='sm'
              className='h-6 gap-1 px-1.5 text-xs'
              onClick={addTierBand}
            >
              <Plus className='size-3' />
              {t('Add tier')}
            </Button>
          </div>

          <div className='space-y-2'>
            {tierBands.map((band, idx) => {
              const isLast = idx === tierBands.length - 1
              const prevThreshold = idx > 0 ? tierBands[idx - 1]?.threshold : ''
              return (
                <div
                  key={band.rowKey}
                  className='border-border/70 bg-muted/20 space-y-2 rounded-lg border p-2.5'
                >
                  <div className='flex flex-wrap items-center justify-between gap-2'>
                    <div className='flex flex-wrap items-center gap-1.5'>
                      <span className='bg-primary/10 text-primary rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold'>
                        T{idx + 1}
                      </span>
                      <Input
                        value={band.tierName}
                        onChange={(e) =>
                          updateTierBand(idx, { tierName: e.target.value })
                        }
                        placeholder={getDefaultTierName(idx, tierBands.length)}
                        className='h-7 w-32 font-mono text-xs'
                      />
                    </div>

                    <div className='flex items-center gap-1.5'>
                      {!isLast ? (
                        <>
                          <span className='text-muted-foreground font-mono text-[11px]'>
                            {tierCondVar} {tierOperator}
                          </span>
                          <Input
                            type='number'
                            min='1000'
                            value={band.threshold ?? ''}
                            onChange={(e) =>
                              updateTierBand(idx, { threshold: e.target.value })
                            }
                            placeholder='200000'
                            className='h-7 w-28 font-mono text-xs tabular-nums'
                          />
                          <span className='text-muted-foreground text-[11px]'>
                            tokens
                          </span>
                        </>
                      ) : (
                        <span className='text-muted-foreground font-mono text-[11px]'>
                          {tierCondVar}{' '}
                          {tierOperator === '<=' ? '>' : '>='}{' '}
                          {formatThresholdReadable(prevThreshold)} tokens
                        </span>
                      )}

                      {tierBands.length > 2 ? (
                        <Button
                          type='button'
                          variant='ghost'
                          size='icon-sm'
                          className='text-muted-foreground hover:text-destructive size-7'
                          onClick={() => removeTierBand(idx)}
                        >
                          <Trash2 className='size-3.5' />
                        </Button>
                      ) : null}
                    </div>
                  </div>

                  <div className='grid grid-cols-2 gap-2 sm:grid-cols-4'>
                    <div className='space-y-1'>
                      <Label className='text-[11px]'>
                        {t('Input ($ / 1M)')}
                      </Label>
                      <Input
                        type='number'
                        step='any'
                        min='0'
                        value={band.inputUsd}
                        onChange={(e) =>
                          updateTierBand(idx, { inputUsd: e.target.value })
                        }
                        className='h-7 font-mono text-xs tabular-nums'
                      />
                    </div>
                    <div className='space-y-1'>
                      <Label className='text-[11px]'>
                        {t('Output ($ / 1M)')}
                      </Label>
                      <Input
                        type='number'
                        step='any'
                        min='0'
                        value={band.outputUsd}
                        onChange={(e) =>
                          updateTierBand(idx, { outputUsd: e.target.value })
                        }
                        className='h-7 font-mono text-xs tabular-nums'
                      />
                    </div>
                    <div className='space-y-1'>
                      <Label className='text-[11px]'>
                        {t('Cache Read ($ / 1M)')}
                      </Label>
                      <Input
                        type='number'
                        step='any'
                        min='0'
                        value={band.cacheReadUsd}
                        onChange={(e) =>
                          updateTierBand(idx, { cacheReadUsd: e.target.value })
                        }
                        placeholder={t('Optional')}
                        className='h-7 font-mono text-xs tabular-nums'
                      />
                    </div>
                    <div className='space-y-1'>
                      <Label className='text-[11px]'>
                        {t('Cache Write ($ / 1M)')}
                      </Label>
                      <Input
                        type='number'
                        step='any'
                        min='0'
                        value={band.cacheWriteUsd}
                        onChange={(e) =>
                          updateTierBand(idx, { cacheWriteUsd: e.target.value })
                        }
                        placeholder={t('Optional')}
                        className='h-7 font-mono text-xs tabular-nums'
                      />
                    </div>
                  </div>
                </div>
              )
            })}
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
                      {
                        rowKey: nextRowKey('res'),
                        resolution: '2k',
                        priceUsd: '0.12',
                      },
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
                <div key={row.rowKey} className='flex items-center gap-2'>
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
                    {
                      rowKey: nextRowKey('vid'),
                      resolution: '4k',
                      pricePerSecond: '0.3',
                    },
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
              <div key={row.rowKey} className='flex items-center gap-2'>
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

      {isComplexRawFormula ? (
        <div className='border-border/70 bg-muted/35 text-muted-foreground flex items-start gap-2 rounded-lg border px-2.5 py-2 text-xs'>
          <Info className='mt-0.5 size-3.5 shrink-0' />
          <span>
            {t(
              'This formula uses advanced expressions (such as custom conditions, modifiers, or multimodal variables). Edit the formula directly below.'
            )}
          </span>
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
          onChange={(e) => handleFormulaTextChange(e.target.value)}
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
                handleFormulaTextChange(
                  value ? `${value} + ${item.token}` : item.token
                )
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
              {(() => {
                if (usesSeconds) {
                  return (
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
                      <span className='text-muted-foreground text-[11px]'>
                        s
                      </span>
                      <Input
                        value={simRes}
                        onChange={(e) => setSimRes(e.target.value)}
                        className='h-6 w-16 px-1.5 font-mono text-[11px]'
                      />
                    </>
                  )
                }
                if (usesResolutionOnly) {
                  return (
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
                  )
                }
                return (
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
                    {usesCacheRead ? (
                      <>
                        <span className='text-muted-foreground text-[11px]'>
                          /
                        </span>
                        <Input
                          type='number'
                          min='0'
                          value={simCacheReadK}
                          onChange={(e) => setSimCacheReadK(e.target.value)}
                          className='h-6 w-14 px-1.5 font-mono text-[11px]'
                        />
                        <span className='text-muted-foreground text-[11px]'>
                          K cr
                        </span>
                      </>
                    ) : null}
                  </>
                )
              })()}
            </div>

            <div className='font-mono text-xs tabular-nums'>
              {(() => {
                if (simulation.error) {
                  return (
                    <span className='text-destructive text-[11px]'>
                      {simulation.error}
                    </span>
                  )
                }
                if (simulation.usd != null) {
                  return (
                    <span className='text-primary font-semibold'>
                      ≈ {formatUsdPriceCompact(simulation.usd)}
                      {simulation.matchedTier ? (
                        <span className='text-muted-foreground ml-1 font-normal'>
                          ({simulation.matchedTier})
                        </span>
                      ) : null}
                    </span>
                  )
                }
                return null
              })()}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  )
}
