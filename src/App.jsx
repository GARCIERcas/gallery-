import { config } from './config.js'
import { getArtwork } from './data.js'
import { useCart } from './cart.jsx'
import { useCatalogStatus } from './catalog.jsx'
import { LANGS, useLang } from './i18n.jsx'
import { useRoute } from './router.js'
import Catalog from './pages/Catalog.jsx'
import Artwork from './pages/Artwork.jsx'
import Cart from './pages/Cart.jsx'
import Checkout from './pages/Checkout.jsx'
import OrderDone from './pages/OrderDone.jsx'
import NotFound from './pages/NotFound.jsx'
import { About, Privacy } from './pages/Info.jsx'

function Header({ route }) {
  const { count } = useCart()
  const { lang, setLang, t } = useLang()
  return (
    <header className="header">
      <a href="#/" className="logo">
        <svg aria-hidden="true" width="36" height="36" viewBox="0 0 36 36">
          <path fill="currentColor" d="M0 0h17v17H0zM0 19h17v17H0zM19 19h17v17H19z" />
          <circle cx="27.5" cy="8.5" r="8.5" fill="var(--red)" />
        </svg>
        {config.shopName}
      </a>
      <nav>
        <a href="#/" aria-current={route === '/' ? 'page' : undefined}>{t('works')}</a>
        <a href="#/about" aria-current={route === '/about' ? 'page' : undefined}>{t('about')}</a>
        <a href="#/cart" className="cart-link" aria-current={route === '/cart' ? 'page' : undefined}>
          <svg width="19" height="21" viewBox="0 0 20 22" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <path d="M2.5 6.5h15l1 14h-17zM6.5 9V5a3.5 3.5 0 1 1 7 0v4" />
          </svg>
          <span>{t('cart')} ({count})</span>
        </a>
        <span className="langs">
          {LANGS.map((l) => (
            <button key={l} lang={l} aria-label={l === 'fr' ? 'Français' : 'English'} className={l === lang ? 'active' : ''} onClick={() => setLang(l)} aria-pressed={l === lang}>{l.toUpperCase()}</button>
          ))}
        </span>
      </nav>
    </header>
  )
}

function Toast() {
  const { toast } = useCart()
  const { lang, t } = useLang()
  if (!toast) return null
  const a = getArtwork(toast)
  if (!a) return null
  return (
    <div className="toast" role="status">
      <span><i>{a.title[lang]}</i> {t('added')}</span>
      <a href="#/cart" className="u">{t('view')}</a>
    </div>
  )
}

export default function App() {
  const route = useRoute()
  useCatalogStatus()
  const { t } = useLang()
  let page
  if (route === '/') page = <Catalog />
  else if (route.startsWith('/art/')) page = <Artwork key={route} id={route.slice(5)} />
  else if (route === '/cart') page = <Cart />
  else if (route === '/checkout') page = <Checkout />
  else if (route.startsWith('/order/')) page = <OrderDone number={route.slice(7)} />
  else if (route === '/about') page = <About />
  else if (route === '/privacy') page = <Privacy />
  else page = <NotFound />

  return (
    <>
      <Header route={route} />
      {page}
      <footer className="footer">
        <span>© {new Date().getFullYear()} {config.shopName}</span>
        <span className="footer-links">
          {config.contactEmail && <a href={`mailto:${config.contactEmail}`}>{config.contactEmail}</a>}
          <a href="#/privacy">{t('privacy')}</a>
        </span>
      </footer>
      <Toast />
    </>
  )
}
