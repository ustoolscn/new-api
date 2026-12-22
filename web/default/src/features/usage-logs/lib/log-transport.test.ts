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

import { getLogTransport } from './format'

const t = (key: string) => key

test('only administrators see how a Messages turn reached the upstream', () => {
  for (const mode of ['create', 'continue', 'bridge'] as const) {
    const other = { admin_info: { claude_thread_mode: mode } }
    assert.equal(getLogTransport(other, false, t), null)
    assert.equal(getLogTransport(other, true, t)?.badge, mode)
  }
  assert.equal(getLogTransport(null, true, t), null)
})

test('WebSocket logs still show WS without exposing the upstream mode', () => {
  const other = { ws: true, admin_info: { responses_ws_mode: 'http_bridge' } }
  assert.deepEqual(getLogTransport(other, false, t), {
    badge: 'WS',
    label: 'WebSocket',
  })
  assert.equal(getLogTransport(other, true, t)?.label, 'WebSocket HTTP Bridge')
})
