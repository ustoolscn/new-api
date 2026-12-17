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
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
const bootstrap = html.match(
  /<script>([^]*?recoverMissingBundle[^]*?)<\/script>/
)[1]

function browser(status = 404, online = true) {
  class Script {}
  class Link {}
  const events = {}
  const session = new Map()
  const state = { reloads: 0, checks: 0 }
  const window = {
    addEventListener: (name, fn) => {
      events[name] = fn
    },
  }
  const context = {
    window,
    URL,
    HTMLScriptElement: Script,
    HTMLLinkElement: Link,
    navigator: { onLine: online },
    location: {
      href: 'https://example.org/dashboard',
      origin: 'https://example.org',
      reload: () => {
        state.reloads++
      },
    },
    sessionStorage: {
      getItem: (key) => session.get(key) ?? null,
      setItem: (key, value) => session.set(key, value),
    },
    fetch: async (_, options) => {
      assert.equal(options.method, 'HEAD')
      assert.equal(options.cache, 'no-store')
      state.checks++
      return { status }
    },
  }
  const boot = () => runInNewContext(bootstrap, context)
  boot()
  async function fail(path) {
    const target = path.endsWith('.css')
      ? Object.assign(new Link(), { href: path, rel: 'stylesheet' })
      : Object.assign(new Script(), { src: path })
    events.error({ target })
    await new Promise((resolve) => setImmediate(resolve))
  }
  return { state, boot, fail, window }
}

test('retired lazy chunks share one reload with the route error boundary across boots', async () => {
  for (const path of [
    '/static/js/async/8623.92af65d824.js',
    '/static/css/async/2350.52ee201ea7.css',
  ]) {
    const b = browser()
    await b.fail(path)
    assert.equal(b.state.reloads, 1)
    b.window.recoverMissingBundle()
    b.boot()
    await b.fail(path)
    assert.equal(b.state.reloads, 1)
  }
})

test('entry failure recovers without waiting for React or a network probe', async () => {
  const b = browser()
  await b.fail('/static/js/index.abcde12345.js?v=2')
  assert.deepEqual(b.state, { reloads: 1, checks: 0 })
})

test('unrelated errors, transient preloads, and offline tabs do not refresh', async () => {
  const b = browser()
  for (const path of [
    '/api/status',
    '/static/js/async/unversioned.js',
    'https://other.example/static/js/index.abcde12345.js',
  ])
    await b.fail(path)
  assert.deepEqual(b.state, { reloads: 0, checks: 0 })
  for (const tab of [browser(200), browser(500), browser(404, false)]) {
    await tab.fail('/static/js/async/4891.12745840d8.js')
    assert.equal(tab.state.reloads, 0)
  }
})
