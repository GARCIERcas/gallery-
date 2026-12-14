import { useEffect, useRef, useState } from 'react'
import { useLang } from '../i18n.jsx'
import Img from './Img.jsx'

export default function Lightbox({ art, onClose }) {
  const { lang, t } = useLang()
  const dialog = useRef(null)
  const [zoom, setZoom] = useState(false)
  const fit = lang === 'fr' ? 'Voir en entier' : 'Fit to screen'
  useEffect(() => {
    const node = dialog.current
    const previous = document.body.style.overflow
    node.showModal()
    document.body.style.overflow = 'hidden'
    return () => {
      node.close()
      document.body.style.overflow = previous
    }
  }, [])

  return (
    <dialog ref={dialog} className="lightbox" aria-label={art.title[lang]}
      onCancel={onClose} onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="lightbox-bar">
        <i>{art.title[lang]}</i>
        <button type="button" onClick={() => setZoom(!zoom)} aria-label={zoom ? fit : t('zoom')}>
          {zoom ? '−' : '+'}
        </button>
        <button type="button" onClick={onClose} aria-label={t('close')}>×</button>
      </div>
      <div className="lightbox-scroll" onClick={e => { if (e.target === e.currentTarget) onClose() }}>
        <button type="button" className={zoom ? 'enlarged' : ''} onClick={() => setZoom(!zoom)} aria-label={zoom ? fit : t('zoom')}>
          <Img art={art} size="l" eager />
        </button>
      </div>
    </dialog>
  )
}
