import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { isBubble, inHost } from './bridge'
import { Bubble } from './Bubble'
import { Pet } from './Pet'
import './style.css'

function Shell() {
  const [open, setOpen] = useState(isBubble)
  useEffect(() => {
    const preview = (e: Event) => setOpen((e as CustomEvent<boolean>).detail)
    window.addEventListener('preview-bubble', preview)
    return () => window.removeEventListener('preview-bubble', preview)
  }, [])
  return <div className={inHost ? 'desktop' : 'preview'}>
    {(!inHost || !isBubble) && <Pet />}
    {open && <Bubble />}
  </div>
}
createRoot(document.getElementById('app')!).render(<Shell />)
