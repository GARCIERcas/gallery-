import { config } from './config.js'

export let artists = {}
export let artworks = []

export function applyCatalog(catalog) {
  artists = catalog.artists
  artworks = catalog.artworks
}

export const getArtwork = (id) => artworks.find((a) => a.id === id)
export const artistOf = (art) => artists[art.artist]

export const formatPrice = (n, lang) =>
  new Intl.NumberFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', { style: 'currency', currency: config.currency, maximumFractionDigits: 0 }).format(n)

const base = import.meta.env.BASE_URL
export const imgSrc = (art, size = 's') => {
  const custom = art.imageUrl
  return typeof custom === 'string' && /^\/api\/media\/[a-z0-9-]+(?:\?v=[0-9]+)?$/.test(custom)
    ? custom
    : `${base}art/${art.id}-${size}.webp`
}

export const shippingMethods = [
  { id: 'courier', label: 'shipCourier', note: 'shipCourierNote', address: true },
  { id: 'pickup', label: 'shipPickup', note: 'shipPickupNote', address: false },
]
export const paymentMethods = [
  { id: 'transfer', label: 'payTransfer', note: 'payTransferNote' },
  { id: 'card', label: 'payCard', note: 'payCardNote' },
]
