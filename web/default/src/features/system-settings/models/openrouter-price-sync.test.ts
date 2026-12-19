import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  currencyTextToQuota,
  quotaToCurrencyText,
} from '../components/quota-currency-input'
import {
  convertOpenRouterPriceToRatios,
  mergeOpenRouterRatiosIntoJson,
} from './openrouter-price-sync'

describe('OpenRouter USD price -> system ratio conversion', () => {
  test('converts standard prompt/completion/cache prices accurately at 1x and 1.2x', () => {
    const sample = {
      prompt_per_million: 3,
      completion_per_million: 15,
      cache_read_per_million: 0.3,
      cache_write_per_million: 3.75,
    }

    const base = convertOpenRouterPriceToRatios(sample, 1)
    assert.ok(base)
    assert.equal(base.modelRatio, 1.5) // $3 / $2
    assert.equal(base.completionRatio, 5) // $15 / $3
    assert.equal(base.cacheRatio, 0.1) // $0.3 / $3
    assert.equal(base.createCacheRatio, 1.25) // $3.75 / $3

    const markedUp = convertOpenRouterPriceToRatios(sample, 1.2)
    assert.ok(markedUp)
    assert.equal(markedUp.promptUsdPerMillion, 3.6)
    assert.equal(markedUp.completionUsdPerMillion, 18)
    assert.equal(markedUp.modelRatio, 1.8)
    assert.equal(markedUp.completionRatio, 5)
  })

  test('handles free models ($0 input) without dividing by zero', () => {
    const free = convertOpenRouterPriceToRatios(
      {
        prompt_per_million: 0,
        completion_per_million: 0,
        cache_read_per_million: null,
        cache_write_per_million: null,
      },
      1
    )
    assert.ok(free)
    assert.equal(free.modelRatio, 0)
    assert.equal(free.completionRatio, undefined)
  })

  test('merges synced models while preserving untouched entries', () => {
    const ratios = convertOpenRouterPriceToRatios({
      prompt_per_million: 2,
      completion_per_million: 8,
      cache_read_per_million: 0.5,
      cache_write_per_million: null,
    })
    assert.ok(ratios)

    const merged = mergeOpenRouterRatiosIntoJson(
      {
        ModelRatio: JSON.stringify({ 'existing-model': 2.5 }),
        CompletionRatio: JSON.stringify({ 'existing-model': 3 }),
        CacheRatio: '{}',
        CreateCacheRatio: '{}',
      },
      [{ modelName: 'gpt-5', ratios }]
    )

    assert.deepEqual(JSON.parse(merged.ModelRatio), {
      'existing-model': 2.5,
      'gpt-5': 1,
    })
    assert.deepEqual(JSON.parse(merged.CompletionRatio), {
      'existing-model': 3,
      'gpt-5': 4,
    })
    assert.deepEqual(JSON.parse(merged.CacheRatio), { 'gpt-5': 0.25 })
  })
})

describe('QuotaCurrencyInput bidirectional conversion', () => {
  test('converts cleanly between currency text and raw integer quota', () => {
    assert.equal(quotaToCurrencyText(500000, 500000), '1')
    assert.equal(quotaToCurrencyText(250000, 500000), '0.5')
    assert.equal(quotaToCurrencyText(0, 500000), '0')
    assert.equal(currencyTextToQuota('1', 500000), 500000)
    assert.equal(currencyTextToQuota('2.5', 500000), 1250000)
    assert.equal(currencyTextToQuota('', 500000), '')
  })
})
