import { useAvatar, MediaContext } from '../hooks/useMedia'
import { createAttachmentCache } from '../lib/attachmentCache'
import { createLinkCache, createSnapshots } from '../lib/sessionCache'
import { signPhotos } from '../lib/mediaUtils'
import { useCrypto } from '../hooks/useCrypto'
import { useCalls, CallScreen } from './Calls'
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { Cake, Check, ChevronRight, Heart, HeartHandshake, MessageCircle, X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { birthCountdown, dayLabel, daysTogether } from '../lib/sections'
import { useBackLayer } from '../hooks/useBack'
import { useHugs } from '../hooks/useHugs'
import './Pair.css'

const PairContext = createContext(null)
export const usePair = () => useContext(PairContext)

export function Portrait({ person }) {
  const [failed, setFailed] = useState(null)
  const url = useAvatar(person?.avatar_url)
  return url && failed !== url
    ? <img className="portrait" src={url} alt="" onError={() => setFailed(url)}/>
    : <span className="portrait">{person?.name?.slice(0,1).toUpperCase() || '·'}</span>
}

export function PartnerRow() {
  const { partner, openPartner } = usePair()
  return <button className="partner-row" onClick={openPartner} aria-label="Открыть профиль партнёра">
    <Portrait person={partner}/>
    <strong>{partner?.name || 'Партнёр'}</strong>
    <ChevronRight size={19}/>
  </button>
}

export function HugButton() {
  const { hugs } = usePair()
  const sent = hugs.status === 'sent'
  return <button className="hug-button" disabled={sent || hugs.status === 'sending'} onClick={hugs.send} aria-live="polite">
    {sent && <span className="hug-hearts" aria-hidden="true">
      {[-48,-25,0,25,48].map((x,i) => <Heart key={x} size={i%2 ? 11 : 17} fill="currentColor"
        style={{'--x':x+'px','--y':(-68-(i%3)*17)+'px','--tilt':x/2+'deg',animationDelay:(i%3)*55+'ms'}}/>)}
    </span>}
    {sent ? <Check size={20}/> : <HeartHandshake size={21}/>}
    {sent ? 'Отправлено' : hugs.status === 'sending' ? 'Обнимаю…' : 'Обнять'}
  </button>
}

export function HugNotice() {
  const { hugs, partner, show, tab } = usePair()
  if (hugs.incoming) return <div className="hug-notice">
    <Heart size={25} fill="currentColor"/>
    <div role="status"><strong>{partner?.name || 'Партнёр'}</strong> обнимает тебя</div>
    <button className="hug-reply" disabled={hugs.status === 'sending'} onClick={hugs.send}>Обнять в ответ</button>
    <button aria-label="Скрыть объятие" onClick={hugs.dismiss}><X size={18}/></button>
  </div>
  if (hugs.status === 'sent' && !show && tab !== 'home') return <div className="hug-notice" role="status">
    <Heart size={20} fill="currentColor"/>Объятие отправлено
  </div>
  if (hugs.status === 'error') return <div className="hug-notice" role="status">
    Не удалось доставить объятие. Попробуй позже.
  </div>
  return null
}

function PartnerCard({ close, write }) {
  const ref = useRef(null)
  const { partner, start, error, refresh } = usePair()
  const days = daysTogether(start)
  const birthday = birthCountdown(partner?.birthday)
  useBackLayer(true,close)
  useEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return <dialog className="partner-card" ref={ref} aria-labelledby="partner-name"
    onCancel={close} onClick={e => { if (e.target === ref.current) close() }}>
    <div>
      <button className="partner-close" onClick={close} aria-label="Закрыть профиль"><X size={22}/></button>
      <Portrait person={partner}/>
      <h2 id="partner-name">{partner?.name || 'Партнёр'}</h2>
      {days !== null && <p><Heart size={16}/> {days.toLocaleString('ru')} {dayLabel(days)} вместе</p>}
      {birthday && <div className="partner-date">
        <Cake size={21}/>
        <span>День рождения<strong>{birthday.date}</strong></span>
        <b>{birthday.label}</b>
      </div>}
      {error && <button className="retry" onClick={refresh}>Повторить загрузку профиля</button>}
      <div className="pair-actions">
        <HugButton/>
        <button onClick={write}><MessageCircle size={19}/>Написать</button>
      </div>
      <HugNotice/>
    </div>
  </dialog>
}

export default function Pair({ uid, profile, onNavigate, tab, children }) {
  const pid = profile?.partner_id
  // App keys this provider by both user IDs. Leaving the pair drops the cache.
  const [media] = useState(() => ({...createLinkCache(signPhotos), attachments:createAttachmentCache()}))
  const [snapshots] = useState(() => createSnapshots())
  const [data, setData] = useState({})
  const [show, setShow] = useState(false)
  const [attempt, retry] = useState(0)
  const refresh = useCallback(() => retry(n => n + 1), [])
  const keys = useCrypto(pid ? { user:{ id:uid } } : null,profile)
  const calls = useCalls(uid,pid,keys.roomKey)
  const hugs = useHugs(uid, pid, profile?.name)
  useEffect(() => {
    if (!pid) return
    let current = true
    let version = 0
    async function load() {
      if (document.hidden) return
      const request = ++version
      const [person, couple] = await Promise.all([
        supabase.from('profiles').select('id,name,avatar_url,birthday,last_seen').eq('id',pid).maybeSingle(),
        supabase.from('couples').select('couple_start_date')
          .or(`user_a.eq.${uid},user_b.eq.${uid}`).eq('status','active').maybeSingle(),
      ])
      if (!current || request !== version) return
      setData(previous => ({
        partner:person.error ? previous.partner : person.data,
        start:couple.error ? previous.start : couple.data?.couple_start_date,
        error:!!(person.error || couple.error),
        ready:true,
      }))
    }
    load()
    window.addEventListener('online',load)
    document.addEventListener('visibilitychange',load)
    return () => {
      current = false
      window.removeEventListener('online',load)
      document.removeEventListener('visibilitychange',load)
    }
  }, [pid, uid, profile?.couple_start_date, attempt])

  const openPartner = () => { setShow(true); refresh() }
  const close = () => setShow(false)
  return <MediaContext.Provider value={media}><PairContext.Provider value={{ ...data, snapshots, attachments:media.attachments, calls, keys, start:data.start || profile?.couple_start_date, hugs, openPartner, show, refresh, tab }}>
    {children}
    {calls.view && <CallScreen calls={calls} partner={data.partner}/>}
    {pid && (show ? <PartnerCard close={close} write={() => {
      close()
      if (tab !== 'chat') onNavigate('chat')
    }}/> : <HugNotice/>)}
  </PairContext.Provider></MediaContext.Provider>
}
