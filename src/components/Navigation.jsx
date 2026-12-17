import { useLayoutEffect, useRef } from 'react'
import { Home, MessageCircle, Image, CalendarDays, ListChecks, UserRound } from 'lucide-react'
import { sections } from '../lib/sections'

const icons = { home: Home, chat: MessageCircle, moments: Image, calendar: CalendarDays, plans: ListChecks, settings: UserRound }

export default function Navigation({ activeTab, setActiveTab, prepareTab }) {
  const dock = useRef(null)
  useLayoutEffect(() => {
    const nav = dock.current
    const active = nav.querySelector('[aria-current]')
    if (!active) return
    const measure = () => {
      if (!active.offsetWidth) return
      nav.style.setProperty('--tab-x',active.offsetLeft+'px')
      nav.style.setProperty('--tab-y',active.offsetTop+'px')
      nav.style.setProperty('--tab-width',active.offsetWidth+'px')
      nav.style.setProperty('--tab-height',active.offsetHeight+'px')
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(active)
    observer.observe(nav)
    return () => observer.disconnect()
  },[activeTab])

  return <nav ref={dock} className="dock"  aria-label="Разделы">
    {Object.entries(sections).map(([id,label]) => {
      const Icon = icons[id]
      const current = activeTab === id
      return <button key={id} onPointerDown={() => prepareTab(id)} onClick={() => setActiveTab(id)} aria-current={current ? 'page' : undefined}>
        <Icon size={22} strokeWidth={current ? 2 : 1.65} aria-hidden="true"/>
        {label}
      </button>
    })}
  </nav>
}
