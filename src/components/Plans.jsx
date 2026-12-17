import { pairRows } from '../lib/pairRows'
import { HugNotice, usePair } from './Pair'
import { ideaDecks } from '../lib/dateIdeas'
import { useBackLayer } from '../hooks/useBack'
import { useState, useEffect, useRef, useCallback } from 'react'
import { Plus, Check, X, Dices, Shuffle, Pencil, Trash2, ListChecks, Heart, Plane, Sparkles, Bookmark } from 'lucide-react'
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

function Sheet({ heading, close, busy, children }) {
  useBackLayer(true, () => { if (!busy) close() })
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
      <HugNotice/>
      {children}
    </div>
  </dialog>
}

function Ideas({ plans, choose }) {
  const [decks] = useState(() => ideaDecks(plans))
  const [setting, setSetting] = useState(Object.keys(decks)[0])
  const [positions, setPositions] = useState({})
  const items = decks[setting]
  const index = positions[setting] || 0
  const idea = items[index]
  return <>
    <div className="plan-options">
      {Object.keys(decks).map(key => <button key={key} aria-pressed={key === setting}
        onClick={() => setSetting(key)}>{key}</button>)}
    </div>
    {idea ? <>
      <div className="idea-card" key={idea[2]} aria-live="polite">
        <Dices size={34}/>
        <h3>{idea[0]}</h3>
        <p>{idea[1]}</p>
      </div>
      <button className="plan-primary" onClick={() => choose({title:idea[2], category:'date'})}>
        <Plus size={18}/>В планы
      </button>
      {items.length > 1 && <button onClick={() => setPositions({...positions, [setting]:(index+1)%items.length})}>
        <Shuffle size={17}/>Ещё идея
      </button>}
    </> : <p>Все идеи из этой подборки уже в планах. Выберите другую.</p>}
  </>
}

export default function Plans({ session, profile, initialIdeas }) {
  const uid = session.user.id
  const pid = profile?.partner_id
  const {snapshots} = usePair()
  const [plans, setPlans] = useState(() => snapshots.read('plans') || [])
  const [loading, setLoading] = useState(() => !snapshots.read('plans'))
  const [loadError, setLoadError] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(null)
  const [sheet, setSheet] = useState(initialIdeas ? 'ideas' : null)
  const [draft, setDraft] = useState({})
  const [done, setDone] = useState(false)
  const [filter, setFilter] = useState('all')
  const createId = useRef(null)
  const generation = useRef(0)
  const channel = useRef(null)

  const load = useCallback(async (force = false) => {
    if (document.hidden) return
    const request = ++generation.current
    try {
      const data = await pairRows(snapshots,'plans',uid,pid,force === true)
      if (request !== generation.current || !data) return
      setLoadError(false)
      setPlans(data)
    } catch { if (request === generation.current) setLoadError(true) }
    finally { if (request === generation.current) setLoading(false) }
  }, [uid, pid, snapshots])

  useEffect(() => {
    const cancelRequests = () => { generation.current++ }
    load()
    const ch = supabase.channel('plans:' + [uid, pid].sort().join(':'))
      .on('broadcast', { event: 'changed' }, () => { snapshots.forget('pending'); load(true) }).subscribe()
    channel.current = ch
    const timer = setInterval(load, 15000)
    window.addEventListener('focus', load)
    window.addEventListener('online', load)
    document.addEventListener('visibilitychange', load)
    return () => {
      cancelRequests()
      clearInterval(timer)
      window.removeEventListener('focus', load)
      window.removeEventListener('online', load)
      document.removeEventListener('visibilitychange', load)
      supabase.removeChannel(ch)
    }
  }, [load, uid, pid, snapshots])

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
          snapshots.forget('pending')
          load(true)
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
      snapshots.forget('plans','pending')
      setPlans(prev => mode === 'remove' ? prev.filter(p => p.id !== row.id)
        : prev.some(p => p.id === row.id) ? prev.map(p => p.id === row.id ? row : p) : [row, ...prev])
      setSheet(null)
      if (mode === 'create' || mode === 'edit') {
        setDone(!!row.completed)
        setFilter('all')
        document.querySelector('.app-content')?.scrollTo(0, 0)
      }
      if (mode === 'create' && pid) {
        sendPushNotification(profile?.name || 'Партнёр', 'Новый совместный план', pid, uid).catch(() => {})
      }
      channel.current?.send({ type: 'broadcast', event: 'changed', payload: {} })
      load(true)
    } catch {
      setError('Изменения не подтверждены. Проверьте соединение и повторите.')
      load(true)
    } finally { setBusy(null) }
  }

  const pending = plans.filter(p => !p.completed)
  const count = plans.length - pending.length
  const visible = plans.filter(p => !!p.completed === done && (filter === 'all' || p.category === filter))
  const alert = error && <p role="alert">{error}</p>
  return <section className="pair-plans">
    <header className="page-head">
      <h1>Планы</h1>
      <button className="plan-primary" onClick={() => open('create')} disabled={!!busy}><Plus size={17}/> Добавить</button>
    </header>
    {plans.length > 0 && <div className="plan-progress">
      <span>Выполнено <span className="plan-count" key={count}>{count}</span> из {plans.length}</span>
      <progress aria-label="Прогресс" max={plans.length} value={count}/>
    </div>}
    <div className="plan-tabs">
      <button aria-pressed={!done} onClick={() => setDone(false)}>В планах <b>{pending.length}</b></button>
      <button aria-pressed={done} onClick={() => setDone(true)}>Готово <b>{count}</b></button>
    </div>
    <div className="plan-options">
      {[{ value:'all', label:'Все' }, ...CATEGORIES].map(c =>
        <button key={c.value} aria-pressed={filter === c.value} onClick={() => setFilter(c.value)}>{c.label}</button>)}
    </div>
    {!done && (filter === 'all' || filter === 'date') && <button className="ideas-button"
      onClick={() => open('ideas')} disabled={!!busy}><Dices size={19}/>Идея для свидания</button>}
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
      <ListChecks size={32}/>
      <h2>{filter !== 'all' ? 'Здесь пока пусто' : done ? 'Здесь будут выполненные планы' : plans.length ? 'Вы всё успели!' : 'Пока нет планов'}</h2>
      <p>{done ? 'Отметьте галочкой то, что уже сделали вместе.' : 'Добавьте место, куда хотите сходить вместе.'}</p>
      <button onClick={() => filter !== 'all' ? setFilter('all') : done ? setDone(false) : open('create')}>
        {filter !== 'all' ? 'Все категории' : done ? 'К планам' : 'Добавить план'}
      </button>
    </div>}
    {sheet === 'ideas' ? <Sheet heading="Идея для свидания" close={() => open(null)}>
      {loading ? <p role="status">Подбираем идеи…</p> :
        <Ideas plans={plans} choose={idea => open('create',idea)}/>}
    </Sheet> : sheet && <Sheet key={sheet} heading={{ create:'Новый план', edit:'Изменить план', remove:'Удалить план?' }[sheet]}
      busy={busy} close={() => open(null)}>
      {sheet === 'remove' ? <>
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
