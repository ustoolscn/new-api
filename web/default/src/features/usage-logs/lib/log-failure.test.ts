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

import { getFailureInfo } from './log-failure'

const t = (key: string) => key
test('a bare 499 does not identify the client', () => {
  assert.equal(getFailureInfo({ status_code: 499 }, true, t)?.source, 'unknown')
  assert.equal(getFailureInfo({ status_code: 499 }, false, t), null)
  assert.equal(getFailureInfo({ status_code: 200 }, true, t), null)
})
test('only administrators see the observed upstream HTTP status after remapping', () => {
  const log = {
    status_code: 502,
    admin_info: {
      failure: {
        source: 'upstream',
        reason: 'upstream_http',
        upstream_status: 499,
      },
    },
  } as const
  assert.equal(getFailureInfo(log, true, t)?.upstreamStatus, 499)
  assert.equal(getFailureInfo(log, true, t)?.status, 502)
  assert.equal(getFailureInfo(log, false, t), null)
})
