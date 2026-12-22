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

import {
  defaultParseSearch,
  defaultStringifySearch,
} from '@tanstack/react-router'

import {
  channelsSearchSchema,
  legacyGroupDestination,
  routingForChannelGroup,
} from './group-navigation'

test('the old GPT group bookmark and both channel shortcuts open the same routing overview', () => {
  const oldQuery = '?group=%5B%22GPT%E4%BC%98%E8%B4%A8%22%5D'
  const parsed = channelsSearchSchema.parse(defaultParseSearch(oldQuery))
  const target = legacyGroupDestination(parsed, true)
  assert.deepEqual(target, routingForChannelGroup('GPT优质', {}))
  assert.equal(target?.to, '/smart-routing')
  assert.deepEqual(target?.search, { focus: 'GPT优质' })
  assert.equal(legacyGroupDestination({}, true), undefined)
})

test('returning to channels preserves the list without replaying the group redirect', () => {
  const list = {
    page: 3,
    pageSize: 50,
    filter: 'private channel query',
    status: ['enabled'],
    type: ['14'],
    model: 'claude',
  }
  const source = { ...list, group: ['GPT优质'] }
  const destination = routingForChannelGroup('GPT优质', source)
  assert.deepEqual(destination.state.channelList, list)
  assert.deepEqual(destination.search, { focus: 'GPT优质' })
  assert.equal(
    legacyGroupDestination(destination.state.channelList, true),
    undefined
  )
  assert.deepEqual(legacyGroupDestination(source, false), {
    to: '/channels',
    search: list,
  })
})

test('group names round-trip through TanStack search without entering the write-only editor', () => {
  for (const name of [
    'GPT优质',
    'A + B / 50% & #1',
    '123',
    'true',
    'default',
  ]) {
    const { search } = routingForChannelGroup(name, {})
    const parsed = defaultParseSearch(defaultStringifySearch(search))
    assert.deepEqual({ ...parsed }, { focus: name })
  }
})

test('all groups goes to the unfiltered overview and empty legacy filters stay on channels', () => {
  const overview = routingForChannelGroup(undefined, {})
  assert.equal(overview.to, '/smart-routing')
  assert.equal(defaultStringifySearch(overview.search), '')
  for (const group of [[], ['all'], '']) {
    assert.deepEqual(legacyGroupDestination({ group }, true), {
      to: '/channels',
      search: {},
    })
  }
})
