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

import { useAuthStore } from './auth-store'

test('dashboard and log view choice survives a profile refresh only for the same account', () => {
  const { getState } = useAuthStore
  const { auth, setUsageScope } = getState()
  const account = { id: 71, username: 'first', role: 10 }
  try {
    auth.setUser(account)
    assert.equal(getState().usageScope, 'all')
    setUsageScope('self')
    auth.setUser({ ...account, display_name: 'updated' })
    assert.equal(getState().usageScope, 'self')
    auth.setUser({ ...account, id: 72, username: 'second' })
    assert.equal(getState().usageScope, 'all')
    setUsageScope('self')
    auth.reset()
    assert.equal(getState().usageScope, 'all')
    assert.equal(getState().auth.user, null)
  } finally {
    auth.reset()
  }
})
