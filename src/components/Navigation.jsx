import { Home, MessageCircle, Image, CalendarDays, ListChecks, UserRound } from 'lucide-react'
import { sections } from '../lib/sections'

const icons = { home: Home, chat: MessageCircle, moments: Image, calendar: CalendarDays, plans: ListChecks, settings: UserRound }

export default function Navigation({ activeTab, setActiveTab }) {
  return <nav className="dock" aria-label="Разделы">
    {Object.entries(sections).map(([id,label]) => {
      const Icon = icons[id]
      const current = activeTab === id
      return <button key={id} onClick={() => setActiveTab(id)} aria-current={current ? 'page' : undefined}>
        <Icon size={22} strokeWidth={current ? 2 : 1.65} aria-hidden="true"/>
        {label}
      </button>
    })}
  </nav>
}
