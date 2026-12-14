import { useEffect, useSyncExternalStore } from 'react'
import { api } from './api.js'
import { useLang } from './i18n.jsx'
import { config } from './config.js'
import { applyCatalog } from './data.js'

let snapshot = { state: 'loading', ordersEnabled: false, loaded: false }
let pending
const listeners = new Set()
function subscribe(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
function update(value) {
  snapshot = value
  listeners.forEach((listener) => listener())
}

export function refreshCatalog() {
  if (pending) return pending
  pending = api('/catalog', { signal: AbortSignal.timeout(6000) })
    .then(({ artworks, artists, ordersEnabled }) => {
      if (!Array.isArray(artworks) || !artists || typeof artists !== 'object') throw new Error('Invalid catalog')
      applyCatalog({ artworks, artists })
      update({ state: 'ready', ordersEnabled: ordersEnabled === true, loaded: true })
    })
    .catch(() => update({ ...snapshot, state: 'offline', ordersEnabled: false }))
    .finally(() => { pending = undefined })
  return pending
}

export function useCatalogStatus() {
  return useSyncExternalStore(subscribe, () => snapshot)
}

export function CatalogGate({ children }) {
  const status = useCatalogStatus()
  const { t } = useLang()
  useEffect(() => {
    refreshCatalog()
    const onVisible = () => { if (!document.hidden) refreshCatalog() }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])
  if (!status.loaded) {
    return <main className="narrow">
      <h1>{config.shopName}</h1>
      <p role="status">{t(status.state === 'loading' ? 'catalogLoading' : 'catalogOffline')}</p>
      {status.state === 'offline' && <button className="btn" onClick={() => {
        update({ ...snapshot, state: 'loading' })
        refreshCatalog()
      }}>{t('catalogRetry')}</button>}
    </main>
  }
  return children
}
