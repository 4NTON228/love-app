import { toast } from '../lib/helpers'
import { useState, useEffect, useCallback } from 'react'
import { supabase } from '../lib/supabase'
import { sendPushNotification } from '../lib/push'

/* ── SVG icons ── */
function IcoTrash() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="3 6 5 6 21 6"/>
      <path d="M19 6l-1 14H6L5 6"/>
      <path d="M10 11v6M14 11v6"/>
      <path d="M9 6V4h6v2"/>
    </svg>
  )
}
function IcoCheck() {
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="20 6 9 17 4 12"/>
    </svg>
  )
}
function IcoList() {
  return (
    <svg viewBox="0 0 60 60" width="48" height="48" fill="none" stroke="rgba(255,255,255,0.3)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <rect x="6" y="8" width="48" height="44" rx="6"/>
      <line x1="18" y1="22" x2="46" y2="22"/>
      <line x1="18" y1="32" x2="46" y2="32"/>
      <line x1="18" y1="42" x2="36" y2="42"/>
      <circle cx="12" cy="22" r="2" fill="rgba(255,255,255,0.3)" stroke="none"/>
      <circle cx="12" cy="32" r="2" fill="rgba(255,255,255,0.3)" stroke="none"/>
      <circle cx="12" cy="42" r="2" fill="rgba(255,255,255,0.3)" stroke="none"/>
    </svg>
  )
}
function IcoPlus() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
      <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
    </svg>
  )
}
function LoadingHeart() {
  return (
    <svg viewBox="0 0 60 56" width="48" height="44" fill="none">
      <path d="M30 52C30 52 3 35 3 16C3 8 9.5 2 18 2C22.5 2 26.5 4.5 30 9C33.5 4.5 37.5 2 42 2C50.5 2 57 8 57 16C57 35 30 52 30 52Z"
        fill="rgba(200,51,74,0.4)"/>
      <style>{`@keyframes hbLoad{0%,100%{transform:scale(1)}50%{transform:scale(1.15)}}.hbL{animation:hbLoad 1.2s ease-in-out infinite;transform-origin:center}`}</style>
      <g className="hbL">
        <path d="M30 52C30 52 3 35 3 16C3 8 9.5 2 18 2C22.5 2 26.5 4.5 30 9C33.5 4.5 37.5 2 42 2C50.5 2 57 8 57 16C57 35 30 52 30 52Z"
          fill="none" stroke="rgba(200,51,74,0.6)" strokeWidth="2"/>
      </g>
    </svg>
  )
}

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

export default function Plans({ session, profile }) {
  const uid = session?.user?.id
  const pid = profile?.partner_id
  const [plans, setPlans] = useState([])
  const [showModal, setShowModal] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [confetti, setConfetti] = useState(false)
  const [filterCat, setFilterCat] = useState('all')
  const [pick, setPick] = useState(null)
  const [budget, setBudget] = useState('ours')
  const [busyPlan, setBusyPlan] = useState(null)

  const [title, setTitle] = useState('')
  const [category, setCategory] = useState('dream')

  const loadPlans = useCallback(async () => {
    const ids = [uid, pid].filter(Boolean)
    const q = supabase.from('plans').select('*')
      .order('created_at', { ascending: false })
    const { data } = ids.length === 1
      ? await q.eq('user_id', ids[0])
      : await q.in('user_id', ids)
    setPlans(data || [])
    setLoading(false)
  }, [uid, pid])

  useEffect(() => { loadPlans() }, [loadPlans])

  async function handleSubmit(e) {
    e.preventDefault()
    if (!title.trim() || saving) return
    setSaving(true)
    const { error } = await supabase.from('plans').insert({ user_id: session.user.id, title: title.trim(), category })
    if (!error) {
      setTitle(''); setCategory('dream'); setShowModal(false); loadPlans()
      if (profile?.partner_id) {
        sendPushNotification(
          `🗺️ ${profile?.name || 'Партнёр'} · Новый план`,
          `${title}`,
          profile.partner_id,
          session.user.id
        ).catch(() => {})
      }
    }
    if (error) toast.error('Не удалось сохранить план. Попробуйте ещё раз.')
    setSaving(false)
  }

  async function toggleComplete(plan) {
    if (busyPlan) return
    setBusyPlan(plan.id)
    const completed = !plan.completed
    const completed_at = completed ? new Date().toISOString() : null
    const { error } = await supabase.from('plans').update({ completed, completed_at }).eq('id', plan.id).select('id').single()
    if (error) toast.error('Не удалось обновить план')
    else {
      setPlans(prev => prev.map(p => p.id === plan.id ? { ...p, completed, completed_at } : p))
      if (completed) {
        setConfetti(true)
        setTimeout(() => setConfetti(false), 2000)
      }
    }
    setBusyPlan(null)
  }

  async function deletePlan(id) {
    if (!confirm('Удалить этот план?')) return
    const { error } = await supabase.from('plans').delete().eq('id', id).select('id').single()
    if (error) return toast.error('Не удалось удалить план')
    loadPlans()
  }

  const options = budget === 'ours' ? plans.filter(p => !p.completed) : DATE_IDEAS[budget]
  const chosen = options.find(p => p.id === pick)
  function draw() {
    const pool = options.length > 1 ? options.filter(p => p.id !== pick) : options
    if (pool.length) setPick(pool[Math.floor(Math.random() * pool.length)].id)
  }

  const visiblePlans = filterCat === 'all' ? plans : plans.filter(p => p.category === filterCat)
  const completedCount = plans.filter(p => p.completed).length
  const totalCount = plans.length
  const progress = totalCount > 0 ? (completedCount / totalCount * 100) : 0

  return (
    <>
      <style>{`
        .date-jar { margin: 0 16px 22px; background:radial-gradient(ellipse at 100% 0%,#85374a,#381323 70%); padding:18px 16px; border-radius:24px; color:#fff; }
        .date-jar-heading { font-family: var(--font-display, Georgia),serif; font-size:25px; margin-bottom:13px; }
        .date-options { display:flex; flex-wrap:wrap; gap:6px; }
        .date-options button { background:#ffffff10; color:#fff; border:1px solid #ffffff3b; border-radius:50px; font-size:13px; padding:10px 13px; }
        .date-options button[aria-pressed] { padding:9px; font-size:12px; }
        .date-options button[aria-pressed=true], .date-options .date-add { background:#ffdfdf; color:#6b1636; }
        .date-options button:disabled { opacity:.5; }
        .date-choice { margin:16px 0; font-size:15px; line-height:1.4; overflow-wrap:anywhere; }
        .plans-wrap { padding: 0 0 120px; }
        .plans-header {
          background: linear-gradient(175deg, #0D0305 0%, #220810 38%, #46101F 68%, #2E0C18 100%);
          padding: 60px 20px 28px;
          border-radius: 0 0 36px 36px;
          margin-bottom: 20px;
          box-shadow: 0 16px 60px rgba(14,3,8,0.75), 0 4px 20px rgba(0,0,0,0.5);
          overflow: hidden;
          position: relative;
        }
        .plans-header::after {
          content: '';
          position: absolute; inset: 0; border-radius: inherit;
          background: radial-gradient(ellipse at 50% 0%, rgba(200,51,74,0.38) 0%, transparent 65%);
          pointer-events: none;
        }
        .plans-header-title {
          font-family: var(--font-display);
          font-size: 26px;
          color: white;
          text-shadow: 0 1px 3px rgba(0,0,0,0.3);
          margin-bottom: 12px;
        }
        .plans-progress-bg {
          width: 100%;
          height: 10px;
          background: rgba(255,255,255,0.2);
          border-radius: 99px;
          overflow: hidden;
          margin-bottom: 6px;
        }
        .plans-progress-fill {
          height: 100%;
          border-radius: 99px;
          background: linear-gradient(90deg, var(--blush-2, #F2D0D6), var(--blush, #FBF0F2));
          transition: width 0.8s cubic-bezier(0.34,1.56,0.64,1);
          position: relative; overflow: hidden;
        }
        .plans-progress-fill::after {
          content: '';
          position: absolute; inset: 0;
          background: linear-gradient(90deg, transparent 0%, rgba(255,255,255,0.55) 50%, transparent 100%);
          animation: shimmer 2s ease-in-out infinite;
        }
        .plans-progress-label {
          font-family: var(--font-body);
          font-size: 13px;
          color: rgba(255,255,255,0.75);
          margin-bottom: 14px;
        }
        .plans-add-btn {
          background: rgba(255,255,255,0.2);
          backdrop-filter: blur(8px);
          border: 1.5px solid rgba(255,255,255,0.3);
          border-radius: 14px;
          color: white;
          font-family: var(--font-body);
          font-weight: 700;
          font-size: 14px;
          padding: 12px 24px;
          cursor: pointer;
          display: inline-flex;
          align-items: center;
          gap: 6px;
        }

        .plans-filter {
          display: flex;
          gap: 8px;
          padding: 0 16px;
          margin-bottom: 14px;
          overflow-x: auto;
          -webkit-overflow-scrolling: touch;
          scrollbar-width: none;
        }
        .plans-filter::-webkit-scrollbar { display: none; }
        .plans-filter-btn {
          flex-shrink: 0;
          background: var(--bg-card);
          border: 1.5px solid transparent;
          border-radius: 20px;
          padding: 6px 14px;
          font-family: var(--font-body);
          font-size: 12px;
          font-weight: 600;
          color: var(--text-muted);
          cursor: pointer;
          box-shadow: var(--shadow);
          transition: all 0.2s;
          white-space: nowrap;
        }
        .plans-filter-btn.active {
          border-color: var(--rose, #C8334A);
          color: var(--rose, #C8334A);
          background: rgba(200,51,74,0.06);
        }
        .app.dark .plans-filter-btn { background: var(--surface-2, #1E0A10); }
        .app.dark .plans-filter-btn.active { background: rgba(200,51,74,0.12); }

        .plan-list { padding: 0 14px; }
        .plan-item-new {
          background: var(--bg-card, #ffffff);
          border: 1px solid rgba(200,51,74,0.08);
          border-radius: 22px;
          margin-bottom: 10px;
          display: flex;
          align-items: center;
          gap: 14px;
          padding: 14px 14px 14px 12px;
          box-shadow: 0 2px 14px rgba(0,0,0,0.06);
          animation: planIn 0.4s ease both;
          transition: opacity 0.3s;
        }
        .app.dark .plan-item-new {
          background: #2C1018;
          border-color: rgba(200,51,74,0.18);
          box-shadow: 0 4px 24px rgba(0,0,0,0.5);
        }
        @keyframes planIn {
          from { opacity:0; transform: translateX(-16px); }
          to   { opacity:1; transform: translateX(0); }
        }
        .plan-item-new.done { opacity: 0.6; }

        .plan-cb {
          flex-shrink: 0;
          width: 28px; height: 28px;
          border-radius: 50%;
          border: 2.5px solid var(--rose, #C8334A);
          background: transparent;
          cursor: pointer;
          display: flex;
          align-items: center;
          justify-content: center;
          transition: background 0.2s, transform 0.2s;
          color: transparent;
        }
        .plan-cb.checked {
          background: linear-gradient(135deg, #C8334A, #8B1A2C);
          border-color: transparent;
          color: white;
          transform: scale(1.1);
          animation: checkPop 0.3s cubic-bezier(0.34,1.56,0.64,1);
        }
        @keyframes checkPop {
          0%   { transform: scale(0.8); }
          60%  { transform: scale(1.25); }
          100% { transform: scale(1.1); }
        }

        .plan-main { flex: 1; min-width: 0; }
        .plan-title-new {
          font-family: var(--font-body);
          font-size: 15px;
          font-weight: 600;
          color: var(--text);
          transition: all 0.3s;
          margin-bottom: 3px;
        }
        .plan-title-new.striked {
          text-decoration: line-through;
          color: var(--text-muted);
        }
        .plan-cat-badge {
          display: inline-block;
          border-radius: 8px;
          padding: 2px 8px;
          font-size: 11px;
          font-weight: 600;
          font-family: var(--font-body);
        }
        .plan-del-btn {
          background: none;
          border: none;
          color: var(--text-muted);
          cursor: pointer;
          padding: 4px;
          border-radius: 8px;
          flex-shrink: 0;
          display: flex;
          align-items: center;
          justify-content: center;
        }
        .plan-del-btn:active { background: rgba(200,51,74,0.1); color: var(--rose, #C8334A); }

        .app.dark .plan-item-new { background: var(--surface-2, #1E0A10); }
        .app.dark .plan-title-new { color: var(--ink, #F5E8EA); }

        .plans-empty {
          display: flex;
          flex-direction: column;
          align-items: center;
          padding: 60px 20px;
          gap: 12px;
        }
        .plans-empty-text {
          font-family: var(--font-body);
          font-size: 15px;
          color: var(--text-muted);
          text-align: center;
          line-height: 1.6;
        }
      `}</style>

      <Confetti active={confetti} />

      <div className="plans-wrap">
        <div className="plans-header">
          <div className="plans-header-title">Наши планы</div>
          {totalCount > 0 && (
            <>
              <div className="plans-progress-bg">
                <div className="plans-progress-fill" style={{ width: `${progress}%` }} />
              </div>
              <div className="plans-progress-label">
                {completedCount} из {totalCount} выполнено
                {completedCount === totalCount && totalCount > 0 ? ' — готово!' : ''}
              </div>
            </>
          )}
          <button className="plans-add-btn" onClick={() => setShowModal(true)}>
            <IcoPlus /> Добавить план
          </button>
        </div>

        <section className="date-jar">
          <div className="date-jar-heading">Банка желаний</div>
          <div className="date-options">
            {[['ours','Наши планы'], ['free','Без затрат'], ['out','До 1 500 ₽']].map(([value,label]) =>
              <button key={value} aria-pressed={budget === value} onClick={() => { setBudget(value); setPick(null) }}>{label}</button>)}
          </div>
          <div className="date-choice" role="status">
            {chosen?.title || (options.length ? 'Предоставьте выбор случаю' : 'Добавьте желание или выберите бюджет свидания')}
          </div>
          <div className="date-options">
            <button disabled={!options.length || (options.length === 1 && !!chosen)} onClick={draw}>
              {chosen ? 'Ещё вариант' : 'Выбрать наугад'}
            </button>
            {chosen && (budget === 'ours'
              ? <button className="date-add" disabled={!!busyPlan} onClick={() => toggleComplete(chosen)}>Исполнили ✓</button>
              : <button className="date-add" onClick={() => { setTitle(chosen.title); setCategory('date'); setShowModal(true) }}>В планы</button>)}
          </div>
        </section>

        {/* Category filter */}
        <div className="plans-filter">
          <button className={`plans-filter-btn${filterCat === 'all' ? ' active' : ''}`} onClick={() => setFilterCat('all')}>
            Все ({plans.length})
          </button>
          {CATEGORIES.map(c => {
            const count = plans.filter(p => p.category === c.value).length
            if (!count) return null
            return (
              <button
                key={c.value}
                className={`plans-filter-btn${filterCat === c.value ? ' active' : ''}`}
                onClick={() => setFilterCat(c.value)}
              >
                {c.label} ({count})
              </button>
            )
          })}
        </div>

        {loading ? (
          <div className="plans-empty"><LoadingHeart /></div>
        ) : visiblePlans.length === 0 ? (
          <div className="plans-empty">
            <IcoList />
            <p className="plans-empty-text">Пока нет планов.<br />Добавьте ваши мечты и цели!</p>
          </div>
        ) : (
          <div className="plan-list">
            {visiblePlans.map((plan, i) => {
              const cat = getCat(plan.category)
              return (
                <div key={plan.id} className={`plan-item-new${plan.completed ? ' done' : ''}`} style={{ animationDelay: `${i * 0.04}s` }}>
                  <button className={`plan-cb${plan.completed ? ' checked' : ''}`} onClick={() => toggleComplete(plan)}>
                    {plan.completed && <IcoCheck />}
                  </button>
                  <div className="plan-main">
                    <div className={`plan-title-new${plan.completed ? ' striked' : ''}`}>{plan.title}</div>
                    <span className="plan-cat-badge" style={{ background: cat.bg, color: cat.color }}>
                      {cat.label}
                    </span>
                  </div>
                  {plan.user_id === session.user.id && (
                    <button className="plan-del-btn" onClick={() => deletePlan(plan.id)}>
                      <IcoTrash />
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Modal */}
      {showModal && (
        <div className="modal-overlay" onClick={e => { if (e.target === e.currentTarget) setShowModal(false) }}>
          <div className="modal">
            <div className="modal-handle" />
            <h2 className="modal-title">Новый план</h2>
            <form onSubmit={handleSubmit}>
              <div className="form-group">
                <label className="form-label">Что хотите сделать?</label>
                <input className="form-input" type="text" placeholder="Посетить Париж" value={title} onChange={e => setTitle(e.target.value)} required />
              </div>
              <div className="form-group">
                <label className="form-label">Категория</label>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {CATEGORIES.map(c => (
                    <button
                      key={c.value}
                      type="button"
                      onClick={() => setCategory(c.value)}
                      style={{
                        padding: '8px 14px',
                        borderRadius: '12px',
                        border: `2px solid ${category === c.value ? c.color : 'transparent'}`,
                        background: c.bg,
                        color: c.color,
                        fontFamily: 'var(--font-body)',
                        fontWeight: 600,
                        fontSize: '13px',
                        cursor: 'pointer',
                        transition: 'border-color 0.2s',
                      }}
                    >
                      {c.label}
                    </button>
                  ))}
                </div>
              </div>
              <button className="form-submit" type="submit" disabled={saving}>
                {saving ? 'Сохраняем...' : 'Добавить план'}
              </button>
            </form>
          </div>
        </div>
      )}
    </>
  )
}
