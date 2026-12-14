import { DatabaseSync } from 'node:sqlite'
import { createHash, randomUUID } from 'node:crypto'
import { artists, artworks } from '../src/artworks.js'

export class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}
function check(condition, status = 400, code = 'invalid_input') {
  if (!condition) throw new HttpError(status, code)
}
function clean(value, max, optional = false) {
  if (optional && value === undefined) return ''
  check(typeof value === 'string' && value.length <= max && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value))
  check(optional || value.trim())
  return value.trim()
}
function object(v) {
  check(v && typeof v === 'object' && !Array.isArray(v))
  return v
}
const transitions = {
  pending: ['confirmed', 'cancelled'],
  confirmed: ['shipped', 'completed', 'cancelled'],
  shipped: ['completed'],
  completed: [], cancelled: []
}

export function openStore(filename, {seedDemo = true} = {}) {
  const db = new DatabaseSync(filename)
  db.exec(`
    PRAGMA busy_timeout=5000;
    PRAGMA journal_mode=WAL;
    PRAGMA synchronous=FULL;
    PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS orders (
      number TEXT PRIMARY KEY, body TEXT NOT NULL, request_key TEXT UNIQUE, digest TEXT
    ) STRICT;
    CREATE TABLE IF NOT EXISTS artist (id TEXT PRIMARY KEY, body TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS inventory (
      id TEXT PRIMARY KEY, body TEXT NOT NULL, owner TEXT REFERENCES orders(number),
      version INTEGER NOT NULL DEFAULT 1
    ) STRICT;
    CREATE TABLE IF NOT EXISTS media (id TEXT PRIMARY KEY REFERENCES inventory(id), type TEXT NOT NULL, bytes BLOB NOT NULL) STRICT;
  `)
  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  const seed = db.prepare('INSERT OR IGNORE INTO inventory(id,body) VALUES(?,?)')
  if (seedDemo) transaction(() => {
    for (const work of artworks) seed.run(work.id, JSON.stringify({ ...work, hidden: false }))
  })

  const getWork = db.prepare('SELECT * FROM inventory WHERE id=?')
  const getOrder = db.prepare('SELECT body FROM orders WHERE number=?')
  function adminWork(row) {
    return { ...JSON.parse(row.body), reserved: !!row.owner, version: row.version }
  }
  function artistMap() {
    return Object.fromEntries([...(seedDemo ? Object.entries(artists) : Object.entries(artists).filter(([id]) => db.prepare("SELECT 1 FROM inventory WHERE json_extract(body, '$.artist') = ? LIMIT 1").get(id))), ...db.prepare('SELECT * FROM artist').all().map(row => [row.id,JSON.parse(row.body)])])
  }
  function slug(id) {
    check(typeof id === 'string' && /^[a-z0-9][a-z0-9-]{0,69}$/.test(id))
    return id
  }
  function dates(y) {
    check(Number.isInteger(y) && y >= 1 && y <= new Date().getUTCFullYear()+1)
    return y
  }
  function bilingual(v) { return {en:clean(object(v).en,200), fr:clean(v.fr,200)} }
  function createArtist(input) {
    const id = slug(input.id)
    const artist = { name:clean(input.name,150), born:dates(input.born), country:bilingual(input.country) }
    return transaction(() => {
      check(!Object.hasOwn(artistMap(),id),409,'duplicate_id')
      db.prepare('INSERT INTO artist VALUES (?,?)').run(id,JSON.stringify(artist))
      return {artist:{id,...artist}}
    })
  }
  function createWork(input) {
    const {ratio,price} = input
    check(typeof ratio === 'number' && ratio >= .15 && ratio <= 8 && Number.isInteger(price) && price >= 1 && price <= 100000000)
    const work = {id:slug(input.id), artist:slug(input.artist), title:bilingual(input.title), medium:bilingual(input.medium),
      size:clean(input.size,120), year:dates(input.year), ratio,price,hidden:true,sold:false, needsImage:true}
    return transaction(() => {
      check(Object.hasOwn(artistMap(),work.artist),400,'unknown_artist')
      check(!getWork.get(work.id),409,'duplicate_id')
      seed.run(work.id,JSON.stringify(work))
      return {artwork:adminWork(getWork.get(work.id))}
    })
  }
  function setMedia(id,type,bytes,{ ratio, version } = {}) {
    return transaction(() => {
      const row = getWork.get(id)
      check(row,404,'not_found')
      check(!row.owner,409,'reserved')
      const work = JSON.parse(row.body)
      if (version !== undefined) check(version === row.version,409,'stale_version')
      if (ratio !== undefined) {
        check(typeof ratio === 'number' && ratio >= .15 && ratio <= 8)
        work.ratio = ratio
      }
      db.prepare('INSERT INTO media VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET type=excluded.type, bytes=excluded.bytes').run(id,type,bytes)
      work.imageUrl = '/api/media/' + id + '?v=' + (row.version+1)
      delete work.needsImage
      db.prepare('UPDATE inventory SET body=?, version=version+1 WHERE id=?').run(JSON.stringify(work),id)
      return {artwork:adminWork(getWork.get(id))}
    })
  }
  function getMedia(id, admin = false) {
    const row = getWork.get(id)
    if (!row || (!admin && JSON.parse(row.body).hidden)) return null
    return db.prepare('SELECT type,bytes FROM media WHERE id=?').get(id)
  }
  function catalog(admin = false) {
    const rows = db.prepare('SELECT * FROM inventory ORDER BY rowid').all()
    const artists = artistMap()
    if (admin) return { artists, artworks: rows.map(adminWork) }
    const artworks = rows.flatMap(row => {
      const { hidden, ...work } = JSON.parse(row.body)
      return hidden ? [] : [{ ...work, sold: work.sold || !!row.owner, reserved: !!row.owner }]
    })
    return { artists: Object.fromEntries([...new Set(artworks.map(a => a.artist))].map(id => [id, artists[id]])), artworks }
  }
  function updateWork(id, patch) {
    return transaction(() => {
      const row = getWork.get(id)
      check(row, 404, 'not_found')
      check(!row.owner, 409, 'reserved')
      const work = JSON.parse(row.body)
      check(Object.keys(patch).some(k => k !== 'version'))
      for (const [k,v] of Object.entries(patch)) {
        if (k === 'version') {
          check(v === row.version, 409, 'stale_version')
          continue
        }
        if (k === 'year') check(Number.isInteger(v) && v >= 1 && v <= new Date().getUTCFullYear()+1)
        else if (k === 'ratio') check(typeof v === 'number' && v >= .15 && v <= 8)
        else if (k === 'price') check(Number.isInteger(v) && v >= 1 && v <= 100000000)
        else if (k === 'hidden' || k === 'sold') check(typeof v === 'boolean')
        else if (k === 'size') { work.size = clean(v, 120); continue }
        else if (k === 'title' || k === 'medium') {
          work[k] = { en: clean(object(v).en, 200), fr: clean(v.fr, 200) }
          continue
        } else check(false)
        if (k === 'hidden' && !v) check(!work.needsImage,409,'image_required')
        work[k] = v
      }
      db.prepare('UPDATE inventory SET body=?, version=version+1 WHERE id=?').run(JSON.stringify(work),id)
      return { artwork: adminWork(getWork.get(id)) }
    })
  }
  function place(input, key) {
    const { items: ids, shipping, payment, lang, total } = input
    check(Array.isArray(ids) && ids.length && ids.length <= 30 && new Set(ids).size === ids.length)
    check(ids.every(id => typeof id === 'string' && /^[a-z0-9-]{1,100}$/.test(id)))
    check(input.consent === true && ['en','fr'].includes(lang))
    check(['pickup','courier'].includes(shipping) && ['transfer','card'].includes(payment))
    check(Number.isSafeInteger(total) && total > 0)
    const c = object(input.customer)
    const customer = { name: clean(c.name, 150), email: clean(c.email, 254), phone: clean(c.phone, 40) }
    check(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email))
    check(/^[0-9 +()-]+$/.test(customer.phone) && customer.phone.replace(/\D/g,'').length >= 6)
    const address = shipping === 'pickup' ? '' : clean(input.address, 600)
    const comment = clean(input.comment, 2000, true)
    const details = { lang, customer, shipping, payment, address, comment, total }
    if (key !== undefined) check(typeof key === 'string' && /^[a-zA-Z0-9_-]{16,128}$/.test(key))
    const digest = createHash('sha256').update(JSON.stringify([details, ids])).digest('hex')
    return transaction(() => {
      if (key) {
        const previous = db.prepare('SELECT body,digest FROM orders WHERE request_key=?').get(key)
        if (previous) {
          check(digest === previous.digest, 409, 'idempotency_conflict')
          return { order: JSON.parse(previous.body) }
        }
      }
      const items = ids.map(id => {
        const row = getWork.get(id)
        check(row && !row.owner, 409, 'unavailable')
        const work = JSON.parse(row.body)
        check(!work.sold && !work.hidden, 409, 'unavailable')
        return { id, artist: artistMap()[work.artist].name, title: work.title.en,
          year: work.year, size: work.size, price: work.price }
      })
      const amount = items.reduce((sum, item) => sum + item.price, 0)
      check(total === amount, 409, 'price_changed')
      const number = randomUUID()
      const order = { ...details, items, number, total: amount, currency: 'EUR',
        createdAt: new Date().toISOString(), status: 'pending' }
      db.prepare('INSERT INTO orders VALUES(?,?,?,?)').run(number,JSON.stringify(order),key ?? null,digest)
      const reserve = db.prepare('UPDATE inventory SET owner=?, version=version+1 WHERE id=?')
      for (const id of ids) reserve.run(number,id)
      return { order }
    })
  }
  function updateOrder(number, { status }) {
    return transaction(() => {
      const row = getOrder.get(number)
      check(row,404,'not_found')
      const order = JSON.parse(row.body)
      check(transitions[order.status].includes(status),409,'invalid_transition')
      order.status = status
      order.updatedAt = new Date().toISOString()
      db.prepare('UPDATE orders SET body=? WHERE number=?').run(JSON.stringify(order),number)
      if (status === 'completed' || status === 'cancelled') {
        const release = db.prepare('UPDATE inventory SET body=?, owner=NULL, version=version+1 WHERE id=? AND owner=?')
        for (const { id } of order.items) {
          const work = JSON.parse(getWork.get(id).body)
          work.sold = status === 'completed'
          check(release.run(JSON.stringify(work),id,number).changes === 1,409,'reservation_conflict')
        }
      }
      return { order }
    })
  }
  function orders() {
    return { orders: db.prepare('SELECT body FROM orders ORDER BY rowid DESC').all().map(row => JSON.parse(row.body)) }
  }
  return { catalog, createArtist, createWork, getMedia, setMedia, updateWork, place, orders, updateOrder, close: () => db.close(),
    health: () => ({ ok: db.prepare('SELECT 1 AS ok').get()?.ok === 1 }) }
}
