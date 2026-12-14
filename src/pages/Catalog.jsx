import { useState } from 'react'
import { artistOf, artworks } from '../data.js'
import { useLang } from '../i18n.jsx'
import { useTitle } from '../router.js'
import Card from '../components/Card.jsx'

const copy = {
  en: {
    title: 'The collection', search: 'Search by artist or title', artist: 'All artists',
    available: 'Available only', sort: 'Sort by', featured: 'Featured', recent: 'Newest first',
    low: 'Price: low to high', high: 'Price: high to low', grid: 'Grid view', list: 'List view',
    reset: 'Clear filters', empty: 'No matching works', noArt: 'No works on display yet.',
  },
  fr: {
    title: 'La collection', search: 'Rechercher par artiste ou titre', artist: 'Tous les artistes',
    available: 'Disponibles uniquement', sort: 'Trier par', featured: 'Sélection', recent: 'Plus récentes',
    low: 'Prix croissant', high: 'Prix décroissant', grid: 'Vue grille', list: 'Vue liste',
    reset: 'Effacer les filtres', empty: 'Aucune œuvre trouvée', noArt: 'Aucune œuvre exposée pour le moment.',
  },
}

// Keep the visitor’s place when returning from a work, without persisting searches.
const initial = { query: '', artist: '', available: false, order: 'featured', view: 'grid' }
let lastView = initial
const normalize = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/œ/g, 'oe')
const sorters = {
  low: (a, b) => a.price - b.price,
  high: (a, b) => b.price - a.price,
  recent: (a, b) => b.year - a.year,
}

function Select({ label, value, onChange, children }) {
  return (
    <label className="catalog-select">
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
        {children}
      </select>
      <svg aria-hidden="true" width="12" height="8" viewBox="0 0 12 8">
        <path d="m1 1 5 5 5-5" fill="none" stroke="currentColor" strokeWidth="1.5" />
      </svg>
    </label>
  )
}

export default function Catalog() {
  useTitle('')
  const { lang, t } = useLang()
  const labels = copy[lang] || copy.en
  const [filters, setFilters] = useState(lastView)
  const { artist, query, available, order, view } = filters
  function update(changes) {
    lastView = { ...filters, ...changes }
    setFilters(lastView)
  }
  const artists = [...new Map(artworks.map(a => [a.artist, artistOf(a).name]))]
    .sort((a, b) => a[1].localeCompare(b[1], lang))
  const term = normalize(query.trim())
  const works = artworks.filter(a =>
    (!available || !a.sold) && (!artist || a.artist === artist) &&
    (!term || normalize([artistOf(a).name, a.title.en, a.title.fr].join(' ')).includes(term))
  )
  if (sorters[order]) works.sort(sorters[order])

  return (
    <main className="catalog">
      <div className="catalog-heading">
        <h1>{labels.title}<sup role="status" aria-atomic="true">{works.length}</sup></h1>
        <label className="catalog-search">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
            <circle cx="10" cy="10" r="7" /><path d="m15 15 6 6" />
          </svg>
          <input type="search" aria-label={labels.search} placeholder={labels.search} value={query} onChange={e => update({ query: e.target.value })} />
        </label>
      </div>
      <div className="catalog-tools">
        <Select label={t('artist')} value={artist} onChange={artist => update({ artist })}>
          <option value="">{labels.artist}</option>
          {artists.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </Select>
        <label className="available">
          <input type="checkbox" checked={available} onChange={e => update({ available: e.target.checked })} />
          {labels.available}
        </label>
        <Select label={labels.sort} value={order} onChange={order => update({ order })}>
          {['featured', 'recent', 'low', 'high'].map(key =>
            <option key={key} value={key}>{key === 'featured' ? labels.sort + ': ' : ''}{labels[key]}</option>
          )}
        </Select>
        <div className="views">
          {['grid', 'list'].map(mode =>
            <button type="button" key={mode} aria-label={labels[mode]} title={labels[mode]}
              aria-pressed={mode === view} onClick={() => update({ view: mode })}>
              <svg width="18" height="18" viewBox="0 0 18 18" fill="currentColor" aria-hidden="true">
                <path d={mode === 'grid' ? 'M0 0h7v7H0zM11 0h7v7h-7zM0 11h7v7H0zM11 11h7v7h-7z' : 'M0 1h18v2H0zM0 8h18v2H0zM0 15h18v2H0z'} />
              </svg>
            </button>
          )}
        </div>
      </div>
      {works.length ? (
        <section className={view === 'grid' ? 'grid' : 'works-list'} aria-label={t('works')}>
          {works.map((a, i) => <Card key={a.id} art={a} eager={i < 3} />)}
        </section>
      ) : (
        <div className="catalog-empty">
          <p>{artworks.length ? labels.empty : labels.noArt}</p>
          {artworks.length > 0 && <button className="u" onClick={() => update({ ...initial, view })}>{labels.reset}</button>}
        </div>
      )}
    </main>
  )
}
