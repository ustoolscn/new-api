/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.
*/
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  buildMultiTierTokenFormula,
  buildOpenRouterBillingFormula,
  buildVideoSecondsFormula,
  parseFlatFormula,
  parseTieredTokenFormula,
  parseTokenFormula,
  parseVideoSecondsFormula,
} from './use-model-pricing-map'

describe('Unified billing formula bidirectional parsers', () => {
  test('round-trips single-tier token formula with cache read/write', () => {
    const expr = 'tier("base", p * 8 + c * 40 + cr * 0.4 + cc * 10)'
    const parsed = parseTokenFormula(expr)
    assert.ok(parsed)
    assert.equal(parsed.tierName, 'base')
    assert.equal(parsed.inputUsd, '8')
    assert.equal(parsed.outputUsd, '40')
    assert.equal(parsed.cacheReadUsd, '0.4')
    assert.equal(parsed.cacheWriteUsd, '10')
  })

  test('rejects complex single-tier formulas so editor falls back to raw mode', () => {
    assert.equal(
      parseTokenFormula('tier("base", p * 2 + c * 8 + img * 5)'),
      null
    )
    assert.equal(
      parseTokenFormula(
        'tier("base", p * 5 + c * 25)|||when(header("anthropic-beta") has "fast-mode") * 6'
      ),
      null
    )
  })

  test('builds and parses multi-tier OpenRouter GPT-6.3 Astra pricing with overrides', () => {
    const expr = buildOpenRouterBillingFormula({
      prompt_per_million: 8,
      completion_per_million: 40,
      cache_read_per_million: 0.4,
      cache_write_per_million: 10,
      pricing_tiers: [
        {
          min_prompt_tokens: 272000,
          prompt_per_million: 16,
          completion_per_million: 60,
          cache_read_per_million: 0.8,
          cache_write_per_million: 20,
        },
      ],
    })
    assert.equal(
      expr,
      'len <= 272000 ? tier("standard", p * 8 + c * 40 + cr * 0.4 + cc * 10) : tier("long_context", p * 16 + c * 60 + cr * 0.8 + cc * 20)'
    )

    const parsed = parseTieredTokenFormula(expr)
    assert.ok(parsed)
    assert.equal(parsed.conditionVar, 'len')
    assert.equal(parsed.operator, '<=')
    assert.equal(parsed.tiers.length, 2)
    assert.equal(parsed.tiers[0].threshold, '272000')
    assert.equal(parsed.tiers[0].inputUsd, '8')
    assert.equal(parsed.tiers[0].cacheWriteUsd, '10')
    assert.equal(parsed.tiers[1].threshold, undefined)
    assert.equal(parsed.tiers[1].inputUsd, '16')
    assert.equal(parsed.tiers[1].outputUsd, '60')
    assert.equal(parsed.tiers[1].cacheReadUsd, '0.8')
    assert.equal(parsed.tiers[1].cacheWriteUsd, '20')
  })

  test('round-trips 3-tier formula with p < condition', () => {
    const expr = buildMultiTierTokenFormula({
      conditionVar: 'p',
      operator: '<',
      tiers: [
        { tierName: 'small', threshold: 32000, inputUsd: 1, outputUsd: 4 },
        {
          tierName: 'medium',
          threshold: 128000,
          inputUsd: 2,
          outputUsd: 8,
          cacheReadUsd: 0.2,
        },
        {
          tierName: 'large',
          inputUsd: 4,
          outputUsd: 16,
          cacheReadUsd: 0.4,
        },
      ],
    })
    const parsed = parseTieredTokenFormula(expr)
    assert.ok(parsed)
    assert.equal(parsed.conditionVar, 'p')
    assert.equal(parsed.operator, '<')
    assert.equal(parsed.tiers.length, 3)
    assert.equal(parsed.tiers[0].threshold, '32000')
    assert.equal(parsed.tiers[1].threshold, '128000')
    assert.equal(parsed.tiers[1].cacheReadUsd, '0.2')
    assert.equal(parsed.tiers[2].tierName, 'large')
  })

  test('rejects compound ternary conditions into raw mode', () => {
    assert.equal(
      parseTieredTokenFormula(
        'p < 32000 && c < 200 ? tier("t1", p * 2 + c * 8) : tier("t2", p * 4 + c * 16)'
      ),
      null
    )
    assert.equal(
      parseTieredTokenFormula(
        'param("fast") == true ? tier("fast", p * 4) : tier("normal", p * 2)'
      ),
      null
    )
  })

  test('round-trips per-second video formula and flat formula', () => {
    const videoExpr = buildVideoSecondsFormula({
      rows: [
        { resolution: '720p', pricePerSecond: 0.08 },
        { resolution: '1080p', pricePerSecond: 0.15 },
      ],
      inputVideoPerSecond: 0.03,
      baseFps: 30,
    })
    const parsedVideo = parseVideoSecondsFormula(videoExpr)
    assert.ok(parsedVideo)
    assert.equal(parsedVideo.rows.length, 2)
    assert.equal(parsedVideo.rows[0].resolution, '720p')
    assert.equal(parsedVideo.rows[0].pricePerSecond, '0.08')
    assert.equal(parsedVideo.rows[1].resolution, '1080p')
    assert.equal(parsedVideo.rows[1].pricePerSecond, '0.15')
    assert.equal(parsedVideo.inputVideoPerSecond, '0.03')
    assert.equal(parsedVideo.baseFps, '30')

    const parsedFlat = parseFlatFormula('tier("per_call", flat(0.05))')
    assert.deepEqual(parsedFlat, { priceUsd: '0.05' })
  })
})
