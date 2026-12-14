import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { hashPassword } from '../server/security.mjs'

// Exercise the real HTTP entry point, with throwaway credentials, no external
// integrations and a different temporary database for every test.
const root = fileURLToPath(new URL('../', import.meta.url))
const password = randomBytes(30).toString('base64url')
const hash = await hashPassword(password)

async function fixture(t, enabled = true, seedDemo = true) {
  const dir = await mkdtemp(join(tmpdir(), 'galerie-test-'))
  let server, origin, cookie, csrf
  async function stop() {
    if (!server || server.exitCode !== null || server.signalCode !== null) return
    const exited = once(server, 'exit')
    server.kill('SIGTERM')
    const timer = setTimeout(() => server.kill('SIGKILL'), 3000)
    try { await exited } finally { clearTimeout(timer) }
  }
  t.after(async () => {
    await stop()
    await rm(dir, { recursive: true, force: true })
  })
  async function start() {
    await stop()
    cookie = csrf = undefined
    server = spawn(process.execPath, ['server/index.mjs'], {
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        NODE_ENV: 'test', HOST: '127.0.0.1', PORT: '0',
        DATA_DIR: dir, ADMIN_PASSWORD_HASH: hash, ORDERS_ENABLED: String(enabled), SEED_DEMO_DATA: String(seedDemo),
      },
    })
    let stdout = '', stderr = ''
    server.stderr.on('data', data => { stderr += data })
    origin = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Server did not start: ' + stderr)), 10000)
      server.once('error', err => { clearTimeout(timer); reject(err) })
      server.once('exit', code => {
        clearTimeout(timer)
        reject(new Error('Server exited (' + code + '): ' + stderr))
      })
      server.stdout.on('data', data => {
        stdout += data
        const url = stdout.match(/http:\/\/127\.0\.0\.1:\d+/)
        if (url) { clearTimeout(timer); resolve(url[0]) }
      })
    })
  }
  async function api(path, { method = 'GET', body, auth = false, token = true, key, status = 200 } = {}) {
    const headers = { Accept: 'application/json' }
    if (method !== 'GET') headers.Origin = origin
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    if (key) headers['Idempotency-Key'] = key
    if (auth) {
      headers.Cookie = cookie
      if (token) headers['X-CSRF-Token'] = csrf
    }
    const response = await fetch(origin + '/api/' + path, {
      method, headers, body: JSON.stringify(body), redirect: 'error',
      signal: AbortSignal.timeout(6000),
    })
    const text = await response.text()
    assert.ok([status].flat().includes(response.status),
      method + ' ' + path + ': expected ' + status + ', got ' + response.status +
      (response.ok ? '' : ' ' + text.slice(0, 200)))
    if (response.status === 204) return
    assert.match(response.headers.get('content-type'), /application\/json/)
    const json = JSON.parse(text)
    if (path === 'admin/login' && response.ok) {
      const set = response.headers.get('set-cookie')
      assert.match(set, /;\s*HttpOnly/i)
      assert.match(set, /;\s*SameSite=(Strict|Lax)/i)
      cookie = set.split(';')[0]
      csrf = json.csrfToken
      assert.ok(csrf)
      assert.equal(json.authenticated, true)
    }
    return json
  }
  await start()
  return {
    api, restart: start,
    media: (path, image) => fetch(origin + path, image ? {
      method: 'PUT', body: image,
      headers: { Cookie: cookie, Origin: origin, 'X-CSRF-Token': csrf, 'Content-Type': 'image/webp' },
    } : {}),
    login: () => api('admin/login', { method: 'POST', body: { password } }),
    catalog: async () => (await api('catalog')).artworks,
    orders: async () => (await api('admin/orders', { auth: true })).orders,
    order: (body, status = 201, key = randomUUID()) => api('orders', { method: 'POST', body, status, key }),
    edit: (path, body, status = 200) => api('admin/' + path, { method: 'PATCH', auth: true, body, status }),
  }
}

function checkout(art) {
  return {
    items: [art.id],
    customer: { name: 'Test Collector', email: 'collector@example.invalid', phone: '+33123456789' },
    shipping: 'pickup', payment: 'transfer', address: '', lang: 'en', comment: '',
    consent: true, total: art.price,
  }
}

test('order intake remains unavailable until enabled', async t => {
  const { catalog, order, login, orders } = await fixture(t, false)
  const art = (await catalog()).find(a => !a.sold)
  await order(checkout(art), 503)
  await login()
  assert.deepEqual(await orders(), [])
})

test('admin reads require a session; writes require CSRF; logout revokes access', async t => {
  const { api, login } = await fixture(t)
  assert.equal((await api('admin/session')).authenticated, false)
  await api('admin/orders', { status: 401 })
  await api('admin/artworks', { status: 401 })
  await login()
  assert.equal((await api('admin/session', { auth: true })).authenticated, true)
  await api('admin/logout', { method: 'POST', body: {}, auth: true, token: false, status: 403 })
  await api('admin/orders', { auth: true })
  await api('admin/logout', { method: 'POST', body: {}, auth: true, status: [200, 204] })
  await api('admin/orders', { auth: true, status: 401 })
})

test('incomplete orders and stale quotes do not create orders or reserve stock', async t => {
  const { catalog, order, orders, login } = await fixture(t)
  const art = (await catalog()).find(a => !a.sold)
  const form = checkout(art)
  await order({ ...form, consent: false }, [400, 422])
  await order({ ...form, shipping: 'courier', address: '' }, [400, 422])
  await order({ ...form, total: art.price + 1 }, 409)
  await login()
  assert.deepEqual(await orders(), [])
  assert.equal((await catalog()).find(a => a.id === art.id).sold, false)
})

test('two buyers of one original cannot both reserve it; cancellation releases it', async t => {
  const { catalog, order, orders, login, edit } = await fixture(t)
  const art = (await catalog()).find(a => !a.sold)
  const responses = await Promise.all(['en', 'fr'].map(lang =>
    order({ ...checkout(art), lang }, [201, 409])))
  assert.equal(responses.filter(r => r.order).length, 1)
  assert.equal(responses.filter(r => r.error).length, 1)
  assert.equal((await catalog()).find(a => a.id === art.id).sold, true)
  await login()
  const pending = await orders()
  assert.equal(pending.length, 1)
  assert.equal(pending[0].status, 'pending')
  await edit('orders/' + pending[0].number, { status: 'cancelled' })
  assert.equal((await catalog()).find(a => a.id === art.id).sold, false)
  await order(checkout(art))
})

test('retry returns the same receipt, order survives restart, completion keeps work sold', async t => {
  const { catalog, order, orders, login, restart, edit } = await fixture(t)
  const art = (await catalog()).find(a => !a.sold)
  const form = { ...checkout(art), lang: 'fr', shipping: 'courier', address: '1 rue du Test, 75001 Paris, France' }
  const key = randomUUID()
  const { order: receipt } = await order(form, 201, key)
  assert.ok(receipt.number)
  for (const field of ['customer', 'address', 'comment']) assert.ok(!(field in receipt))
  assert.equal(receipt.total, art.price)
  assert.equal(receipt.items[0].id, art.id)
  await restart()
  const retry = await order(form, [200, 201], key)
  assert.equal(retry.order.number, receipt.number)
  await order({ ...form, comment: 'Changed request' }, 409, key)
  await login()
  const saved = await orders()
  assert.equal(saved.length, 1)
  assert.equal(saved[0].number, receipt.number)
  assert.equal(saved[0].customer.email, form.customer.email)
  assert.equal(saved[0].address, form.address)
  const path = 'orders/' + receipt.number
  await edit(path, { status: 'completed' }, [400, 409, 422])
  for (const status of ['confirmed', 'shipped', 'completed']) {
    assert.equal((await edit(path, { status })).order.status, status)
  }
  assert.equal((await catalog()).find(a => a.id === art.id).sold, true)
  await order(checkout(art), 409)
})

test('admin edits are reflected in the storefront; hidden works can be restored', async t => {
  const { api, catalog, login, edit, order } = await fixture(t)
  const art = (await catalog()).find(a => !a.sold)
  await login()
  const path = 'artworks/' + art.id
  const price = art.price + 50
  const title = { en: 'Ocean', fr: 'Océan' }
  await edit(path, { price, title })
  const changed = (await catalog()).find(a => a.id === art.id)
  assert.equal(changed.price, price)
  assert.deepEqual(changed.title, title)
  await order(checkout(art), 409)
  await edit(path, { hidden: true })
  assert.ok(!(await catalog()).some(a => a.id === art.id))
  const admin = await api('admin/artworks', { auth: true })
  assert.equal(admin.artworks.find(a => a.id === art.id).hidden, true)
  await edit(path, { hidden: false, sold: true })
  assert.equal((await catalog()).find(a => a.id === art.id).sold, true)
  await order(checkout(changed), 409)
})

test('empty gallery: artist, draft, private image, publish, version conflict and hide', async t => {
  const { api, catalog, login, edit, media, restart } = await fixture(t, true, false)
  assert.deepEqual(await catalog(), [])
  await login()
  const create = (path, body) => api('admin/' + path, { method: 'POST', auth: true, body, status: 201 })
  const { artist } = await create('artists', {
    id: 'artist-test', name: 'Test Artist', born: 1985, country: { en: 'France', fr: 'France' },
  })
  const { artwork } = await create('artworks', {
    id: 'draft-test', artist: artist.id, title: { en: 'Ocean', fr: 'Océan' },
    year: 2020, size: '40 × 50 cm', price: 250, ratio: 1.25, medium: { en: 'Oil', fr: 'Huile' },
  })
  assert.equal(artwork.hidden, true)
  assert.deepEqual(await catalog(), [])
  const path = 'artworks/' + artwork.id
  await edit(path, { hidden: false }, 409)
  const bytes = await readFile(join(root, 'public/art/ochre-silence-s.webp'))
  const upload = await media('/api/admin/' + path + '/image', bytes)
  assert.equal(upload.status, 200)
  const { artwork: draft } = await upload.json()
  assert.match(draft.imageUrl, /^\/api\/media\//)
  assert.equal((await media(draft.imageUrl)).status, 404)
  await edit(path, { hidden: false, version: draft.version })
  await edit(path, { price: 350, version: draft.version }, 409)
  await restart()
  const visible = await catalog()
  assert.equal(visible.length, 1)
  assert.equal(visible[0].price, 250)
  const picture = await media(visible[0].imageUrl)
  assert.equal(picture.headers.get('content-type'), 'image/webp')
  assert.deepEqual(Buffer.from(await picture.arrayBuffer()), bytes)
  await login()
  await edit(path, { hidden: true })
  assert.deepEqual(await catalog(), [])
  assert.equal((await media(draft.imageUrl)).status, 404)
})
