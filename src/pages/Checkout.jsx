import { useRef, useState } from 'react'
import { api } from '../api.js'
import { refreshCatalog, useCatalogStatus } from '../catalog.jsx'
import { formatPrice, paymentMethods, shippingMethods } from '../data.js'
import { saveReceipt } from '../receipt.js'
import { useCart } from '../cart.jsx'
import { useLang } from '../i18n.jsx'
import { navigate, useTitle } from '../router.js'
import { CartLines } from './Cart.jsx'

function Radio({ name, items, value, onChange, t }) {
  return (
    <div className="radios">
      {items.map((m) => (
        <label key={m.id} className={value === m.id ? 'radio active' : 'radio'}>
          <input type="radio" name={name} checked={value === m.id} onChange={() => onChange(m.id)} />
          <span className="radio-main">
            <span>{t(m.label)}</span>
            <span className="muted small">{t(m.note)}</span>
          </span>
        </label>
      ))}
    </div>
  )
}

export default function Checkout() {
  const { lang, t } = useLang()
  useTitle(t('checkout'))
  const cart = useCart()
  const [form, setForm] = useState({ name: '', email: '', phone: '', country: '', city: '', zip: '', street: '', comment: '' })
  const [shipping, setShipping] = useState('courier')
  const [payment, setPayment] = useState('transfer')
  const [status, setStatus] = useState('idle')
  const [error, setError] = useState('')
  const [consent, setConsent] = useState(false)
  const attempt = useRef(null)
  const busy = useRef(false)
  const catalog = useCatalogStatus()

  if (status === 'done') return null
  if (catalog.state !== 'ready' || !catalog.ordersEnabled) {
    return (
      <main className="narrow">
        <h1>{t('checkout')}</h1>
        <p role="status">{t(catalog.state === 'loading' ? 'checkoutLoading' : 'checkoutDisabled')}</p>
        <a href="#/" className="u">{t('back')}</a>
      </main>
    )
  }
  if (!cart.items.length) {
    return (
      <main className="narrow center">
        {error && <p className="error" role="alert">{t(error)}</p>}
        <p>{t('cartEmpty')}</p>
        <a href="#/" className="u">{t('browse')}</a>
      </main>
    )
  }

  const ship = shippingMethods.find((s) => s.id === shipping)
  const set = (key) => (e) => setForm((value) => ({ ...value, [key]: e.target.value }))

  const submit = async (e) => {
    e.preventDefault()
    if (busy.current || !consent) return
    const address = ship.address ? [form.street, form.zip, form.city, form.country].map((v) => v.trim()).join(', ') : ''
    const input = {
      items: [...cart.items], customer: { name: form.name.trim(), email: form.email.trim(), phone: form.phone.trim() },
      shipping, payment, address, lang, comment: form.comment.trim(), consent, total: cart.subtotal,
    }
    const fingerprint = JSON.stringify(input)
    if (attempt.current?.fingerprint !== fingerprint) attempt.current = { fingerprint, key: crypto.randomUUID() }
    busy.current = true
    setStatus('sending')
    setError('')
    try {
      const { order } = await api('/orders', { method: 'POST', body: input, idempotencyKey: attempt.current.key, signal: AbortSignal.timeout(20000) })
      saveReceipt(order)
      setStatus('done')
      navigate(`/order/${encodeURIComponent(order.number)}`)
      cart.clear()
      refreshCatalog()
    } catch (failure) {
      const key = {
        price_changed: 'orderPriceChanged', unavailable: 'orderUnavailable', invalid_input: 'orderInvalid',
        orders_disabled: 'checkoutDisabled', rate_limited: 'orderRateLimited',
      }[failure.code] ?? 'orderError'
      setError(key)
      setStatus('idle')
      if (failure.status === 409 || failure.code === 'orders_disabled') refreshCatalog()
    } finally { busy.current = false }
  }

  return (
    <main className="checkout-page">
      <form className="checkout" onSubmit={submit} aria-busy={status === 'sending'}>
        <h1>{t('checkout')}</h1>

        <fieldset>
          <legend>{t('contact')}</legend>
          <input required aria-label={t('name')} maxLength={120} value={form.name} onChange={set('name')} placeholder={t('name')} autoComplete="name" />
          <input required type="email" aria-label={t('email')} maxLength={254} value={form.email} onChange={set('email')} placeholder={t('email')} autoComplete="email" />
          <input required type="tel" aria-label={t('phone')} maxLength={40} value={form.phone} onChange={set('phone')} placeholder={t('phone')} autoComplete="tel" />
        </fieldset>

        <fieldset>
          <legend>{t('delivery')}</legend>
          <Radio name="shipping" items={shippingMethods} value={shipping} onChange={setShipping} t={t} />
          {ship.address && (
            <>
              <input required aria-label={t('country')} maxLength={80} value={form.country} onChange={set('country')} placeholder={t('country')} autoComplete="country-name" />
              <div className="two">
                <input required aria-label={t('city')} maxLength={80} value={form.city} onChange={set('city')} placeholder={t('city')} autoComplete="address-level2" />
                <input required aria-label={t('zip')} maxLength={24} value={form.zip} onChange={set('zip')} placeholder={t('zip')} autoComplete="postal-code" />
              </div>
              <input required aria-label={t('street')} maxLength={180} value={form.street} onChange={set('street')} placeholder={t('street')} autoComplete="street-address" />
            </>
          )}
        </fieldset>

        <fieldset>
          <legend>{t('payment')}</legend>
          <Radio name="payment" items={paymentMethods} value={payment} onChange={setPayment} t={t} />
        </fieldset>

        <fieldset>
          <textarea rows="2" aria-label={t('comment')} maxLength={1000} value={form.comment} onChange={set('comment')} placeholder={t('comment')} />
        </fieldset>

        <label className="consent">
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} required />
          <span>{t('consent')} <a href="#/privacy" className="u" target="_blank" rel="noopener noreferrer">{t('privacy')}</a>.</span>
        </label>

        {error && <p className="error" role="alert">{t(error)}</p>}
        <button className="btn btn-wide" type="submit" disabled={status === 'sending'}>
          {status === 'sending' ? t('sending') : `${t('placeOrder')} · ${formatPrice(cart.subtotal, lang)}`}
        </button>
      </form>

      <aside className="summary">
        <p className="legend">{t('yourOrder')}</p>
        <CartLines editable={false} />
        <div className="sum-row"><span>{t('subtotal')}</span><span>{formatPrice(cart.subtotal, lang)}</span></div>
        <div className="sum-row"><span>{t('shipping')}</span><span>{ship.address ? t('quoted') : t('free')}</span></div>
        <div className="sum-row total"><span>{t('total')}</span><span>{formatPrice(cart.subtotal, lang)}</span></div>
      </aside>
    </main>
  )
}
