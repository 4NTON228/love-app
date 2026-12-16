import { useBackLayer } from '../hooks/useBack'
import { usePhotos } from '../hooks/useMedia'
import { localDay } from '../lib/sections'
import { Fragment, useState, useEffect, useRef, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../lib/supabase'
import { sendPushNotification } from '../lib/push'
import { processAndUpload, validateImageFile, deleteWithMedia, removeMedia } from '../lib/mediaUtils'
import { toast } from '../lib/helpers'

import { Plus, X, Trash2, Image, MapPin, Pencil, Play, Pause, Expand, ChevronRight, ChevronLeft } from 'lucide-react'
import './Moments.css'

function storyDate(item) {
  return item.memory_date || localDay(item.created_at)
}

function formatDate(day, month = false) {
  const d = new Date(day + 'T12:00:00')
  return d.toLocaleDateString('ru', month ? {month:'long',year:'numeric'} : {day:'numeric', month:'long', year:'numeric'})
}

function Viewer({ item, index, total, close, move, remove, edit }) {
  const swipe = useRef(null)
  const [playing,setPlaying] = useState(false)
  const [ready,setReady] = useState(null)
  const [failed,setFailed] = useState(null)
  const src = item.photo_url || item.thumb_url
  const loaded = !src || ready === src || failed === src
  useEffect(() => {
    const key = e => {
      if (e.key === 'Escape') close()
      if (e.key === 'ArrowLeft') move(-1)
      if (e.key === 'ArrowRight') move(1)
    }
    window.addEventListener('keydown',key)
    return () => window.removeEventListener('keydown',key)
  }, [close,move])
  return createPortal(<div className="viewer" role="dialog" aria-modal="true" aria-label="Просмотр фото">
    {src && <div className="story-glow" style={{backgroundImage:'url("'+src+'")'}}/>}
    <header>
      <button aria-label="Закрыть" onClick={close}><X size={21}/></button>
      <span>{index + 1} из {total}</span>
      {total > 1 && <button aria-label={playing ? 'Пауза' : 'Слайд-шоу'} onClick={() => {
        if (!playing && index === total-1) move(-index)
        setPlaying(!playing)
      }}>{playing ? <Pause size={18}/> : <Play size={18}/>}</button>}
      {edit && <button aria-label="Изменить историю" onClick={edit}><Pencil size={17}/></button>}
      {remove && <button aria-label="Удалить фото" onClick={remove}><Trash2 size={18}/></button>}
      <div className="story-track"><i key={item.id} className={playing ? 'showing' : ''}
        style={{animationPlayState:loaded ? 'running' : 'paused'}}
        onAnimationEnd={() => { if (index < total-1) move(1); else setPlaying(false) }}/></div>
    </header>
    <div className="viewer-photo" onTouchStart={e => {swipe.current = e.touches.length === 1 ? e.touches[0] : null}}
      onTouchCancel={() => {swipe.current = null}}
      onTouchEnd={e => {
        if (!swipe.current || window.visualViewport?.scale > 1.01) return
        const dx = e.changedTouches[0].clientX - swipe.current.clientX
        const dy = e.changedTouches[0].clientY - swipe.current.clientY
        if (dy > 78 && dy > Math.abs(dx)*1.5) close()
        else if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy)*1.5) move(dx < 0 ? 1 : -1)
        swipe.current = null
      }}>
      {src && failed !== src ? <img key={item.id} src={src} alt={item.title} onLoad={() => setReady(src)} onError={() => setFailed(src)}/> : <Image size={54}/>}
    </div>
    <footer>
      <button disabled={!index} aria-label="Предыдущее фото" onClick={() => move(-1)}><ChevronLeft/></button>
      <div key={item.id}><small>{formatDate(storyDate(item))}</small>
        <h2>{item.title}</h2>
        {item.place && <span className="story-place"><MapPin size={14}/>{item.place}</span>}
        {item.description && <p>{item.description}</p>}</div>
      <button disabled={index === total-1} aria-label="Следующее фото" onClick={() => move(1)}><ChevronRight/></button>
    </footer>
  </div>,document.body)
}


export default function Moments({ session, profile }) {
  const uid = session?.user?.id
  const pid = profile?.partner_id
  const [rows, setMoments] = useState([])
  const moments = usePhotos(rows)
  const [showModal, setShowModal] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [uploadStage, setUploadStage] = useState('')
  const [imgErrors, setImgErrors] = useState({})
  const [selected, select] = useState(null)
  const [error,setError] = useState(false)
  const index = moments.findIndex(m => m.id === selected)
  const current = moments[index]
  const request = useRef(0)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [place, setPlace] = useState('')
  const [day, setDay] = useState(localDay)
  const [editing, setEditing] = useState(null)
  function editStory(item) {
    resetForm()
    setTitle(item.title || '')
    setDescription(item.description || '')
    setPlace(item.place || '')
    setDay(storyDate(item))
    setEditing(item.id)
    setShowModal(true)
  }

  function closeForm() {
    if (saving) return
    setShowModal(false)
    if (editing) resetForm()
  }
  useBackLayer(showModal || current, () => showModal ? closeForm() : select(null))

  const [photo, setPhoto] = useState(null)
  const [photoPreview, setPhotoPreview] = useState(null)

  const loadMoments = useCallback(async () => {
    const n = ++request.current
    const ids = [uid, pid].filter(Boolean)
    if (!ids.length) { setLoading(false); return }
    const q = supabase.from('moments').select('*').order('created_at', { ascending: false })
    const { data, error } = ids.length === 1
      ? await q.eq('user_id', ids[0])
      : await q.in('user_id', ids)
    if (n !== request.current) return
    setError(Boolean(error))
    if (data) setMoments([...data].sort((a,b) => storyDate(b).localeCompare(storyDate(a))))
    setLoading(false)
  }, [uid, pid])

  useEffect(() => {
    loadMoments()
    const refresh = () => { if (!document.hidden) loadMoments() }
    document.addEventListener('visibilitychange',refresh)
    window.addEventListener('online',refresh)
    return () => {
      document.removeEventListener('visibilitychange',refresh)
      window.removeEventListener('online',refresh)
    }
  }, [loadMoments])
  useEffect(() => () => { if (photoPreview) URL.revokeObjectURL(photoPreview) }, [photoPreview])

  function handlePhotoSelect(e) {
    const file = e.target.files[0]
    if (!file) return
    const err = validateImageFile(file)
    if (err) { toast.error(err); e.target.value = ''; return }
    setPhoto(file)
    setPhotoPreview(URL.createObjectURL(file))
  }

  async function handleSubmit(e) {
    e.preventDefault()
    if (saving || (!photo && !editing) || !day) return
    setSaving(true)
    try {
      const fields = { title:title.trim() || 'Наш момент', description, place:place.trim() || null, memory_date:day }
      if (editing) {
        const {error} = await supabase.from('moments').update(fields).eq('id',editing).eq('user_id',uid).select('id').single()
        if (error) throw error
        setMoments(list => list.map(m => m.id === editing ? {...m,...fields} : m).sort((a,b) => storyDate(b).localeCompare(storyDate(a))))
        resetForm()
        setShowModal(false)
        return
      }
      let photoUrl = null
      let thumbUrl = null
      if (photo) {
        setUploadStage('Сжимаем фото…')
        const res = await processAndUpload(photo, uid, pid)
        photoUrl = res.full
        thumbUrl = res.thumb
      }
      setUploadStage('Сохраняем…')
      const { error } = await supabase.from('moments').insert({
        user_id: uid, ...fields,
        photo_url: photoUrl, thumb_url: thumbUrl,
      })
      if (error) {
        if (/^(22|23|42)/.test(error.code)) await removeMedia(uid, [photoUrl, thumbUrl])
        throw error
      }

      resetForm(); setShowModal(false); loadMoments()
      toast.success('Фото добавлено')
      if (profile?.partner_id) {
        sendPushNotification(
          `📸 ${profile?.name || 'Партнёр'} · Новый момент`,
          'Новое фото в вашей истории',
          profile.partner_id,
          session.user.id
        ).catch(() => {})
      }
    } catch (err) {
      console.error(err)
      toast.error('Не удалось сохранить момент')
    } finally {
      setSaving(false)
      setUploadStage('')
    }
  }

  async function deleteMoment(id) {
    if (!confirm('Удалить фото из альбома?')) return
    const result = await deleteWithMedia('moments', id, uid, ['photo_url', 'thumb_url'])
    if (result === 'failed') { toast.error('Не удалось удалить'); return }
    request.current++
    select(null)
    setMoments(prev => prev.filter(m => m.id !== id))
    if (result === 'retained') toast.error('Запись удалена. Файлы могли остаться в хранилище.')
    else toast.success('Фото удалено')
  }

  function resetForm() {
    setDay(localDay())
    setEditing(null)
    setPlace('')
    setTitle('')
    setDescription('')
    setPhoto(null)
    setPhotoPreview(null)
  }

  return <section className="album">
    <header className="page-head">
      <h1>Фото</h1>
      <button onClick={() => setShowModal(true)}><Plus size={17}/>Добавить</button>
    </header>
    {error && <button className="retry" onClick={loadMoments}>Не удалось загрузить фото. Повторить</button>}
    {loading ? <p>Загружаем…</p> : !error && !moments.length ?
      <div className="album-empty">
        <div><Image size={38} strokeWidth={1.4}/></div>
        <h2>Наша история</h2>
        <p>Добавьте снимок и расскажите, где и когда он сделан.</p>
      </div> :
      <div className="photo-grid">{moments.map((m,i) => {
        const day = storyDate(m)
        const src = m.photo_url && !imgErrors[m.photo_url] ? m.photo_url : m.thumb_url
        const month = i === 0 || day.slice(0,7) !== storyDate(moments[i-1]).slice(0,7)
        return <Fragment key={m.id}>
          {month && <h2>{formatDate(day,true)}</h2>}
          <button className="story-card" onClick={() => select(m.id)} aria-label={m.title || 'Открыть фото'}>
            <span className="story-frame">
              {src && !imgErrors[src] ? <img loading="lazy" src={src} alt={m.title}
                onError={() => setImgErrors(prev => ({...prev,[src]:true}))}/> : <Image size={36}/>}
              <time dateTime={day}>{formatDate(day)}</time>
              <span className="expand"><Expand size={16}/></span>
            </span>
            <span className="story-caption">
              {m.place && <span className="story-place"><MapPin size={14}/>{m.place}</span>}
              <strong>{m.title || 'Наш момент'}</strong>
              {m.description && <span className="story-note">{m.description}</span>}
            </span>
          </button>
        </Fragment>
      })}</div>}
    {current && !showModal && <Viewer item={current} index={index} total={moments.length} close={() => select(null)}
      move={delta => { if (moments[index+delta]) select(moments[index+delta].id) }}
      edit={current.user_id === uid ? () => editStory(current) : null}
      remove={current.user_id === uid ? () => deleteMoment(current.id) : null}/>}

    {showModal && <div className="modal-overlay" onClick={e => { if (e.target === e.currentTarget) closeForm() }}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="story-form">
        <div className="modal-handle"/>
        <button className="modal-close" aria-label="Закрыть" disabled={saving} onClick={closeForm}><X size={19}/></button>
        <h2 className="modal-title" id="story-form">{editing ? 'Изменить историю' : 'Новая история'}</h2>
        <form onSubmit={handleSubmit}>
          {!editing && <div className="form-group">
            <label className="form-file-label"><Image size={20}/>{photo ? 'Выбрать другое фото' : 'Выбрать фото'}
              <input type="file" accept="image/*" onChange={handlePhotoSelect} disabled={saving}/>
            </label>
            {photoPreview && <img className="photo-preview" src={photoPreview} alt="Предпросмотр"/>}
          </div>}
          <div className="form-group"><label className="form-label" htmlFor="photo-title">Название</label>
            <input id="photo-title" className="form-input" placeholder="Например, вечер у моря" value={title} onChange={e => setTitle(e.target.value)}/>
          </div>
          <div className="form-group"><label className="form-label" htmlFor="photo-date">Когда это было</label>
            <input id="photo-date" className="form-input" type="date" required value={day} onChange={e => setDay(e.target.value)}/>
          </div>
          <div className="form-group"><label className="form-label" htmlFor="photo-place">Где</label>
            <input id="photo-place" className="form-input" placeholder="Например, набережная в Твери" value={place} onChange={e => setPlace(e.target.value)}/>
          </div>
          <div className="form-group"><label className="form-label" htmlFor="photo-text">Что запомнилось</label>
            <textarea id="photo-text" className="form-textarea" placeholder="Расскажи об этом дне…" value={description} onChange={e => setDescription(e.target.value)}/>
          </div>
          <button className="form-submit" disabled={(!photo && !editing) || saving}>{saving ? uploadStage || 'Сохраняем…' : 'Сохранить'}</button>
        </form>
      </div>
    </div>}
  </section>
}
