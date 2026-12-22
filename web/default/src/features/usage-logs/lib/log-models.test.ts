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
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { getLogModels, parseLogOther } from './format'

test('admin logs identify a different response without replacing the request', () => {
  const models = getLogModels(
    'claude-opus-4-8',
    {
      reasoning_effort: 'max',
      admin_info: { response_model_name: 'gpt-5.6-sol' },
    },
    true
  )
  assert.equal(models.reasoningEffort, 'max')
  assert.equal(models.responseModel, 'gpt-5.6-sol')
  assert.equal(models.upstreamModel, undefined)
  assert.equal(models.responseModelMismatch, true)
})

test('reasoning levels work in older logs without a response model', () => {
  for (const level of ['none', 'low', 'medium', 'high', 'xhigh', 'max']) {
    const models = getLogModels('chat', { reasoning_effort: level }, true)
    assert.equal(models.reasoningEffort, level)
    assert.equal(models.responseModelMismatch, false)
  }
  for (const other of [
    null,
    { reasoning_effort: '  ' },
    parseLogOther('{"reasoning_effort":{"level":"high"}}'),
  ]) {
    assert.equal(getLogModels('chat', other, true).reasoningEffort, undefined)
  }
})

test('an expected mapping or stripped suffix does not trigger a warning', () => {
  const reported = { response_model_name: 'chat' }
  const mapped = {
    is_model_mapped: true,
    upstream_model_name: 'chat',
    admin_info: reported,
  }
  const converted = {
    admin_info: { ...reported, upstream_model_name: 'chat' },
  }
  const overridden = {
    ...mapped,
    ...converted,
    upstream_model_name: 'channel-alias',
  }
  for (const other of [mapped, converted, overridden]) {
    const models = getLogModels('chat-thinking', other, true)
    assert.equal(models.upstreamModel, 'chat')
    assert.equal(models.responseModel, 'chat')
    assert.equal(models.responseModelMismatch, false)
  }
  const mismatch = getLogModels(
    'alias',
    { ...mapped, admin_info: { response_model_name: 'other' } },
    true
  )
  assert.equal(mismatch.upstreamModel, 'chat')
  assert.equal(mismatch.responseModelMismatch, true)
})

test('self view ignores cached admin fields and preserves existing mappings', () => {
  const admin_info = {
    upstream_model_name: 'internal',
    response_model_name: 'private',
  }
  const hidden = getLogModels('alias', { admin_info }, false)
  assert.equal(hidden.upstreamModel, undefined)
  assert.equal(hidden.responseModel, undefined)
  assert.equal(hidden.responseModelMismatch, false)
  const mapped = getLogModels(
    'alias',
    { is_model_mapped: true, upstream_model_name: 'chat', admin_info },
    false
  )
  assert.equal(mapped.upstreamModel, 'chat')
  assert.equal(mapped.responseModel, undefined)
  assert.equal(mapped.responseModelMismatch, false)
})

test('a matching response remains available in details, missing models stay absent', () => {
  const match = getLogModels(
    'chat',
    { admin_info: { response_model_name: ' chat ' } },
    true
  )
  assert.equal(match.responseModel, 'chat')
  assert.equal(match.responseModelMismatch, false)
  for (const other of [
    null,
    { is_model_mapped: true, upstream_model_name: 'legacy' },
    { admin_info: { response_model_name: ' ' } },
    parseLogOther('{"admin_info":{"response_model_name":42}}'),
  ]) {
    const models = getLogModels('chat', other, true)
    assert.equal(models.responseModel, undefined)
    assert.equal(models.responseModelMismatch, false)
  }
})
