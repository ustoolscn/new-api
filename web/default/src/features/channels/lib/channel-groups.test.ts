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

import { CHANNEL_STATUS } from '../constants'
import type { Channel } from '../types'
import {
  extractChannelHost,
  getChannelAutoDisableInfo,
  groupChannelsByTag,
} from './channel-groups'

function makeChannel(overrides: Partial<Channel>): Channel {
  return {
    id: 1,
    type: 1,
    key: '',
    status: CHANNEL_STATUS.ENABLED,
    name: 'channel',
    created_time: 0,
    test_time: 0,
    response_time: 0,
    other: '',
    balance: 0,
    balance_updated_time: 0,
    models: '',
    group: 'default',
    used_quota: 0,
    other_info: '',
    remark: '',
    max_input_tokens: 0,
    channel_info: {
      is_multi_key: false,
      multi_key_size: 0,
      multi_key_polling_index: 0,
      multi_key_mode: 'random',
    },
    settings: '{}',
    ...overrides,
  }
}

test('groupChannelsByTag groups named tags and puts untagged channels into a single last group', () => {
  const groups = groupChannelsByTag([
    makeChannel({
      id: 1,
      name: 'untagged-null',
      tag: null,
      models: 'gpt-4o',
      group: 'default',
      used_quota: 500,
    }),
    makeChannel({
      id: 2,
      name: 'claude-1',
      tag: 'claude',
      models: 'claude-sonnet,claude-opus',
      group: 'vip,default',
      used_quota: 1000,
      status: CHANNEL_STATUS.ENABLED,
    }),
    makeChannel({
      id: 3,
      name: 'claude-2',
      tag: ' claude ',
      models: 'claude-sonnet,claude-haiku',
      group: 'pro',
      used_quota: 2500,
      status: CHANNEL_STATUS.AUTO_DISABLED,
    }),
    makeChannel({
      id: 4,
      name: 'untagged-spaces',
      tag: '   ',
      models: 'gemini-2.5',
      group: 'eco',
      used_quota: 700,
      status: CHANNEL_STATUS.MANUAL_DISABLED,
    }),
  ])

  assert.equal(groups.length, 2)

  assert.equal(groups[0].key, 'claude')
  assert.equal(groups[0].tag, 'claude')
  assert.equal(groups[0].isUntagged, false)
  assert.equal(groups[0].enabledCount, 1)
  assert.equal(groups[0].disabledCount, 1)
  assert.equal(groups[0].autoDisabledCount, 1)
  assert.deepEqual(groups[0].groups, ['default', 'pro', 'vip'])
  assert.equal(groups[0].modelCount, 3)
  assert.equal(groups[0].usedQuota, 3500)
  assert.deepEqual(
    groups[0].channels.map((c) => c.id),
    [2, 3]
  )

  assert.equal(groups[1].key, '')
  assert.equal(groups[1].tag, null)
  assert.equal(groups[1].isUntagged, true)
  assert.equal(groups[1].enabledCount, 1)
  assert.equal(groups[1].disabledCount, 1)
  assert.equal(groups[1].autoDisabledCount, 0)
  assert.deepEqual(groups[1].groups, ['default', 'eco'])
  assert.equal(groups[1].modelCount, 2)
  assert.equal(groups[1].usedQuota, 1200)
  assert.deepEqual(
    groups[1].channels.map((c) => c.id),
    [1, 4]
  )
})

test('extractChannelHost parses hostname and port cleanly', () => {
  assert.equal(
    extractChannelHost('https://api.anthropic.com/v1/messages'),
    'api.anthropic.com'
  )
  assert.equal(extractChannelHost('http://127.0.0.1:8080/v1'), '127.0.0.1:8080')
  assert.equal(
    extractChannelHost('relay.example.com/openai'),
    'relay.example.com'
  )
  assert.equal(extractChannelHost(''), null)
  assert.equal(extractChannelHost(null), null)
})

test('getChannelAutoDisableInfo parses status_reason and status_time safely', () => {
  assert.deepEqual(
    getChannelAutoDisableInfo(
      JSON.stringify({ status_reason: 'quota exceeded', status_time: 1700 })
    ),
    { reason: 'quota exceeded', time: 1700 }
  )
  assert.equal(getChannelAutoDisableInfo('invalid json'), null)
  assert.equal(getChannelAutoDisableInfo(''), null)
})
