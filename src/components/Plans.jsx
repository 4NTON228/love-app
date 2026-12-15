import { useState, useEffect, useRef, useCallback } from 'react'
import { Plus, Check, X, Pencil, Trash2, Shuffle, ChevronRight, Heart, Plane, Sparkles, Bookmark } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { sendPushNotification } from '../lib/push'
import './Plans.css'

const icons = { dream: Sparkles, travel: Plane, date: Heart, other: Bookmark }
const CATEGORIES = [
  { value: 'dream',  label: 'Мечта',        color: '#8B1A2C', bg: 'rgba(139,26,44,0.12)' },
  { value: 'travel', label: 'Путешествие',   color: '#4a8fe7', bg: 'rgba(74,143,231,0.12)' },
  { value: 'date',   label: 'Свидание',      color: '#e8a225', bg: 'rgba(232,162,37,0.12)' },
  { value: 'other',  label: 'Другое',        color: '#6b6b6b', bg: 'rgba(107,107,107,0.1)'  },
]

function getCat(value) {
  return CATEGORIES.find(c => c.value === value) || CATEGORIES[0]
}

// SVG confetti shapes (no emoji)
const CONFETTI_ITEMS = [
  { x:8,  shape:'heart',   s:14, c:'#C8334A', dur:1.0, del:0.00 },
  { x:18, shape:'star',    s:10, c:'#f7a8c4', dur:0.9, del:0.05 },
  { x:28, shape:'diamond', s:12, c:'#8B1A2C', dur:1.1, del:0.10 },
  { x:38, shape:'heart',   s:10, c:'#ff8fab', dur:0.8, del:0.15 },
  { x:48, shape:'star',    s:14, c:'#ffb6d9', dur:1.2, del:0.00 },
  { x:58, shape:'diamond', s:9,  c:'#C8334A', dur:0.9, del:0.08 },
  { x:68, shape:'heart',   s:12, c:'#8B1A2C', dur:1.0, del:0.12 },
  { x:78, shape:'star',    s:11, c:'#f7a8c4', dur:0.85,del:0.04 },
  { x:88, shape:'diamond', s:13, c:'#8B1A2C', dur:1.1, del:0.18 },
  { x:13, shape:'star',    s:9,  c:'#ff8fab', dur:0.95,del:0.22 },
  { x:23, shape:'heart',   s:11, c:'#ffb6d9', dur:1.05,del:0.07 },
  { x:33, shape:'diamond', s:8,  c:'#C8334A', dur:0.9, del:0.13 },
  { x:43, shape:'star',    s:13, c:'#8B1A2C', dur:1.2, del:0.03 },
  { x:53, shape:'heart',   s:10, c:'#f7a8c4', dur:0.85,del:0.20 },
  { x:63, shape:'diamond', s:12, c:'#8B1A2C', dur:1.0, del:0.09 },
  { x:73, shape:'star',    s:10, c:'#ff8fab', dur:0.95,del:0.16 },
  { x:83, shape:'heart',   s:14, c:'#ffb6d9', dur:1.1, del:0.01 },
  { x:93, shape:'diamond', s:9,  c:'#C8334A', dur:0.9, del:0.24 },
]
const STAR_PATH    = 'M10 0L11.8 7.2L19 10L11.8 12.8L10 20L8.2 12.8L1 10L8.2 7.2Z'
const HEART_PATH_S = 'M10 16.5C10 16.5 1.5 10 1.5 4.5C1.5 2.2 3.4 0.5 5.8 0.5C7.3 0.5 8.6 1.3 10 2.8C11.4 1.3 12.7 0.5 14.2 0.5C16.6 0.5 18.5 2.2 18.5 4.5C18.5 10 10 16.5 10 16.5Z'

function ConfettiShape({ shape, size, color }) {
  if (shape === 'heart')
    return <svg viewBox="0 0 20 18" width={size} height={size * 0.9} fill={color}><path d={HEART_PATH_S}/></svg>
  if (shape === 'star')
    return <svg viewBox="0 0 20 20" width={size} height={size} fill={color}><path d={STAR_PATH}/></svg>
  return (
    <svg viewBox="0 0 12 16" width={size * 0.7} height={size} fill={color}>
      <path d="M6 0 L12 6 L6 16 L0 6 Z"/>
    </svg>
  )
}

function Confetti({ active }) {
  if (!active) return null
  return (
    <div style={{ position: 'fixed', inset: 0, pointerEvents: 'none', zIndex: 300, overflow: 'hidden' }}>
      <style>{`
        @keyframes confettiFall {
          0%   { transform: translateY(-10px) rotate(0deg);   opacity: 1; }
          100% { transform: translateY(110vh) rotate(720deg); opacity: 0; }
        }
      `}</style>
      {CONFETTI_ITEMS.map((it, i) => (
        <div key={i} style={{ position: 'absolute', left: `${it.x}%`, top: 0, animation: `confettiFall ${it.dur}s ${it.del}s ease-in forwards` }}>
          <ConfettiShape shape={it.shape} size={it.s} color={it.c} />
        </div>
      ))}
    </div>
  )
}

const DATE_IDEAS = {
  free: [
    'Устроить прогулку и по очереди выбирать повороты монеткой',
    'Составить плейлист из пяти песен друг для друга',
    'Переснять вашу первую совместную фотографию',
    'Записать видеописьмо себе через год',
    'Показать друг другу по три любимых места детства на карте',
    'Встретить закат с домашним чаем в термосе',
  ],
  out: [
    'Купить ингредиенты для домашней пиццы и устроить вечер итальянского кино',
    'Выбрать друг другу по книге в букинистическом магазине',
    'Купить один десерт на двоих и нарисовать портреты друг друга в кафе',
    'Собрать набор для пикника из пяти продуктов любимого цвета',
    'Купить глину для лепки и сделать друг другу маленькие талисманы',
  ],
}
for (const [group, ideas] of Object.entries(DATE_IDEAS)) {
  DATE_IDEAS[group] = ideas.map((title, index) => ({ title, id: group + index }))
}

function Sheet({ heading, close, busy, children }) {
  const ref = useRef(null)
  useEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return <dialog className="plan-sheet" aria-labelledby="plan-heading" ref={ref}
    onCancel={e => { e.preventDefault(); if (!busy) close() }}
    onClick={e => { if (!busy && e.target === ref.current) close() }}>
    <div>
      <header><h2 id="plan-heading">{heading}</h2><button aria-label="Закрыть" disabled={busy} onClick={close}><X/></button></header>
      {children}
    </div>
  </dialog>
}

export default function Plans({ session, profile, darkMode }) {
  const uid = session.user.id
  const pid = profile?.partner_id
  const [plans, setPlans] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(null)
  const [sheet, setSheet] = useState(null)
  const [draft, setDraft] = useState({})
  const [done, setDone] = useState(false)
  const [filter, setFilter] = useState('all')
  const [confetti, setConfetti] = useState(false)
  const createId = useRef(null)
  const [pick, setPick] = useState(null)
  const [budget, setBudget] = useState('ours')
  const generation = useRef(0)
  const channel = useRef(null)
  const party = useRef(null)

  const load = useCallback(async () => {
    if (document.hidden) return
    const request = ++generation.current
    const { data, error } = await supabase.from('plans').select('*')
      .in('user_id', [uid, pid].filter(Boolean)).order('created_at', { ascending: false })
    if (request !== generation.current) return
    setLoading(false)
    setLoadError(!!error)
    if (!error) setPlans(data)
  }, [uid, pid])

  useEffect(() => {
    const cancelRequests = () => { generation.current++ }
    load()
    const ch = supabase.channel('plans:' + [uid, pid].sort().join(':'))
      .on('broadcast', { event: 'changed' }, load).subscribe()
    channel.current = ch
    const timer = setInterval(load, 15000)
    window.addEventListener('focus', load)
    window.addEventListener('online', load)
    document.addEventListener('visibilitychange', load)
    return () => {
      cancelRequests()
      clearInterval(timer)
      clearTimeout(party.current)
      window.removeEventListener('focus', load)
      window.removeEventListener('online', load)
      document.removeEventListener('visibilitychange', load)
      supabase.removeChannel(ch)
    }
  }, [load, uid, pid])

  function open(mode, plan) {
    setError('')
    if (mode === 'create') createId.current = crypto.randomUUID()
    setDraft(plan || { title: '', category: filter === 'all' ? 'dream' : filter })
    setSheet(mode)
  }

  async function change(mode, plan) {
    if (busy) return
    setBusy(plan.id || 'create')
    setError('')
    try {
      const fields = { title: plan.title.trim(), category: plan.category }
      const table = supabase.from('plans')
      const result = mode === 'toggle'
        ? await supabase.rpc('love_plan_done', { p_id: plan.id, p_done: !plan.completed })
        : await (mode === 'create'
          ? table.insert({ ...fields, id:createId.current, user_id: uid })
          : (mode === 'remove' ? table.delete() : table.update(fields))
              .eq('id', plan.id).eq('user_id', uid)).select().single()
      if (mode === 'create' && result.error?.code === '23505') {
        // Lost acknowledgment after a successful insert. Keep any revised draft.
        const { data: saved } = await supabase.from('plans').select('*').eq('id', createId.current).eq('user_id',uid).single()
        if (saved) {
          load()
          if (saved.title === fields.title && saved.category === fields.category) {
            setFilter('all')
            setDone(!!saved.completed)
            setSheet(null)
          } else {
            open('edit', {...saved,...fields})
            setError('План уже добавлен. Сохраните изменения в нём.')
          }
          return
        }
      }
      const row = Array.isArray(result.data) ? result.data[0] : result.data
      if (result.error || !row?.id) throw new Error()
      generation.current++
      setPlans(prev => mode === 'remove' ? prev.filter(p => p.id !== row.id)
        : prev.some(p => p.id === row.id) ? prev.map(p => p.id === row.id ? row : p) : [row, ...prev])
      setSheet(null)
      if (mode === 'create' || mode === 'edit') {
        setDone(!!row.completed)
        setFilter('all')
        document.querySelector('.app-content')?.scrollTo(0, 0)
      }
      if (mode === 'toggle' && row.completed && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        clearTimeout(party.current)
        setConfetti(true)
        party.current = setTimeout(() => setConfetti(false), 1800)
      }
      if (mode === 'create' && pid) {
        sendPushNotification(profile?.name || 'Партнёр', 'Новый совместный план', pid, uid).catch(() => {})
      }
      channel.current?.send({ type: 'broadcast', event: 'changed', payload: {} })
      load()
    } catch {
      setError('Изменения не подтверждены. Проверьте соединение и повторите.')
      load()
    } finally { setBusy(null) }
  }

  const pending = plans.filter(p => !p.completed)
  const count = plans.length - pending.length
  const options = budget === 'ours' ? pending : DATE_IDEAS[budget]
  const chosen = options.find(p => p.id === pick)
  function draw() {
    const pool = options.length > 1 ? options.filter(p => p.id !== pick) : options
    if (pool.length) setPick(pool[Math.floor(Math.random() * pool.length)].id)
  }
  const visible = plans.filter(p => !!p.completed === done && (filter === 'all' || p.category === filter))
  const alert = error && <p role="alert">{error}</p>
  return <section className={'pair-plans' + (darkMode ? ' night' : '')}>
    <Confetti active={confetti}/>
    <header>
      <h1>Наши планы</h1>
      <button className="plan-primary" onClick={() => open('create')} disabled={!!busy}><Plus size={17}/> Добавить</button>
    </header>
    <button className="plan-jar" onClick={() => { setPick(null); setBudget(pending.length ? 'ours' : 'free'); open('ideas') }}>
      <svg width="86" height="90" viewBox="0 0 86 90" aria-hidden="true">
        <g transform="rotate(-12 44 45)" stroke="#ffdfcd" strokeWidth="1.6" strokeLinejoin="round">
          <rect x="23" y="21" width="40" height="8" rx="3" fill="#d97877"/>
          <path d="M27 29 Q27 35 21 38 Q17 40 17 48 V72 Q17 80 25 80 H61 Q69 80 69 72 V48 Q69 40 65 38 Q59 35 59 29Z" fill="#fff" fillOpacity=".15"/>
          <path d="M24 67L32 44 47 50 38 73Z" fill="#ef8499"/>
          <path d="M38 61L56 45 64 59 45 74Z" fill="#ffceb2"/>
          <path d="M43 69C12 50 39 42 43 54C50 40 72 54 43 69" fill="#c13058"/>
          <path d="M23 45V54M26 33H60" strokeLinecap="round"/>
        </g>
        <path fill="#ffe2b1" d="M9 29l2 5 5 2-5 2-2 5-2-5-5-2 5-2zm62-21 2 7 7 2-7 2-2 7-2-7-7-2 7-2z"/>
        <path fill="#ffadbe" d="M32 17C15 9 25 1 31 8C35 -2 48 6 32 17"/>
      </svg>
      <span><strong>Банка желаний</strong><small>Выбрать идею для двоих</small></span><ChevronRight size={20}/>
    </button>
    {plans.length > 0 && <div className="plan-progress">
      <span>Вместе сделали {count} из {plans.length}</span>
      <progress aria-label="Прогресс" max={plans.length} value={count}/>
    </div>}
    <div className="plan-tabs">
      <button aria-pressed={!done} onClick={() => setDone(false)}>Хотим <b>{pending.length}</b></button>
      <button aria-pressed={done} onClick={() => setDone(true)}>Сделали <b>{count}</b></button>
    </div>
    <div className="plan-options">
      {[{ value:'all', label:'Все' }, ...CATEGORIES].map(c =>
        <button key={c.value} aria-pressed={filter === c.value} onClick={() => setFilter(c.value)}>{c.label}</button>)}
    </div>
    {loadError && <p role="alert">Не удалось обновить планы. <button onClick={load}>Повторить</button></p>}
    {!sheet && alert}
    {loading ? <p>Загружаем планы…</p> : visible.map(plan => {
      const cat = getCat(plan.category)
      const Icon = icons[cat.value]
      return <article className="plan-row" key={plan.id}>
        <button className="plan-check" role="checkbox" aria-checked={!!plan.completed} aria-label={plan.title}
          disabled={!!busy} onClick={() => change('toggle', plan)}>
          <span>{busy === plan.id ? '…' : plan.completed && <Check size={16}/>}</span>
        </button>
        <div>
          <div className="plan-title">{plan.title}</div>
          <small><Icon size={14}/>{cat.label}
            {plan.completed_at && ' · ' + new Date(plan.completed_at).toLocaleDateString('ru', {day:'numeric', month:'short'})}
          </small>
        </div>
        {plan.user_id === uid && <button aria-label="Изменить план" disabled={!!busy} onClick={() => open('edit', plan)}><Pencil size={16}/></button>}
      </article>
    })}
    {!loading && !loadError && !visible.length && <div className="plan-empty">
      <Heart size={30}/>
      <h2>{filter !== 'all' ? 'Здесь пока пусто' : done ? 'Здесь будут ваши воспоминания' : plans.length ? 'Вы всё успели!' : 'О чём вы мечтаете?'}</h2>
      <p>{done ? 'Отметьте галочкой то, что уже сделали вместе.' : 'Запланируйте свидание или маленькое приключение.'}</p>
      <button onClick={() => filter !== 'all' ? setFilter('all') : done ? setDone(false) : open('create')}>
        {filter !== 'all' ? 'Все категории' : done ? 'К планам' : 'Добавить план'}
      </button>
    </div>}
    {sheet && <Sheet key={sheet} heading={{ ideas:'Банка желаний', create:'Новый план', edit:'Изменить план', remove:'Удалить план?' }[sheet]}
      busy={busy} close={() => open(null)}>
      {sheet === 'ideas' ? <>
        <div className="plan-options">
          {Object.entries({ours:'Свои планы', free:'Без затрат', out:'До 1 500 ₽'}).map(([id,label]) =>
            <button key={id} aria-pressed={budget === id} onClick={() => {setPick(null);setBudget(id)}}>{label}</button>)}
        </div>
        <div className="date-choice">{chosen?.title || (options.length ? 'Доверьте выбор случаю' : 'Добавьте планы или выберите готовую идею')}</div>
        {options.length > 0 && <button className="plan-primary" disabled={!!chosen && options.length === 1} onClick={draw}>
          <Shuffle size={17}/>{chosen ? 'Ещё вариант' : 'Выбрать наугад'}
        </button>}
        {chosen && budget !== 'ours' && <button onClick={() => open('create',{title:chosen.title,category:'date'})}>В планы</button>}
        {chosen && budget === 'ours' && <button disabled={!!busy} onClick={() => change('toggle',chosen)}>Отметить выполненным</button>}
      </> : sheet === 'remove' ? <>
        <p>{draft.title}</p>
        <button disabled={!!busy} className="plan-primary" onClick={() => change('remove', draft)}>Удалить</button>
        <button onClick={() => open('edit',draft)} disabled={!!busy}>Отмена</button>
      </> : <form onSubmit={e => {e.preventDefault(); if (draft.title.trim()) change(sheet,draft)}}>
        <textarea autoFocus className="form-input" aria-label="Название плана" rows="3" placeholder="Например, встретить рассвет у воды"
          value={draft.title} disabled={!!busy} onChange={e => setDraft({...draft,title:e.target.value})}/>
        <div className="plan-options">{CATEGORIES.map(c =>
          <button type="button" key={c.value} aria-pressed={draft.category === c.value}
            onClick={() => setDraft({...draft,category:c.value})}>{c.label}</button>)}</div>
        <button className="plan-primary" disabled={!!busy || !draft.title.trim()}>{busy ? 'Сохраняем…' : 'Сохранить'}</button>
        {sheet === 'edit' && <button type="button" disabled={!!busy} onClick={() => open('remove', draft)}><Trash2 size={16}/>Удалить план</button>}
      </form>}
      {alert}
    </Sheet>}
  </section>
}
