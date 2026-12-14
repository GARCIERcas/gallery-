import React, { useEffect, useRef, useState } from 'react'
import { config } from '../config.js'
import { languages, translate } from './labels.js'
import './admin.css'

const transitions = {
  pending: ['confirmed', 'cancelled'],
  confirmed: ['shipped', 'completed', 'cancelled'],
  shipped: ['completed'],
  completed: [],
  cancelled: [],
}

async function request(path, { method = 'GET', token, data, signal, image, ratio, version } = {}) {
  const headers = { Accept: 'application/json' }
  if (image) {
    headers['Content-Type'] = image.type
    headers['X-Image-Ratio'] = String(ratio)
    headers['X-Artwork-Version'] = String(version)
  }
  if (data) headers['Content-Type'] = 'application/json'
  if (token) headers['X-CSRF-Token'] = token
  const response = await fetch('/api/admin/' + path, {
    method, headers, signal, credentials: 'same-origin', cache: 'no-store',
    redirect: 'error', body: image || (data ? JSON.stringify(data) : undefined),
  })
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw Object.assign(new Error('API error'), { status: response.status, code: body?.code })
  }
  if (response.status === 204) return null
  return response.json()
}

function errorKey(error) {
  if (error.code === 'duplicate_id') return 'duplicate'
  if ([413, 415].includes(error.status)) return 'badImage'
  if (error.status === 429) return 'rate'
  if (error.status === 409) return 'stale'
  if ([400, 422].includes(error.status)) return 'invalid'
  return 'failed'
}

function language() {
  const lang = navigator.language.slice(0, 2).toLowerCase()
  return languages.includes(lang) ? lang : 'en'
}

export default function Admin() {
  const [lang, setLang] = useState(language)
  const [token, setToken] = useState(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const channel = useRef(null)
  const t = translate(lang)

  function setSession(session) {
    if (session?.configured === false) return setError('setup')
    if (session?.authenticated && session.csrfToken) {
      setToken(session.csrfToken)
      setError('')
    } else {
      setToken(null)
    }
  }

  async function check(signal) {
    setBusy(true)
    setError('')
    try {
      const session = await request('session', { signal })
      if (!signal?.aborted) setSession(session)
    } catch {
      if (!signal?.aborted) setError('failed')
    } finally {
      if (!signal?.aborted) setBusy(false)
    }
  }

  function expire() {
    setToken(null)
    setError('expired')
  }

  useEffect(() => {
    const controller = new AbortController()
    check(controller.signal)
    if (typeof BroadcastChannel !== 'undefined') {
      channel.current = new BroadcastChannel('gallery-admin')
      channel.current.onmessage = event => {
        if (event.data === 'logout') expire()
      }
    }
    const restore = event => { if (event.persisted) window.location.reload() }
    window.addEventListener('pageshow', restore)
    return () => {
      controller.abort()
      channel.current?.close()
      window.removeEventListener('pageshow', restore)
    }
  }, [])

  useEffect(() => {
    document.title = t('admin') + ' · ' + config.shopName
    document.documentElement.lang = lang
  }, [lang])

  useEffect(() => {
    if (!token) return
    const controller = new AbortController()
    async function verify() {
      if (document.hidden) return
      try {
        const session = await request('session', { signal: controller.signal })
        if (!controller.signal.aborted && session.csrfToken !== token) expire()
      } catch (e) {
        if (e.status === 401 || e.status === 403) expire()
      }
    }
    const timer = setInterval(verify, 60000)
    document.addEventListener('visibilitychange', verify)
    return () => {
      controller.abort()
      clearInterval(timer)
      document.removeEventListener('visibilitychange', verify)
    }
  }, [token])

  async function login(event) {
    event.preventDefault()
    if (busy) return
    const password = new FormData(event.currentTarget).get('password')
    event.currentTarget.reset()
    setBusy(true)
    setError('')
    try {
      const session = await request('login', { method: 'POST', data: { password } })
      if (!session?.authenticated || !session.csrfToken) throw new Error('Invalid session')
      setSession(session)
    } catch (e) {
      setError(e.status === 401 ? 'wrong' : errorKey(e))
    } finally {
      setBusy(false)
    }
  }

  async function logout() {
    setBusy(true)
    setError('')
    try {
      await request('logout', { method: 'POST', token, data: {} })
      setToken(null)
      channel.current?.postMessage('logout')
    } catch (e) {
      if ([401, 403].includes(e.status)) expire()
      else setError(errorKey(e))
    } finally {
      setBusy(false)
    }
  }

  return <main className="adm" lang={lang}>
    <header className="adm-bar">
      <a className="adm-logo" href="/" title={t('gallery')}>{config.shopName}</a>
      <a className="adm-link" href="/">{t('gallery')} ↗</a>
      <select aria-label="Language / Langue / Язык" value={lang} onChange={e => setLang(e.target.value)}>
        {languages.map(l => <option key={l} value={l}>{l.toUpperCase()}</option>)}
      </select>
      {token && <button className="adm-btn" disabled={busy} onClick={logout}>{t('logout')}</button>}
    </header>
    {!token ? <section className="adm-login">
      <h1>{t('admin')}</h1>
      {error && <p className="adm-alert" role="alert">{t(error)}</p>}
      {busy ? <p role="status">{t('wait')}</p> : error === 'setup' || error === 'failed'
        ? <button className="adm-btn" onClick={() => check()}>{t('retry')}</button>
        : <form onSubmit={login}>
          <label>{t('password')}<input type="password" autoComplete="current-password" name="password" required /></label>
          <button className="adm-btn adm-primary">{t('login')} →</button>
        </form>}
    </section> : <>
      {error && <p className="adm-alert" role="alert">{t(error)}</p>}
      <Workspace token={token} expire={expire} lang={lang} t={t} />
    </>}
  </main>
}

function workStatus(work) {
  return work.reserved ? 'reserved' : work.sold ? 'sold' : 'available'
}

function Badge({ status, t }) {
  return <span className={'adm-badge adm-' + status}>{t(status)}</span>
}

function Thumbnail({ art }) {
  if (art.needsImage) return <span aria-hidden="true" className="adm-placeholder" />
  const id = encodeURIComponent(art.id)
  const src = art.imageUrl ? '/api/admin/artworks/' + id + '/image?v=' + art.version : '/art/' + id + '-s.webp'
  return <img alt="" loading="lazy" src={src} />
}

function Workspace({ token, expire, lang, t }) {
  const [section, setSection] = useState('orders')
  const [records, setRecords] = useState(null)
  const [revision, setRevision] = useState(0)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [selected, setSelected] = useState(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const orders = section === 'orders'
  const currency = new Intl.NumberFormat(lang, { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 })
  const price = value => currency.format(value)
  const date = value => new Date(value).toLocaleString(lang, { dateStyle: 'medium', timeStyle: 'short' })
  const title = art => art.title[lang] || art.title.en
  const artist = art => records.artists[art.artist]?.name || art.artist

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    setError('')
    request(orders ? 'orders' : 'artworks', { signal })
      .then(result => {
        if (!Array.isArray(orders ? result.orders : result.artworks)) throw new Error('Invalid response')
        if (!signal.aborted) setRecords(result)
      })
      .catch(e => {
        if (signal.aborted) return
        if ([401, 403].includes(e.status)) expire()
        else setError(errorKey(e))
      })
    return () => controller.abort()
  }, [section, revision])

  function clearFilters() {
    setQuery('')
    setFilter('all')
  }

  function refresh(message = '') {
    setNotice(message)
    setRecords(null)
    setRevision(n => n + 1)
  }

  function switchTo(next) {
    if (next === section) return
    clearFilters()
    setSection(next)
    refresh()
  }

  async function save(data, upload) {
    if (saving) return
    setSaving(true)
    setSaveError('')
    try {
      if (selected === 'artist') {
        await request('artists', { method: 'POST', token, data })
      } else if (orders) {
        await request('orders/' + encodeURIComponent(selected.number), { method: 'PATCH', token, data })
      } else {
        const creating = selected === 'work'
        let art = selected
        if (creating) {
          const result = await request('artworks', { method: 'POST', token, data })
          art = result.artwork
          setRecords(prev => ({ ...prev, artworks: [art, ...prev.artworks] }))
          setSelected(art)
        }
        const path = 'artworks/' + encodeURIComponent(art.id)
        if (upload) {
          const result = await request(path + '/image', {
            method: 'PUT', token, image: upload.file, ratio: upload.ratio, version: art.version,
          })
          art = result.artwork
          setRecords(prev => ({ ...prev, artworks: prev.artworks.map(row => row.id === art.id ? art : row) }))
          setSelected(art)
          if (creating || !data) return
        }
        if (!creating && data) await request(path, { method: 'PATCH', token, data: { ...data, version: art.version } })
      }
      setSelected(null)
      refresh('saved')
    } catch (e) {
      if ([401, 403].includes(e.status)) expire()
      else setSaveError(errorKey(e))
    } finally {
      setSaving(false)
    }
  }

  const items = (orders ? records?.orders : records?.artworks) || []
  const visible = items.filter(item => {
    const status = orders ? item.status : workStatus(item)
    const matches = filter === 'all' || (filter === 'hidden' ? item.hidden : filter === status && (orders || filter !== 'available' || !item.hidden))
    const fields = orders ? [item.number, item.customer.name, item.customer.email]
      : [item.id, artist(item), item.title.en, item.title.fr]
    return matches && fields.join(' ').toLowerCase().includes(query.trim().toLowerCase())
  })
  const search = t(orders ? 'searchOrders' : 'searchWorks')
  const statuses = orders ? Object.keys(transitions) : ['available', 'reserved', 'sold', 'hidden']
  const actions = { save, error: saveError, saving, t, close: () => setSelected(null) }

  return <section className="adm-work">
    <h1>{t('admin')}</h1>
    <div className="adm-tabs">
      {['orders', 'works'].map(key =>
        <button key={key} aria-pressed={section === key} onClick={() => switchTo(key)}>{t(key)}</button>)}
      <button className="adm-link" onClick={() => refresh()} disabled={!records && !error}>{t('refresh')} ↻</button>
    </div>
    <div className="adm-tools">
      <input type="search" aria-label={search} value={query} placeholder={search} onChange={e => setQuery(e.target.value)} />
      <select aria-label={t('filter')} value={filter} onChange={e => setFilter(e.target.value)}>
        {['all', ...statuses].map(key => <option key={key} value={key}>{t(key)}</option>)}
      </select>
      {records && <span className="adm-count" aria-live="polite">{visible.length} / {items.length}</span>}
    </div>
    {!orders && records && <div className="adm-create">
      <button className="adm-btn adm-primary" onClick={() => { setSelected('work'); setSaveError('') }}>+ {t('newWork')}</button>
      <button className="adm-btn" onClick={() => { setSelected('artist'); setSaveError('') }}>+ {t('newArtist')}</button>
    </div>}
    {notice && <p className="adm-success" role="status">{t(notice)}</p>}
    {error ? <div className="adm-alert" role="alert">{t(error)} <button className="adm-link" onClick={() => refresh()}>{t('retry')}</button></div>
      : !records ? <p role="status">{t('wait')}</p>
      : !visible.length ? <div className="adm-empty">
        {items.length ? <>{t('empty')} <button className="adm-link" onClick={clearFilters}>{t('reset')}</button></>
          : t(orders ? 'noOrders' : 'noWorks')}
      </div>
      : <ul className="adm-list">{visible.map(item =>
        <li key={orders ? item.number : item.id}>
          <button className="adm-row" onClick={() => { setSelected(item); setSaveError('') }}>
            {orders ? <>
              <span><b>#{item.number}</b><small>{date(item.createdAt)}</small></span>
              <span>{item.customer.name}</span>
              <Badge status={item.status} t={t} />
            </> : <>
              <span className="adm-art"><Thumbnail art={item} /><span><b>{title(item)}</b><small>{artist(item)}</small></span></span>
              <span>{item.year}</span>
              <span>{(!item.hidden || workStatus(item) !== 'available') && <Badge status={workStatus(item)} t={t} />}
                {item.hidden && <Badge status="hidden" t={t} />}</span>
            </>}
            <span className="adm-price">{price(orders ? item.total : item.price)}</span>
            <span aria-hidden="true">→</span>
          </button>
        </li>)}</ul>}
    {selected && (orders
      ? <Order order={selected} price={price} date={date} {...actions} />
      : selected === 'artist' ? <NewArtist {...actions} />
      : selected === 'work' ? <Editor key="new" artists={records.artists} {...actions} />
      : <Editor key={selected.id + ':' + selected.version} art={selected} artist={artist(selected)} title={title(selected)} {...actions} />)}
  </section>
}

function Sheet({ heading, children, dirty, saving, close, error, t }) {
  const ref = useRef(null)
  useEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    return () => dialog.close()
  }, [])
  useEffect(() => {
    if (!dirty) return
    const warn = event => {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  function dismiss() {
    if (!saving && (!dirty || window.confirm(t('discard')))) close()
  }

  return <dialog ref={ref} aria-labelledby="adm-heading" onCancel={e => { e.preventDefault(); dismiss() }}>
    <div className="adm-sheet">
      <div className="adm-between">
        <h2 id="adm-heading">{heading}</h2>
        <button className="adm-cross" aria-label={t('close')} disabled={saving} onClick={dismiss}>×</button>
      </div>
      {children}
      {error && <p className="adm-alert" role="alert">{t(error)}</p>}
    </div>
  </dialog>
}

function Order({ order, price, date, ...actions }) {
  const { t, save, saving } = actions
  const [status, setStatus] = useState('')
  const options = transitions[order.status] || []
  const { customer } = order
  return <Sheet {...actions} dirty={!!status} heading={'#' + order.number}>
    <div className="adm-between">
      <span>{date(order.createdAt)}</span>
      <Badge status={order.status} t={t} />
    </div>
    <dl className="adm-data">
      <dt>{t('customer')}</dt>
      <dd>{customer.name}<br />{customer.email}<br />{customer.phone}</dd>
      <dt>{t('shipping')}</dt>
      <dd>{t(order.shipping)}{order.address && <><br />{order.address}</>}</dd>
      <dt>{t('payment')}</dt><dd>{t(order.payment)}</dd>
      {order.comment && <><dt>{t('comment')}</dt><dd>{order.comment}</dd></>}
    </dl>
    <ul className="adm-lines">
      {order.items.map(item => <li key={item.id} className="adm-between">
        <span className="adm-art"><Thumbnail art={item} />
          <span>{item.title}<small>{item.artist} · {item.year} · {item.size}</small></span>
        </span>
        <span className="adm-price">{price(item.price)}</span>
      </li>)}
      <li className="adm-between"><b>{t('total')}</b><b>{price(order.total)}</b></li>
    </ul>
    {!!options.length && <form onSubmit={e => { e.preventDefault(); if (status) save({ status }) }}>
      <label>{t('change')}
        <select required disabled={saving} value={status} onChange={e => setStatus(e.target.value)}>
          <option value="">{t('choose')}</option>
          {options.map(key => <option key={key} value={key}>{t(key)}</option>)}
        </select>
      </label>
      {status === 'cancelled' && <p className="adm-alert" role="status">{t('cancelHint')}</p>}
      {status === 'completed' && <p role="status">{t('completeHint')}</p>}
      <button className="adm-btn adm-primary" disabled={saving || !status}>{saving ? t('wait') : t('apply')}</button>
    </form>}
  </Sheet>
}

function Reference({ t, value, onChange }) {
  return <label>{t('ref')}
    <input required value={value} maxLength={70} pattern="[a-z0-9][a-z0-9\x2d]{0,69}" placeholder="atelier-01" onChange={e => onChange(e.target.value)} />
    <small>{t('slug')}</small>
  </label>
}

function NewArtist(actions) {
  const { t, save, saving } = actions
  const [values, set] = useState({ id: '', name: '', born: '', en: '', fr: '' })
  const field = key => ({ value: values[key], onChange: e => set({ ...values, [key]: e.target.value }) })
  return <Sheet {...actions} dirty={Object.values(values).some(Boolean)} heading={t('newArtist')}>
    <form onSubmit={event => {
      event.preventDefault()
      const { id, name, born, en, fr } = values
      save({ id, name, born: Number(born), country: { en, fr } })
    }}>
      <Reference t={t} value={values.id} onChange={id => set({ ...values, id })} />
      <label>{t('name')}<input required maxLength={150} {...field('name')} /></label>
      <label>{t('born')}<input required type="number" min="1" max={new Date().getUTCFullYear()} {...field('born')} /></label>
      {['en', 'fr'].map(language => <label key={language}>{t('country')} ({language.toUpperCase()})
        <input required maxLength={200} {...field(language)} />
      </label>)}
      <button className="adm-btn adm-primary" disabled={saving}>{saving ? t('wait') : t('newArtist')}</button>
    </form>
  </Sheet>
}

const newWork = {
  id: '', artist: '', year: new Date().getUTCFullYear(), price: '', size: '',
  title: { en: '', fr: '' }, medium: { en: '', fr: '' },
}

function Editor({ art = newWork, artists, artist, title, ...actions }) {
  const { t, saving, save } = actions
  const [values, setValues] = useState(art)
  const [upload, setUpload] = useState(null)
  const [reading, setReading] = useState(false)
  const [fileError, setFileError] = useState(false)
  const creating = art === newWork

  useEffect(() => () => { if (upload) URL.revokeObjectURL(upload.url) }, [upload])

  async function pick(event) {
    const input = event.target
    const file = input.files[0]
    setUpload(null)
    setFileError(false)
    if (!file) return
    setReading(true)
    const url = URL.createObjectURL(file)
    try {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024) throw new Error('Unsupported file')
      const img = new Image()
      img.src = url
      await img.decode()
      const ratio = img.naturalHeight / img.naturalWidth
      if (!(ratio >= 0.15 && ratio <= 8) || !input.isConnected) throw new Error('Unsupported dimensions')
      setUpload({ file, ratio, url })
    } catch {
      input.value = ''
      URL.revokeObjectURL(url)
      setFileError(true)
    } finally {
      setReading(false)
    }
  }
  const patch = {}
  for (const key of ['year', 'size', 'price', 'sold', 'hidden', 'title', 'medium']) {
    const value = ['price', 'year'].includes(key) ? Number(values[key]) : values[key]
    if (JSON.stringify(value) !== JSON.stringify(art[key])) patch[key] = value
  }
  const changed = Object.keys(patch).length > 0
  const dirty = !!upload || changed || !!(creating && (values.id || values.artist))
  const change = (key, value) => setValues(prev => ({ ...prev, [key]: value }))

  return <Sheet {...actions} heading={creating ? t('newWork') : title} dirty={dirty}>
    {!creating && <div className="adm-art"><Thumbnail art={art} /><span>{artist}<small>{art.id}</small></span></div>}
    {(creating || art.needsImage || art.hidden) && <p>{t(creating ? 'draft' : art.needsImage ? 'missing' : 'publish')}</p>}
    {art.reserved && <p className="adm-alert">{t('locked')}</p>}
    <form onSubmit={e => {
      e.preventDefault()
      if (!dirty || reading || art.reserved) return
      if (creating) {
        if (upload) save({ ...values, price: Number(values.price), year: Number(values.year), ratio: upload.ratio }, upload)
      } else save(changed ? patch : null, upload)
    }}>
      {!art.reserved && <label>{t('image')}
        <input type="file" accept="image/jpeg,image/png,image/webp" disabled={saving || reading} required={creating || art.needsImage} onChange={pick} />
        {upload && <img className="adm-preview" alt="" src={upload.url} />}
        {fileError && <span role="alert" className="adm-alert">{t('badImage')}</span>}
      </label>}
      <fieldset disabled={art.reserved || saving}>
        {creating && <>
          <Reference t={t} value={values.id} onChange={id => change('id', id)} />
          <label>{t('artist')}
            <select required value={values.artist} onChange={e => change('artist', e.target.value)}>
              <option value="">—</option>
              {Object.entries(artists).map(([id, entry]) => <option key={id} value={id}>{entry.name} · {id}</option>)}
            </select>
          </label>
        </>}
        {['title', 'medium'].flatMap(key => ['en', 'fr'].map(language =>
          <label key={key + language}>{t(key)} ({language.toUpperCase()})
            <input required maxLength={200} pattern=".*\S.*" value={values[key][language]} lang={language}
              onChange={e => change(key, { ...values[key], [language]: e.target.value })} />
          </label>))}
        <label>{t('size')}
          <input required maxLength={120} pattern=".*\S.*" value={values.size} onChange={e => change('size', e.target.value)} />
        </label>
        <label>{t('year')}
          <input required type="number" min="1" max={new Date().getUTCFullYear() + 1} value={values.year} onChange={e => change('year', e.target.value)} />
        </label>
        <label>{t('price')}
          <input required type="number" min="1" max="100000000" value={values.price} onChange={e => change('price', e.target.value)} />
        </label>
        {!creating && <div className="adm-checks">
          {['sold', 'hidden'].map(key => <label key={key}>
            <input type="checkbox" disabled={key === 'hidden' && art.needsImage && !upload} checked={!!values[key]} onChange={e => change(key, e.target.checked)} />{t(key)}
          </label>)}
        </div>}
      </fieldset>
      {!art.reserved && <button className="adm-btn adm-primary" disabled={!dirty || saving || reading}>{saving || reading ? t('wait') : t(creating ? 'createDraft' : 'save')}</button>}
    </form>
  </Sheet>
}
