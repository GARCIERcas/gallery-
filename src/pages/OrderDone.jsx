import { config } from '../config.js'
import { formatPrice } from '../data.js'
import { useLang } from '../i18n.jsx'
import { getReceipt } from '../receipt.js'
import { useTitle } from '../router.js'

export default function OrderDone({ number }) {
  const { lang, t } = useLang()
  let order = null
  try { order = getReceipt(decodeURIComponent(number)) } catch {}
  useTitle(t(order ? 'thanks' : 'receiptUnavailable'))

  return (
    <main className="narrow">
      <h1>{t(order ? 'thanks' : 'receiptUnavailable')}</h1>
      {order ? (
        <>
          <p>{t('orderReceived', { n: order.number })}. {t('orderText')}</p>
          <div className="order-box">
            {order.items.map((i) => (
              <div key={i.id} className="sum-row">
                <span>{i.artist}, <i>{i.title}</i>, {i.year}</span>
                <span className="nowrap">{formatPrice(i.price, lang)}</span>
              </div>
            ))}
            <div className="sum-row total"><span>{t('subtotal')}</span><span>{formatPrice(order.total, lang)}</span></div>
          </div>
        </>
      ) : <p>{t('receiptUnavailableNote')}</p>}
      {config.contactEmail && <p className="muted small">{t('questions')}: <a className="u" href={`mailto:${config.contactEmail}`}>{config.contactEmail}</a></p>}
      <a href="#/" className="u">{t('back')}</a>
    </main>
  )
}
