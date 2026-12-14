import { useState } from 'react'
import { artistOf, imgSrc } from '../data.js'
import { useLang } from '../i18n.jsx'

export default function Img({ art, size = 's', eager = false, decorative = false }) {
  const { lang } = useLang()
  const [failed, setFailed] = useState('')
  const src = imgSrc(art, size)
  const W = size === 's' ? 640 : 1400
  if (failed === src) {
    return <span className="image-error">{lang === 'fr' ? 'Image indisponible' : 'Image unavailable'}</span>
  }
  return (
    <img
      src={src}
      alt={decorative ? '' : `${artistOf(art).name}, ${art.title[lang]}`}
      width={W}
      height={Math.round(W * art.ratio)}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      onError={() => setFailed(src)}
      className="img"
      style={{ '--r': art.ratio }}
    />
  )
}
