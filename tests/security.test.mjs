import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createSecurity, hashPassword } from '../server/security.mjs'

async function fixture(t, options = {}) {
  const security = createSecurity({ publicOrigin: '', passwordHash: '', production: false, ...options })
  const server = createServer(async (req, res) => {
    security.headers(req, res)
    const readJson = async req => {
      let body = ''
      for await (const chunk of req) body += chunk
      return JSON.parse(body)
    }
    if (!await security.handle(req, res, req.url, readJson)) res.writeHead(204).end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const base = 'http://127.0.0.1:' + server.address().port
  return (path, method = 'GET', body, headers = {}) => fetch(base + path, {
    method,
    body: body && JSON.stringify(body),
    headers: { origin: options.publicOrigin || base, 'content-type': 'application/json', ...headers }
  })
}

test('admin stays disabled until the owner configures a valid password hash', async t => {
  const request = await fixture(t)
  const session = await request('/api/admin/session')
  assert.deepEqual(await session.json(), { authenticated: false, csrfToken: null, configured: false })
  assert.equal(session.headers.get('cache-control'), 'no-store')
  assert.equal((await request('/api/admin/orders')).status, 401)
  assert.equal((await request('/api/admin/login', 'POST', {})).status, 503)
  assert.throws(() => createSecurity({ passwordHash: 'invalid', publicOrigin: '', production: false }), /ADMIN_PASSWORD_HASH/)
  await assert.rejects(hashPassword('short'), /16/)
})

test('production requires a canonical HTTPS origin', () => {
  for (const publicOrigin of ['', 'http://gallery.example', 'https://gallery.example/path']) {
    assert.throws(() => createSecurity({ production: true, publicOrigin }), /PUBLIC_ORIGIN/)
  }
})

test('authenticated session, protected mutation, logout and idle expiration', async t => {
  const password = randomBytes(24).toString('base64url')
  let now = Date.now()
  const request = await fixture(t, {
    passwordHash: await hashPassword(password),
    publicOrigin: 'https://gallery.example', production: true, clock: () => now
  })
  async function login() {
    const response = await request('/api/admin/login', 'POST', { password })
    assert.equal(response.status, 200)
    const cookie = response.headers.get('set-cookie')
    assert.match(cookie, /^__Host-gallery_admin=/)
    for (const attr of ['Secure', 'HttpOnly', 'SameSite=Strict', 'Path=/']) assert.ok(cookie.includes(attr))
    const { authenticated, csrfToken } = await response.json()
    assert.equal(authenticated, true)
    assert.ok(csrfToken)
    return { cookie: cookie.split(';')[0], 'x-csrf-token': csrfToken }
  }
  const headers = await login()
  const read = () => request('/api/admin/orders', 'GET', null, headers)
  assert.equal((await read()).status, 204)
  assert.equal((await request('/api/admin/orders', 'PATCH', {}, { cookie: headers.cookie })).status, 403)
  assert.equal((await request('/api/admin/orders', 'PATCH', {}, headers)).status, 204)
  const logout = await request('/api/admin/logout', 'POST', {}, headers)
  assert.match(logout.headers.get('set-cookie'), /Max-Age=0/)
  assert.equal((await read()).status, 401)
  const next = await login()
  now += 30 * 60_000
  assert.equal((await request('/api/admin/orders', 'GET', null, next)).status, 401)
})

test('public order endpoint enforces origin and throttles per interval', async t => {
  let now = Date.now()
  const request = await fixture(t, { clock: () => now })
  const order = headers => request('/api/orders', 'POST', {}, headers)
  assert.equal((await order({ origin: 'https://other.example' })).status, 403)
  for (let i = 0; i < 12; i++) assert.equal((await order()).status, 204)
  const limited = await order()
  assert.equal(limited.status, 429)
  assert.equal(limited.headers.get('retry-after'), '600')
  now += 600_000
  assert.equal((await order()).status, 204)
  const page = await request('/')
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/)
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff')
})
