import http from 'node:http'
import { mkdirSync, createReadStream } from 'node:fs'
import { realpath, stat } from 'node:fs/promises'
import { resolve, extname, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createSecurity } from './security.mjs'
import { openStore, HttpError } from './store.mjs'

process.umask(0o077)
const auth = createSecurity()
const production = process.env.NODE_ENV === 'production'
const ordersEnabled = process.env.ORDERS_ENABLED === 'true'
if (production && ordersEnabled && !process.env.ADMIN_PASSWORD_HASH) throw new Error('Production checkout requires ADMIN_PASSWORD_HASH')
const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const data = resolve(process.env.DATA_DIR || './data')
if ((data + sep).startsWith(dist)) throw new Error('DATA_DIR must be outside dist')
mkdirSync(data, {recursive:true, mode:0o700})
const seedDemo = process.env.SEED_DEMO_DATA === undefined ? !production : process.env.SEED_DEMO_DATA === 'true'
const store = openStore(resolve(data, 'gallery.sqlite'), {seedDemo})
const MAX_BYTES = 16384

async function readBody(req, max) {
  if (Number(req.headers['content-length']) > max) throw new HttpError(413, 'body_too_large')
  const chunks = []
  let length = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    length += chunk.length
    if (length > max) throw new HttpError(413, 'body_too_large')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}
async function readJson(req) {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new HttpError(415, 'content_type')
  }
  const bytes = await readBody(req, MAX_BYTES)
  try {
    const body = JSON.parse(new TextDecoder('utf-8', { fatal:true }).decode(bytes))
    if (body && typeof body === 'object' && !Array.isArray(body)) return body
  } catch { /* malformed input */ }
  throw new HttpError(400, 'invalid_input')
}

function send(res, status, body) {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'})
  res.end(JSON.stringify(body))
}

const types = new Map(Object.entries({
  '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8',
  '.css':'text/css; charset=utf-8', '.webp':'image/webp', '.png':'image/png',
  '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.svg':'image/svg+xml', '.ico':'image/x-icon',
  '.woff2':'font/woff2', '.txt':'text/plain', '.webmanifest':'application/manifest+json'
}))
async function serve(req,res,path) {
  if (!['GET','HEAD'].includes(req.method)) throw new HttpError(405,'method_not_allowed')
  const name = ['/', '/admin', '/admin/'].includes(path) ? '/index.html' : path
  const type = types.get(extname(name))
  if (!type || !/^\/[A-Za-z0-9_-][A-Za-z0-9._/-]*$/.test(name) || name.includes('/.')) {
    throw new HttpError(404,'not_found')
  }
  const file = await realpath(resolve(dist, '.' + name))
  if (!file.startsWith(dist)) throw new HttpError(404,'not_found')
  const info = await stat(file)
  if (!info.isFile()) throw new HttpError(404,'not_found')
  res.writeHead(200, {
    'Content-Type':type, 'Content-Length':info.size,
    'Cache-Control':name.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache'
  })
  if (req.method === 'HEAD') return res.end()
  createReadStream(file).on('error', () => res.destroy()).pipe(res)
}

async function readImage(req) {
  const type = req.headers['content-type']
  if (!['image/jpeg','image/png','image/webp'].includes(type)) throw new HttpError(415,'image_type')
  const bytes = await readBody(req,5*1024*1024)
  const hex = bytes.subarray(0,8).toString('hex')
  const valid = bytes.length >= 24 && (
    type === 'image/png' ? hex === '89504e470d0a1a0a' && bytes.subarray(12,16).toString() === 'IHDR' :
    type === 'image/jpeg' ? hex.startsWith('ffd8ff') && bytes.subarray(-2).toString('hex') === 'ffd9' :
    hex.startsWith('52494646') && bytes.subarray(8,12).toString() === 'WEBP' && bytes.readUInt32LE(4) + 8 === bytes.length
  )
  if (!valid) throw new HttpError(415,'image_type')
  return {type,bytes}
}
function serveImage(res,media,head) {
  if (!media) throw new HttpError(404,'not_found')
  res.writeHead(200, {
    'Content-Type':media.type, 'Content-Length':media.bytes.byteLength, 'Cache-Control':'no-store',
    'X-Content-Type-Options':'nosniff', 'Content-Security-Policy':"default-src 'none'; sandbox"
  })
  res.end(head ? undefined : media.bytes)
}

async function route(req,res) {
  auth.headers(req,res)
  const path = req.url.split('?')[0]
  const method = req.method
  if (await auth.handle(req,res,path,readJson)) return
  if (path === '/api/health' && method === 'GET') return send(res,200,store.health())
  if (path === '/api/catalog' && method === 'GET') return send(res,200,{ ...store.catalog(), ordersEnabled })
  if (path === '/api/orders' && method === 'POST') {
    if (!ordersEnabled) throw new HttpError(503,'orders_disabled')
    const { order } = store.place(await readJson(req),req.headers['idempotency-key'])
    const { number, lang, createdAt, shipping, payment, items, total, currency } = order
    return send(res,201,{order:{number, lang, createdAt, shipping, payment, items, total, currency, status:'pending'}})
  }
  if (path === '/api/admin/artworks' && method === 'GET') return send(res,200,store.catalog(true))
  if (path === '/api/admin/orders' && method === 'GET') return send(res,200,store.orders())
  if (path === '/api/admin/artists' && method === 'POST') return send(res,201,store.createArtist(await readJson(req)))
  if (path === '/api/admin/artworks' && method === 'POST') return send(res,201,store.createWork(await readJson(req)))
  const image = /^\/api\/admin\/artworks\/([a-z0-9-]+)\/image$/.exec(path)
  if (image && method === 'PUT') {
    const {type,bytes} = await readImage(req)
    return send(res,200,store.setMedia(image[1],type,bytes,{
      ratio:req.headers['x-image-ratio'] === undefined ? undefined : Number(req.headers['x-image-ratio']),
      version:req.headers['x-artwork-version'] === undefined ? undefined : Number(req.headers['x-artwork-version'])
    }))
  }
  if (image && method === 'GET') return serveImage(res,store.getMedia(image[1],true),false)
  const media = /^\/api\/media\/([a-z0-9-]+)$/.exec(path)
  if (media && ['GET','HEAD'].includes(method)) return serveImage(res,store.getMedia(media[1]),method === 'HEAD')
  const match = /^\/api\/admin\/(artworks|orders)\/([a-z0-9-]+)$/.exec(path)
  if (match && method === 'PATCH') {
    const patch = await readJson(req)
    return send(res,200,match[1] === 'orders' ? store.updateOrder(match[2], patch) : store.updateWork(match[2],patch))
  }
  if (path.startsWith('/api/')) throw new HttpError(404,'not_found')
  return serve(req,res,path)
}

const server = http.createServer({requestTimeout:30000,headersTimeout:10000}, (req,res) => {
  route(req,res).catch(err => {
    if (res.headersSent) return res.destroy()
    if (err instanceof HttpError) {
      if (err.status === 413) res.setHeader('Connection','close')
      return send(res,err.status,{error:err.message, code:err.message})
    }
    if (['ENOENT','ENOTDIR'].includes(err.code)) return send(res,404,{error:'not_found'})
    console.error('Gallery request failed:', err.code || err.name)
    send(res,500,{error:'internal_error'})
  })
})
const host = process.env.HOST || '127.0.0.1'
server.listen(Number(process.env.PORT ?? 3000), host, () => {
  console.log('Gallery listening on http://' + host + ':' + server.address().port)
})
for (const signal of ['SIGINT','SIGTERM']) process.once(signal, () => {
  server.close(() => store.close())
})
