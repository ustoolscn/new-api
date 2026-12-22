/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.
*/
import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  loadBatchPages,
  selectedBatchRows,
  selectedPriceChanges,
} from './openrouter-batch'

test('second metadata-only sync never resubmits a previous formula', () => {
  const rows = [
    { modelName: 'a', billingExpr: 'flat(1)', hasPriceChanges: true },
    { modelName: 'b', billingExpr: null, hasPriceChanges: true },
    { modelName: 'c', billingExpr: 'flat(2)', hasPriceChanges: false },
  ]
  assert.deepEqual(selectedPriceChanges(rows, true), [
    { modelName: 'a', billingExpr: 'flat(1)' },
  ])
  assert.deepEqual(selectedPriceChanges(rows, false), [])
})

test('changing fields or overwrite mode preserves manual exclusions', () => {
  const a = { modelName: 'a', hasAnyChanges: true }
  const b = { modelName: 'b', hasAnyChanges: true }
  const chosen = new Set(['a'])
  assert.deepEqual(selectedBatchRows([a, b], null), [a, b])
  assert.deepEqual(selectedBatchRows([a, b], chosen), [a])
  assert.deepEqual(
    selectedBatchRows([{ ...a, hasAnyChanges: false }, b], chosen),
    []
  )
  assert.deepEqual(selectedBatchRows([a, b], new Set()), [])
})

test('batch preview includes models after the first 100', async () => {
  const ids = Array.from({ length: 217 }, (_, i) => i)
  const actual = await loadBatchPages(async ({ p, page_size }) => ({
    success: true,
    data: {
      items: ids.slice((p - 1) * page_size, p * page_size),
      total: ids.length,
    },
  }))
  assert.deepEqual(actual, ids)
})

test('never treats a failed page as missing metadata', async () => {
  await assert.rejects(
    loadBatchPages(async ({ p }) => ({
      success: p === 1,
      data: { items: ['a'], total: 2 },
    }))
  )
})
