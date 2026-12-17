import { resultOf } from '../lib/pairRows'
import { usePair, Portrait, HugButton } from './Pair'
import { useState, useEffect } from 'react'
import { CalendarDays, ChevronRight, ListChecks, Image, ArrowUpRight, Dices, Shuffle } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { dayLabel, daysTogether, localDay } from '../lib/sections'
import { usePhotos } from '../hooks/useMedia'
import Sky from './Sky'
import { dailyQuestion } from '../lib/home'
import Brand from './Brand'
import './Home.css'

function dateText(day, year = false) {
  return new Date(day + 'T12:00:00').toLocaleDateString('ru', {
    day:'numeric', month:'long', ...(year ? { year:'numeric' } : {}),
  })
}

function Conversation({ today, open }) {
  const [offset,setOffset] = useState(0)
  const question = dailyQuestion(today,offset)
  return <div className="conversation">
    <button className="conversation-open" onClick={() => open('chat',{ question })}>
      <span className="paper-note" aria-hidden="true">
        <svg viewBox="0 0 64 64" width="60" height="60">
          <path fill="#f3a5be" d="M5 26 31 5q2-1 4 0l24 21v27H5Z"/>
          <rect x="14" y="12" width="36" height="37" rx="4" fill="#fff5e3"/>
          <path fill="#dc547a" d="M32 34Q13 19 27 19q3 0 5 4 2-4 5-4 14 0-5 15"/>
          <path fill="#e485aa" d="M5 26 32 43 59 26v25q0 5-5 5H10q-5 0-5-5Z"/>
          <path fill="#ffc4d8" d="M5 52 30 36q2-2 4 0l25 16q0 4-5 4H10q-5 0-5-4"/>
          <path fill="#fff3c9" d="m52 1 2 7 7 2-7 2-2 7-2-7-7-2 7-2ZM7 9l2 5 4 1-4 2-2 5-1-5-5-2 5-1z"/>
        </svg>
      </span>
      <span><small>Вопрос дня</small>
        <strong key={offset} aria-live="polite">{question}</strong>
        <span className="ask-link">Открыть в чате <ArrowUpRight size={14}/></span>
      </span>
    </button>
    <button aria-label="Другой вопрос" className="shuffle" onClick={() => setOffset(n=>n+1)}>
      <Shuffle key={offset} size={18}/>
    </button>
  </div>
}

export default function Home({ session, profile, onNavigate }) {
  const uid = session.user.id
  const pid = profile?.partner_id
  const pair = usePair()
  const { snapshots } = pair
  const [data, setData] = useState(() => ({
    event:snapshots.read('upcoming'), plan:snapshots.read('pending'), photos:snapshots.read('strip')
  }))
  const [attempt, retry] = useState(0)
  const [today, setToday] = useState(localDay)
  const photos = usePhotos(data?.photos)
  useEffect(() => {
    let current = true
    let generation = 0
    function load() {
      if (document.hidden) return
      const request = ++generation
      const now = localDay()
      if (now !== today) snapshots.forget('upcoming')
      setToday(now)
      const ids = [uid,pid].filter(Boolean)
      const accept = (field,value) => {
        if (current && generation === request && value !== undefined)
          setData(previous => ({...previous,[field]:value}))
      }
      accept('error', false)
      const failed = () => accept('error',true)
      // Let the strip request its private URLs while slower plans are still loading.
      snapshots.load('strip', () => resultOf(
        supabase.from('moments').select('id,thumb_url,photo_url,title,place,memory_date').in('user_id',ids)
          .not('photo_url','is',null).order('created_at',{ascending:false}).limit(4)
      )).then(value => accept('photos',value),failed)
      snapshots.load('upcoming', async () => (await resultOf(
        supabase.from('calendar_events').select('event_date,title').in('user_id',ids)
          .gte('event_date',now).order('event_date').limit(1)
      ))?.[0] ?? null).then(value => accept('event',value),failed)
      snapshots.load('pending', async () => (await resultOf(
        supabase.from('plans').select('title').in('user_id',ids).eq('completed',false)
          .order('created_at',{ascending:false}).limit(1)
      ))?.[0] ?? null).then(value => accept('plan',value),failed)
    }
    load()
    const midnight = new Date()
    midnight.setHours(24,0,0,0)
    const timer = setTimeout(load,midnight.getTime()-Date.now()+100)
    document.addEventListener('visibilitychange',load)
    window.addEventListener('online',load)
    return () => {
      current = false
      clearTimeout(timer)
      document.removeEventListener('visibilitychange',load)
      window.removeEventListener('online',load)
    }
  },[uid,pid,attempt,today,snapshots])

  const start = pair.start
  const days = daysTogether(start,today)
  const event = data?.event
  const plan = data?.plan
  const name = profile?.name || 'Вы'
  const other = pair.partner?.name || 'Партнёр'
  return <section className="overview">
    <header className="home-top">
      <Brand/>
      <div className="portraits">
        <button aria-label="Открыть профиль" onClick={() => onNavigate('settings')}><Portrait person={profile}/></button>
        {pid && <button aria-label="Открыть профиль партнёра" onClick={pair.openPartner}><Portrait person={pair.partner}/></button>}
      </div>
    </header>
    <button className="horizon" onClick={pid && days !== null ? pair.openPartner : () => onNavigate('settings')}>
      <Sky hug={pair.hugs.status === 'sent' || !!pair.hugs.incoming}/>
      <span className="horizon-names">{pid ? name + ' и ' + other : name}</span>
      {!pid ? <strong>Пригласить<br/>партнёра</strong>
        : days !== null ? <><b key={days}>{days.toLocaleString('ru')}</b><strong>{dayLabel(days)} вместе</strong></>
        : <strong>{pair.ready ? 'Указать дату' : 'Загружаем…'}</strong>}
      <span className="horizon-foot">{!pid ? 'Ссылка или QR-код' : days !== null ? 'С ' + dateText(start,true) : 'Начало отношений'} <ArrowUpRight size={15}/></span>
    </button>
    {pid && <div className="pair-actions">
      <HugButton/>
      <button onClick={() => onNavigate('plans',{ideas:true})}><Dices size={20}/>Идея для свидания</button>
    </div>}
    {(data?.error || pair.error) && <button className="retry" onClick={() => { retry(n=>n+1); pair.refresh() }}>Часть данных недоступна. Обновить</button>}
    {pid && <Conversation key={today} today={today} open={onNavigate}/>}
    <h2>Ближайшее</h2>
    <div className="agenda">
      <button onClick={() => onNavigate('calendar',{date:event ? localDay(event.event_date) : null})}>
        <span className="agenda-icon"><CalendarDays size={21}/></span>
        <span><small>{event ? (localDay(event.event_date) === today ? 'Сегодня' : dateText(localDay(event.event_date))) : 'Календарь'}</small>
          <strong>{event !== undefined ? event?.title || 'Запланировать событие' : 'Загружаем…'}</strong></span>
        <ChevronRight size={18}/>
      </button>
      <button onClick={() => onNavigate('plans')}>
        <span className="agenda-icon"><ListChecks size={21}/></span>
        <span><small>Планы</small><strong>{plan !== undefined ? plan?.title || 'Добавить план' : 'Загружаем…'}</strong></span>
        <ChevronRight size={18}/>
      </button>
    </div>
    <button className="album-title" onClick={() => onNavigate('moments')}>Последние фото <ChevronRight size={19}/></button>
    <div className="album-strip">
      {photos.length ? photos.map(p =>
        <button key={p.id} aria-label={'Открыть фото «' + (p.title || 'Наш момент') + '»'}
          onClick={() => onNavigate('moments',{photoId:p.id})}>
          {(p.thumb_url || p.photo_url) && <img decoding="async" alt="" src={p.thumb_url || p.photo_url}/>}
          <span>{p.place || (p.memory_date && dateText(p.memory_date)) || p.title}</span>
        </button>)
        : <button className="first-photo" onClick={() => onNavigate('moments')}>
          <Image size={23}/>{data.photos ? 'Добавить первое фото' : 'Загружаем…'}
        </button>}
    </div>
  </section>
}
