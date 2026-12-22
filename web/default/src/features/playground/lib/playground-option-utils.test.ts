import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  getChatModels,
  getModelFallback,
  shouldClearModelForGroup,
} from './options/playground-option-utils'

describe('playground chat model selection', () => {
  test('shows only LLMs and keeps the shared media catalog intact', () => {
    const models = [
      'image',
      'video',
      'audio',
      'embedding',
      'rerank',
      'llm',
    ].map((modelType) => ({ value: modelType, label: modelType, modelType }))
    const chat = getChatModels(models, {})
    assert.deepEqual(
      chat.map((m) => m.value),
      ['llm']
    )
    assert.equal(models.length, 6)
    assert.equal(getModelFallback(chat, 'image'), 'llm')
    assert.equal(getModelFallback(chat, 'llm'), null)
  })

  test('preserves multimodal chat, skips non-text output and unknown types', () => {
    const models = ['vision', 'art', 'scores', 'unknown'].map((name) => ({
      value: name,
      label: name,
    }))
    const chat = getChatModels(models, {
      vision: {
        modelType: 'llm',
        inputModalities: ['image', 'text'],
        outputModalities: ['text'],
      },
      art: { modelType: 'llm', outputModalities: ['image'] },
      scores: { modelType: 'rerank', outputModalities: ['text'] },
    })
    assert.deepEqual(
      chat.map((m) => m.value),
      ['vision']
    )
  })

  test('an image-only group clears a restored chat selection without switching groups', () => {
    const chat = getChatModels(
      [{ label: 'Alias', value: 'alias', modelType: 'image' }],
      { alias: { modelType: 'llm' } }
    )
    assert.deepEqual(chat, [])
    assert.equal(getModelFallback(chat, 'alias'), null)
    assert.equal(shouldClearModelForGroup(chat, 'alias'), true)
    assert.equal(shouldClearModelForGroup(chat, ''), false)
  })
})
