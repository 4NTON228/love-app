import { useState, useEffect } from 'react'
import { CalendarDays, ChevronRight, ListChecks, Image, ArrowUpRight } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { dayLabel, daysTogether, localDay } from '../lib/sections'
import { usePhotos } from '../hooks/useMedia'
import Brand from './Brand'
import './Home.css'

function Portrait({ person }) {
  const [failed, setFailed] = useState(false)
  return person?.avatar_url && !failed
    ? <img src={person.avatar_url} alt="" onError={() => setFailed(true)}/>
    : <span>{person?.name?.slice(0,1).toUpperCase() || '·'}</span>
}

function dateText(day, year = false) {
  return new Date(day + 'T12:00:00').toLocaleDateString('ru', {
    day:'numeric', month:'long', ...(year ? { year:'numeric' } : {}),
  })
}

export default function Home({ session, profile, onNavigate }) {
  const uid = session.user.id
  const pid = profile?.partner_id
  const [data, setData] = useState(null)
  const [attempt, retry] = useState(0)
  const [today, setToday] = useState(localDay)
  const photos = usePhotos(data?.photos)
  useEffect(() => {
    let current = true
    let generation = 0
    async function load() {
      if (document.hidden) return
      const request = ++generation
      const now = localDay()
      setToday(now)
      const ids = [uid,pid].filter(Boolean)
      const [partner,couple,event,plan,album] = await Promise.all([
        pid && supabase.from('profiles').select('name,avatar_url').eq('id',pid).maybeSingle(),
        pid && supabase.from('couples').select('couple_start_date')
          .or(`user_a.eq.${uid},user_b.eq.${uid}`).eq('status','active').maybeSingle(),
        supabase.from('calendar_events').select('event_date,title').in('user_id',ids)
          .gte('event_date',now).order('event_date').limit(1),
        supabase.from('plans').select('title').in('user_id',ids).eq('completed',false)
          .order('created_at',{ascending:false}).limit(1),
        supabase.from('moments').select('id,thumb_url,photo_url,title').in('user_id',ids)
          .not('photo_url','is',null).order('created_at',{ascending:false}).limit(3),
      ])
      if (!current || generation !== request) return
      setData({
        partner:partner?.data, start:couple?.data?.couple_start_date,
        event:event.data?.[0], plan:plan.data?.[0], photos:album.data || [],
        error:[partner,couple,event,plan,album].some(r => r?.error),
      })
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
  },[uid,pid,attempt,today])

  const start = data?.start || profile?.couple_start_date
  const days = daysTogether(start,today)
  const event = data?.event
  const plan = data?.plan
  const name = profile?.name || 'Вы'
  const other = data?.partner?.name || 'Партнёр'
  return <section className="overview">
    <header className="home-top">
      <Brand/>
      <button className="portraits" aria-label="Открыть профиль" onClick={() => onNavigate('settings')}>
        <Portrait person={profile}/>{pid && <Portrait person={data?.partner}/>}
      </button>
    </header>
    <button className="horizon" onClick={() => onNavigate('settings')}>
      <span className="horizon-names">{pid ? name + ' и ' + other : name}</span>
      {!pid ? <strong>Пригласить<br/>партнёра</strong>
        : days !== null ? <><b>{days.toLocaleString('ru')}</b><strong>{dayLabel(days)} вместе</strong></>
        : <strong>{data ? 'Указать дату' : 'Загружаем…'}</strong>}
      <span className="horizon-foot">{!pid ? 'Ссылка или QR-код' : days !== null ? 'С ' + dateText(start,true) : 'Начало отношений'} <ArrowUpRight size={15}/></span>
    </button>
    {data?.error && <button className="retry" onClick={() => retry(n=>n+1)}>Часть данных недоступна. Обновить</button>}
    <h2>Ближайшее</h2>
    <div className="agenda">
      <button onClick={() => onNavigate('calendar',event ? localDay(event.event_date) : null)}>
        <span className="agenda-icon"><CalendarDays size={21}/></span>
        <span><small>{event ? dateText(localDay(event.event_date)) : 'Календарь'}</small>
          <strong>{data ? event?.title || 'Запланировать событие' : 'Загружаем…'}</strong></span>
        <ChevronRight size={18}/>
      </button>
      <button onClick={() => onNavigate('plans')}>
        <span className="agenda-icon"><ListChecks size={21}/></span>
        <span><small>Планы</small><strong>{data ? plan?.title || 'Добавить план' : 'Загружаем…'}</strong></span>
        <ChevronRight size={18}/>
      </button>
    </div>
    <button className="album-title" onClick={() => onNavigate('moments')}>Последние фото <ChevronRight size={19}/></button>
    <button className="album-strip" onClick={() => onNavigate('moments')} aria-label="Открыть фото">
      {photos.length ? photos.map(p => <span key={p.id}>{(p.thumb_url || p.photo_url) && <img alt={p.title} src={p.thumb_url || p.photo_url}/>}</span>)
        : <span className="first-photo"><Image size={23}/>{data ? 'Добавить первое фото' : 'Загружаем…'}</span>}
    </button>
  </section>
}
