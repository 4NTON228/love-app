import { usePair } from './Pair'
import { pairRows, resultOf } from '../lib/pairRows'
import { useBackLayer } from '../hooks/useBack'
import './Calendar.css'
import { localDay as keyOf } from '../lib/sections'
import { usePhotos } from '../hooks/useMedia'
import { uploadPhoto, deleteWithMedia, removeMedia } from '../lib/mediaUtils'
import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../lib/supabase'
import { sendPushNotification } from '../lib/push'

/* ── icons ── */
function IcoClose() {
  return (<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>)
}
function IcoCamera() {
  return (<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M23 19a2 2 0 01-2 2H3a2 2 0 01-2-2V8a2 2 0 012-2h4l2-3h6l2 3h4a2 2 0 012 2z"/><circle cx="12" cy="13" r="4"/></svg>)
}
function IcoPlus() {
  return (<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>)
}
function IcoChevron({ dir }) {
  return (<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">{dir === 'left' ? <polyline points="15 6 9 12 15 18"/> : <polyline points="9 6 15 12 9 18"/>}</svg>)
}
function IcoTrash() {
  return (<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4h6v2"/></svg>)
}
function IcoCheck() {
  return (<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>)
}
const MONTHS_FULL = ['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь']
const MONTHS_GEN = ['января','февраля','марта','апреля','мая','июня','июля','августа','сентября','октября','ноября','декабря']
const WEEKDAYS = ['Пн','Вт','Ср','Чт','Пт','Сб','Вс']
const EMOJIS = ['🤍','❤️','🥰','🎉','🎂','🎬','🍕','✈️','🌅','🎵','💐','🏖️','🎄','🌸','🎭','🌙','⭐']

function sameMonthDay(value, m, d) {
  if (!value) return false
  const date = new Date(keyOf(value) + 'T12:00:00')
  return date.getMonth() === m && date.getDate() === d
}

export default function Calendar({ session, profile, initialDay }) {
  const uid = session?.user?.id
  const pid = profile?.partner_id

  const {snapshots,partner,start} = usePair()
  const version = useRef(0)
  const [eventRows, setEvents] = useState(() => snapshots.read('calendar_events') || [])
  const events = usePhotos(eventRows, false)
  const [photoRows, setPhotos] = useState(() => snapshots.read('moments') || [])
  const photos = usePhotos(photoRows)
  const [plans, setPlans] = useState(() => snapshots.read('plans') || [])
  const [error, setError] = useState(false)
  const [nextMeeting, setNextMeeting] = useState(() => snapshots.read('nextMeeting'))
  const special = {partnerName:partner?.name || 'Партнёр', partnerBday:partner?.birthday, coupleStart:start, nextMeeting}
  const [loading, setLoading] = useState(() => !snapshots.read('calendar_events'))
  const [view, setView] = useState(() => { const n = new Date((initialDay || keyOf()) + 'T12:00:00'); return { y: n.getFullYear(), m: n.getMonth() } })
  const [selected, setSelected] = useState(() => initialDay || keyOf())
  const [lightbox, setLightbox] = useState(null)

  const [showModal, setShowModal] = useState(false)
  const [saving, setSaving] = useState(false)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [eventDate, setEventDate] = useState('')
  const [emoji, setEmoji] = useState('🤍')
  const [photo, setPhoto] = useState(null)
  useBackLayer(lightbox || showModal, () => {
    if (lightbox) setLightbox(null)
    else if (!saving) setShowModal(false)
  })
  const [photoPreview, setPhotoPreview] = useState(null)

  const load = useCallback(() => {
    const n = ++version.current
    setError(false)
    function apply(setter) {
      return value => { if (version.current === n && value !== undefined) setter(value) }
    }
    const fail = () => { if (version.current === n) setError(true) }
    pairRows(snapshots,'calendar_events',uid,pid).then(apply(setEvents),fail)
      .finally(() => { if (version.current === n) setLoading(false) })
    pairRows(snapshots,'moments',uid,pid).then(apply(setPhotos),fail)
    pairRows(snapshots,'plans',uid,pid).then(apply(setPlans),fail)
    snapshots.load('nextMeeting', async () => (await resultOf(
      supabase.from('couple_settings').select('next_meeting').eq('user_id',uid).maybeSingle()
    ))?.next_meeting ?? null).then(apply(setNextMeeting),fail)
  }, [uid, pid, snapshots])

  useEffect(() => {
    const cancelRequests = () => { version.current++ }
    const refresh = () => { if (!document.hidden) load() }
    refresh()
    document.addEventListener('visibilitychange',refresh)
    window.addEventListener('online',refresh)
    return () => {
      cancelRequests()
      document.removeEventListener('visibilitychange',refresh)
      window.removeEventListener('online',refresh)
    }
  }, [load])

  /* day -> { events, photos, plans } */
  const byDay = useMemo(() => {
    const map = {}
    const add = (k, type, item) => { (map[k] ??= { events: [], photos: [], plans: [] })[type].push(item) }
    events.forEach(e => e.event_date && add(keyOf(e.event_date), 'events', e))
    photos.forEach(p => (p.memory_date || p.created_at) && add(keyOf(p.memory_date || p.created_at), 'photos', p))
    plans.forEach(p => { if (p.completed && p.completed_at) add(keyOf(p.completed_at), 'plans', p) })
    return map
  }, [events, photos, plans])

  /* grid cells (Monday-first) */
  const cells = useMemo(() => {
    const first = new Date(view.y, view.m, 1)
    const lead = (first.getDay() + 6) % 7
    const days = new Date(view.y, view.m + 1, 0).getDate()
    const arr = []
    for (let i = 0; i < lead; i++) arr.push(null)
    for (let d = 1; d <= days; d++) arr.push(keyOf(new Date(view.y, view.m, d)))
    return arr
  }, [view])

  const todayKey = keyOf(new Date())
  const sel = byDay[selected] || { events: [], photos: [], plans: [] }
  const selDate = new Date(selected + 'T12:00:00')
  const WD_FULL = ['воскресенье','понедельник','вторник','среда','четверг','пятница','суббота']

  function yearsWord(n) {
    const a = n % 10, b = n % 100
    if (a === 1 && b !== 11) return 'год'
    if (a >= 2 && a <= 4 && (b < 10 || b >= 20)) return 'года'
    return 'лет'
  }
  function specialsFor(key) {
    const d = new Date(key + 'T12:00:00'), m = d.getMonth(), day = d.getDate()
    const out = []
    if (sameMonthDay(profile?.birthday, m, day)) out.push({ icon: '🎂', label: 'Твой день рождения' })
    if (sameMonthDay(special.partnerBday, m, day)) out.push({ icon: '🎂', label: `День рождения · ${special.partnerName}` })
    if (sameMonthDay(special.coupleStart, m, day) && key >= special.coupleStart) {
      const years = d.getFullYear() - Number(special.coupleStart.slice(0,4))
      out.push({ icon: '💍', label: years > 0 ? `Годовщина · ${years} ${yearsWord(years)}` : 'Начало отношений' })
    }
    if (special.nextMeeting && keyOf(special.nextMeeting) === key) out.push({ icon: '📍', label: 'Встреча' })
    return out
  }
  const selSpecials = specialsFor(selected)

  const memories = useMemo(() => {
    const d = new Date(selected + 'T12:00:00'), m = d.getMonth(), day = d.getDate(), y = d.getFullYear()
    const out = []
    events.forEach(e => { if (sameMonthDay(e.event_date, m, day) && new Date(e.event_date).getFullYear() < y) out.push({ t: 'e', it: e }) })
    photos.forEach(p => { if (sameMonthDay(p.memory_date || p.created_at, m, day) && Number(keyOf(p.memory_date || p.created_at).slice(0,4)) < y) out.push({ t: 'p', it: p }) })
    return out
  }, [selected, events, photos])

  function selectDay(day) {
    const date = new Date(day + 'T12:00:00')
    setView({ y:date.getFullYear(), m:date.getMonth(), backwards:day < selected })
    setSelected(day)
  }

  function shiftMonth(delta) {
    const last = new Date(view.y,view.m + delta + 1,0).getDate()
    selectDay(keyOf(new Date(view.y,view.m + delta,Math.min(last,selDate.getDate()))))
  }

  useEffect(() => () => { if (photoPreview) URL.revokeObjectURL(photoPreview) }, [photoPreview])

  function handlePhotoSelect(e) {
    const f = e.target.files[0]
    if (!f) return
    setPhoto(f); setPhotoPreview(URL.createObjectURL(f))
  }
  function openAdd() {
    setEventDate(selected)
    setShowModal(true)
  }
  async function handleSubmit(e) {
    e.preventDefault()
    if (!title.trim() || !eventDate || saving) return
    setSaving(true)
    try {
      // Link a new reminder to the exact pair, never to a future partner.
      let coupleId = null
      if (uid && pid) {
        const [a,b] = [uid,pid].sort()
        const { data } = await supabase.from('couples').select('id')
          .eq('user_a',a).eq('user_b',b).eq('status','active').maybeSingle()
        coupleId = data?.id || null
      }
      let photoUrl = null
      if (photo) photoUrl = await uploadPhoto(photo, uid, pid)
      const { error } = await supabase.from('calendar_events').insert({
        user_id: session.user.id, couple_id: coupleId, title, description, event_date: eventDate, emoji, photo_url: photoUrl,
      })
      if (error) {
        // A dropped response can hide a successful insert. Keep that event's photo.
        if (/^(22|23|42)/.test(error.code)) await removeMedia(uid, [photoUrl])
        throw error
      } else {
        setTitle(''); setDescription(''); setEventDate(''); setEmoji('🤍'); setPhoto(null); setPhotoPreview(null)
        snapshots.forget('calendar_events','upcoming')
        selectDay(eventDate); setShowModal(false); load()
        if (profile?.partner_id) {
          sendPushNotification('Love App', 'Новое событие в календаре', profile.partner_id).catch(() => {})
        }
      }
    } catch { alert('Не удалось сохранить событие. Проверьте соединение и формат фото.') }
    setSaving(false)
  }
  async function deleteEvent(id) {
    if (!confirm('Удалить это событие?')) return
    const result = await deleteWithMedia('calendar_events', id, uid, ['photo_url'])
    if (result === 'failed') return alert('Не удалось удалить событие')
    if (result === 'retained') alert('Событие удалено. Фото могло остаться в хранилище.')
    snapshots.forget('calendar_events','upcoming')
    load()
  }

  return (
    <>
      <div className="cal-wrap">
        <header className="page-head">
          <h1>Календарь</h1>
          <button onClick={openAdd}><IcoPlus/> Добавить</button>
        </header>
        {error && <button className="retry" onClick={load}>Данные загружены не полностью. Обновить</button>}
        {loading ? (
          <div className="cal-loading">Загружаем…</div>
        ) : (
          <>
            {/* Month grid */}
            <div className="cal-card">
              <div className="cal-monthbar">
                <button className="cal-nav-btn" onClick={() => shiftMonth(-1)} aria-label="Назад"><IcoChevron dir="left" /></button>
                <div className="cal-month-title">{MONTHS_FULL[view.m]} {view.y}</div>
                <button className="cal-today" onClick={() => selectDay(todayKey)}>Сегодня</button>
                <button className="cal-nav-btn" onClick={() => shiftMonth(1)} aria-label="Вперёд"><IcoChevron dir="right" /></button>
              </div>
              <div className="cal-weekdays">
                {WEEKDAYS.map(w => <div key={w} className="cal-weekday">{w}</div>)}
              </div>
              <div className="cal-grid" key={view.y + '-' + view.m} data-backwards={view.backwards}>
                {cells.map((k, i) => {
                  if (!k) return <div key={`e${i}`} className="cal-cell empty" />
                  const d = byDay[k]
                  const day = Number(k.slice(8))
                  const isSel = k === selected
                  const isToday = k === todayKey
                  const sp = specialsFor(k)
                  return (
                    <button
                      key={k}
                      className={`cal-cell${isSel ? ' sel' : ''}${isToday && !isSel ? ' today' : ''}${sp.length ? ' special' : ''}`}
                      aria-pressed={isSel} aria-label={day + ' ' + MONTHS_GEN[view.m]}
                      onClick={() => setSelected(k)}
                    >
                      {sp.length > 0 && <span className="cal-cell-sp">{sp[0].icon}</span>}
                      <span>{day}</span>
                      <span className="cal-dots">
                        {d?.events.length > 0 && <span className="cal-dot ev" />}
                        {d?.photos.length > 0 && <span className="cal-dot ph" />}
                        {d?.plans.length > 0 && <span className="cal-dot pl" />}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Month summary */}
            <div className="cal-legend">
              <span className="cal-leg"><span className="cal-dot ev" /> События</span>
              <span className="cal-leg"><span className="cal-dot ph" /> Фото</span>
              <span className="cal-leg"><span className="cal-dot pl" /> Планы</span>

            </div>

            {/* Selected day detail */}
            <div className="cal-card" key={selected}>
              <div className="cal-day-title">{selDate.getDate()} {MONTHS_GEN[selDate.getMonth()]}<span className="cal-day-wd">{WD_FULL[selDate.getDay()]}</span></div>

              {selSpecials.map((s, i) => (
                <div className="cal-special" key={i}>
                  <span className="cal-special-ic">{s.icon}</span>
                  <span className="cal-special-lbl">{s.label}</span>
                </div>
              ))}

              {!error && !selSpecials.length && sel.events.length === 0 && sel.photos.length === 0 && sel.plans.length === 0 ? (
                <div className="cal-empty-day">На этот день ничего не запланировано</div>
              ) : (
                <>
                  {sel.events.map(ev => (
                    <div className="cal-row" key={`ev${ev.id}`}>
                      {ev.photo_url
                        ? <img className="cal-row-thumb" src={ev.photo_url} alt="" onClick={() => setLightbox(ev.photo_url)} />
                        : <span className="cal-row-emoji">{ev.emoji || '📅'}</span>}
                      <div className="cal-row-mid">
                        <div className="cal-row-name">{ev.title}</div>
                        {ev.description && <div className="cal-row-sub">{ev.description}</div>}
                      </div>
                      <span className="cal-row-tag ev">Событие</span>
                      {ev.user_id === session.user.id && (
                        <button className="cal-del" onClick={() => deleteEvent(ev.id)} aria-label="Удалить"><IcoTrash /></button>
                      )}
                    </div>
                  ))}
                  {sel.photos.map(p => (
                    <div className="cal-row" key={`ph${p.id}`}>
                      {(p.thumb_url || p.photo_url)
                        ? <img className="cal-row-thumb" src={p.thumb_url || p.photo_url} alt="" onClick={() => setLightbox(p.photo_url || p.thumb_url)} />
                        : <span className="cal-row-emoji">📷</span>}
                      <div className="cal-row-mid">
                        <div className="cal-row-name">{p.title || 'Момент'}</div>
                        {p.place && <div className="cal-row-sub">{p.place}</div>}
                      </div>
                      <span className="cal-row-tag ph">Фото</span>
                    </div>
                  ))}
                  {sel.plans.map(p => (
                    <div className="cal-row" key={`pl${p.id}`}>
                      <span className="cal-check"><IcoCheck /></span>
                      <div className="cal-row-mid">
                        <div className="cal-row-name">{p.title}</div>
                        <div className="cal-row-sub">Выполнено</div>
                      </div>
                      <span className="cal-row-tag pl">План</span>
                    </div>
                  ))}
                </>
              )}

              {memories.length > 0 && (
                <div className="cal-memories">
                  <div className="cal-mem-title">В этот день раньше</div>
                  {memories.map((mm, i) => {
                    const it = mm.it
                    const yr = Number(keyOf(mm.t === 'e' ? it.event_date : it.memory_date || it.created_at).slice(0,4))
                    const img = mm.t === 'e' ? it.photo_url : (it.thumb_url || it.photo_url)
                    return (
                      <div className="cal-row" key={`mem${i}`}>
                        {img
                          ? <img className="cal-row-thumb" src={img} alt="" onClick={() => setLightbox(mm.t === 'e' ? it.photo_url : (it.photo_url || it.thumb_url))} />
                          : <span className="cal-row-emoji">{mm.t === 'e' ? (it.emoji || '📅') : '📷'}</span>}
                        <div className="cal-row-mid">
                          <div className="cal-row-name">{it.title || 'Момент'}</div>
                          <div className="cal-row-sub">{yr}</div>
                        </div>
                        <span className="cal-row-tag ph">{new Date().getFullYear() - yr} {yearsWord(new Date().getFullYear() - yr)} назад</span>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {lightbox && createPortal(
        <div className="cal-lightbox" onClick={() => setLightbox(null)}>
          <button className="cal-lightbox-close" onClick={() => setLightbox(null)}><IcoClose /></button>
          <img src={lightbox} alt="" onClick={e => e.stopPropagation()} />
          <div className="cal-lightbox-hint">нажмите, чтобы закрыть</div>
        </div>,
        document.body
      )}

      {showModal && (
        <div className="modal-overlay" onClick={e => { if (e.target === e.currentTarget) setShowModal(false) }}>
          <div className="modal" role="dialog" aria-modal="true" aria-label="Новое событие">
            <div className="modal-handle" />
            <button className="modal-close" aria-label="Закрыть" onClick={() => setShowModal(false)}><IcoClose/></button>
            <h2 className="modal-title">Новое событие</h2>
            <form onSubmit={handleSubmit}>
              <div className="form-group">
                <label className="form-label" htmlFor="event-title">Название</label>
                <input id="event-title" className="form-input" type="text" placeholder="Наше первое свидание" value={title} onChange={e => setTitle(e.target.value)} required />
              </div>
              <div className="form-group">
                <label className="form-label" htmlFor="event-date">Дата</label>
                <input id="event-date" className="form-input" type="date" value={eventDate} onChange={e => setEventDate(e.target.value)} required />
              </div>
              <div className="form-group">
                <label className="form-label" htmlFor="event-note">Описание</label>
                <textarea id="event-note" className="form-textarea" placeholder="Место, время или другие детали" value={description} onChange={e => setDescription(e.target.value)} />
              </div>
              <details className="form-group">
                <summary className="form-label">Значок события {emoji}</summary>
                <div className="emoji-select">
                  {EMOJIS.map(e => (
                    <button key={e} type="button" className={`emoji-option${emoji === e ? ' selected' : ''}`} onClick={() => setEmoji(e)}>{e}</button>
                  ))}
                </div>
              </details>
              <div className="form-group">
                <label className="form-label">Фото</label>
                <label className="form-file-label">
                  <IcoCamera /> {photo ? photo.name : 'Выбрать фото'}
                  <input type="file" accept="image/*" onChange={handlePhotoSelect} />
                </label>
                {photoPreview && <img className="photo-preview" src={photoPreview} alt="Preview" />}
              </div>
              <button className="form-submit" type="submit" disabled={saving}>
                {saving ? 'Сохраняем...' : 'Сохранить'}
              </button>
            </form>
          </div>
        </div>
      )}
    </>
  )
}
