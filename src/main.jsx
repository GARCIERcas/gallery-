import React, { Suspense, lazy, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import { CartProvider } from './cart.jsx'
import { CatalogGate } from './catalog.jsx'
import { LangProvider } from './i18n.jsx'
import './styles.css'

const Admin = lazy(() => import('./admin/Admin.jsx'))
const inAdmin = () => /^\/admin\/?$/.test(location.pathname) || /^#\/admin\/?$/.test(location.hash)
try { sessionStorage.removeItem('gallery-last-order') } catch {}

function Main() {
  const [admin, setAdmin] = useState(inAdmin)
  useEffect(() => {
    const onHash = () => setAdmin(inAdmin())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  return (
    <LangProvider>
      {admin ? (
        <Suspense fallback={<main className="narrow" role="status">…</main>}>
          <Admin />
        </Suspense>
      ) : (
        <CatalogGate>
          <CartProvider><App /></CartProvider>
        </CatalogGate>
      )}
    </LangProvider>
  )
}

createRoot(document.getElementById('root')).render(<React.StrictMode><Main /></React.StrictMode>)
