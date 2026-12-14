import Img from './Img.jsx'
import { artistOf, formatPrice } from '../data.js'
import { useLang } from '../i18n.jsx'

export default function Card({ art, eager }) {
  const { lang, t } = useLang()
  return (
    <a href={`#/art/${art.id}`} className="card">
      <div className="frame"><Img art={art} eager={eager} decorative /></div>
      <div className="meta">
        <span className="card-artist">{artistOf(art).name}</span>
        <span className="muted card-title"><i>{art.title[lang]}</i>, {art.year}</span>
        <span className="card-medium muted">{art.medium[lang]} · {art.size}</span>
        <span className="card-price">{art.sold ? <><span className="dot" />{t(art.reserved ? 'reserved' : 'sold')}</> : formatPrice(art.price, lang)}</span>
      </div>
    </a>
  )
}
