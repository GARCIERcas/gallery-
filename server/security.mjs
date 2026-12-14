import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { isIP } from 'node:net'
import { promisify } from 'node:util'

const derive = promisify(scrypt)
const kdf = { N: 2 ** 17, r: 8, p: 1, maxmem: 160 * 1024 ** 2 }
const prefix = 'scrypt-v1'
const random = () => randomBytes(32).toString('base64url')
const digest = value => createHash('sha256').update(value).digest('hex')
const minute = 60_000
const validPassword = p => typeof p === 'string' && p.length >= 16 && p.length <= 256

export async function hashPassword(password) {
  if (!validPassword(password)) throw new Error('Use a password of 16–256 characters.')
  const salt = randomBytes(16)
  const key = await derive(password, salt, 64, kdf)
  return [prefix, salt.toString('base64url'), key.toString('base64url')].join(':')
}

function parseHash(hash) {
  if (!hash) return null
  const [version, salt, key, ...extra] = hash.split(':')
  if (version !== prefix || extra.length || !/^[A-Za-z0-9_-]{22}$/.test(salt || '') ||
      !/^[A-Za-z0-9_-]{86}$/.test(key || '')) throw new Error('Invalid ADMIN_PASSWORD_HASH; run scripts/hash-password.mjs.')
  return { salt: Buffer.from(salt, 'base64url'), key: Buffer.from(key, 'base64url') }
}

function send(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(data))
  return true
}

function clientIp(req, trusted) {
  const ip = req.headers['x-forwarded-for']?.trim()
  return trusted && ip && isIP(ip) ? ip : req.socket.remoteAddress || 'unknown'
}

// Bound memory and fail closed when all available buckets are active.
function limiter(max, duration) {
  const buckets = new Map()
  return (key, now) => {
    let bucket = buckets.get(key)
    if (!bucket || now >= bucket.until) {
      if (buckets.size >= 4096) {
        for (const [k, item] of buckets) if (now >= item.until) buckets.delete(k)
        if (buckets.size >= 4096) return 60
      }
      bucket = { count: 0, until: now + duration }
      buckets.set(key, bucket)
    }
    return ++bucket.count > max ? Math.ceil((bucket.until - now) / 1000) : 0
  }
}

function checkOrigin(value, production) {
  if (!value && !production) return null
  if (!value) throw new Error('PUBLIC_ORIGIN is required in production.')
  const url = new URL(value)
  if (url.pathname !== '/' || url.search || url.hash || url.username || url.password ||
      (url.protocol !== 'https:' && (production || url.protocol !== 'http:'))) {
    throw new Error('Set PUBLIC_ORIGIN to an HTTPS origin without a path.')
  }
  return url.origin
}

export function createSecurity({
  publicOrigin = process.env.PUBLIC_ORIGIN,
  passwordHash = process.env.ADMIN_PASSWORD_HASH,
  production = process.env.NODE_ENV === 'production',
  trustProxy = process.env.TRUST_PROXY === '1',
  clock = Date.now
} = {}) {
  const origin = checkOrigin(publicOrigin, production)
  const secure = origin?.startsWith('https:') || false
  const credentials = parseHash(passwordHash)
  const sessions = new Map()
  const loginRate = limiter(8, 15 * minute)
  const globalLoginRate = limiter(60, 15 * minute)
  const orderRate = limiter(12, 10 * minute)
  const cookieName = secure ? '__Host-gallery_admin' : 'gallery_admin'
  const cookie = (value, age) => cookieName + '=' + value + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + age + (secure ? '; Secure' : '')
  let deriving = false

  function headers(req, res) {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
    res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=(), payment=()')
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader('Content-Security-Policy', [
      "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:", "font-src 'self'", "connect-src 'self'", "object-src 'none'",
      "base-uri 'none'", "frame-ancestors 'none'", "form-action 'self'"
    ].join('; '))
    if (secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000')
    if (/^\/(?:api|admin)(?:[/?]|$)/.test(req.url)) res.setHeader('Cache-Control', 'no-store')
  }

  function sameOrigin(req) {
    const host = req.headers.host
    const local = /^(127\.0\.0\.1|localhost|\[::1\])(:[0-9]{1,5})?$/.test(host || '')
    const expected = origin || (local && 'http://' + host)
    return Boolean(expected && req.headers.origin === expected)
  }

  async function handle(req, res, path, readJson) {
    const method = req.method
    const admin = path === '/api/admin' || path.startsWith('/api/admin/')
    const order = path === '/api/orders' && method === 'POST'
    if (!admin && !order) return false
    res.setHeader('Cache-Control', 'no-store')
    const fail = (status, code, error) => send(res, status, { code, error })
    const throttle = sec => {
      res.setHeader('Retry-After', String(sec))
      return fail(429, 'rate_limited', 'Too many requests. Please try again later.')
    }
    const now = clock()
    const ip = clientIp(req, trustProxy)
    const write = !['GET', 'HEAD', 'OPTIONS'].includes(method)
    if (write && !sameOrigin(req)) return fail(403, 'origin', 'Request origin not accepted.')
    if (order) {
      const delay = orderRate(ip, now)
      return delay ? throttle(delay) : false
    }

    // Only opaque identifiers leave the process. Restarting the instance revokes all sessions.
    const raw = req.headers.cookie?.split(';').map(c => c.trim()).find(c => c.startsWith(cookieName + '='))?.slice(cookieName.length + 1)
    const id = raw && digest(raw)
    for (const [key, s] of sessions) {
      if (now >= s.expires || now >= s.last + 30 * minute) sessions.delete(key)
    }
    const session = sessions.get(id)
    const state = s => ({ authenticated: Boolean(s), configured: Boolean(credentials), csrfToken: s?.csrfToken || null })
    if (path === '/api/admin/session' && method === 'GET') return send(res, 200, state(session))
    if (path === '/api/admin/login' && method === 'POST') {
      if (!credentials) return fail(503, 'unconfigured', 'Admin access has not been configured.')
      const delay = loginRate(ip, now) || globalLoginRate('all', now)
      if (delay || deriving) return throttle(delay || 1)
      if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
        return fail(415, 'content_type', 'JSON required.')
      }
      const password = (await readJson(req))?.password
      if (!validPassword(password)) return fail(401, 'credentials', 'Invalid credentials.')
      // Avoid simultaneous high-memory scrypt jobs, including requests awaiting their body.
      if (deriving) return throttle(1)
      deriving = true
      try {
        const key = await derive(password, credentials.salt, 64, kdf)
        if (!timingSafeEqual(key, credentials.key)) return fail(401, 'credentials', 'Invalid credentials.')
      } finally {
        deriving = false
      }
      sessions.delete(id)
      if (sessions.size >= 16) sessions.delete(sessions.keys().next().value)
      const token = random()
      const next = { csrfToken: random(), last: now, expires: now + 480 * minute }
      sessions.set(digest(token), next)
      res.setHeader('Set-Cookie', cookie(token, 28800))
      return send(res, 200, state(next))
    }
    if (!session) return fail(401, 'unauthorized', 'Sign in to continue.')
    if (write && req.headers['x-csrf-token'] !== session.csrfToken) {
      return fail(403, 'csrf', 'Refresh the page and try again.')
    }
    if (path === '/api/admin/logout' && method === 'POST') {
      sessions.delete(id)
      res.setHeader('Set-Cookie', cookie('', 0))
      return send(res, 200, state(null))
    }
    session.last = now
    return false
  }

  return { headers, handle }
}
