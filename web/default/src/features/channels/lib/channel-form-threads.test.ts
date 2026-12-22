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

import { channelSchema } from '../types'
import { CHANNEL_TYPE_ADVANCED_CUSTOM } from './advanced-custom'
import {
  CHANNEL_FORM_DEFAULT_VALUES,
  transformChannelToFormDefaults,
  transformFormDataToCreatePayload,
  transformFormDataToUpdatePayload,
} from './channel-form'

test('Messages thread settings survive creating and editing a channel', () => {
  for (const type of [14, CHANNEL_TYPE_ADVANCED_CUSTOM]) {
    for (const mode of ['native', 'bridge'] as const) {
      const { channel } = transformFormDataToCreatePayload({
        ...CHANNEL_FORM_DEFAULT_VALUES,
        type,
        claude_message_threads_mode: mode,
        responses_websocket_mode: 'http_bridge',
      })
      const defaults = transformChannelToFormDefaults(
        channelSchema.parse({
          type,
          status: 1,
          setting: channel.setting,
          key: '',
          id: 5,
          name: 'Messages',
          created_time: 0,
          test_time: 0,
          response_time: 0,
          balance_updated_time: 0,
        })
      )
      assert.equal(defaults.claude_message_threads_mode, mode)
      const updated = transformFormDataToUpdatePayload(defaults, 5)
      const settings = JSON.parse(updated.setting ?? '{}')
      assert.equal(settings.claude_message_threads_mode, mode)
      assert.equal(settings.responses_websocket_mode, 'http_bridge')
    }
  }
})

test('auto and unrelated providers keep the default thread behavior', () => {
  for (const type of [1, 14]) {
    const updated = transformFormDataToUpdatePayload(
      {
        ...CHANNEL_FORM_DEFAULT_VALUES,
        type,
        claude_message_threads_mode: type === 14 ? 'auto' : 'native',
      },
      1
    )
    assert.equal(
      JSON.parse(updated.setting ?? '{}').claude_message_threads_mode,
      undefined
    )
  }
})
