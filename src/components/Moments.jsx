import { usePhotos } from '../hooks/useMedia'
import { useState, useEffect, useRef, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../lib/supabase'
import { sendPushNotification } from '../lib/push'
import { processAndUpload, validateImageFile, deleteWithMedia, removeMedia } from '../lib/mediaUtils'
import { toast } from '../lib/helpers'

import { Plus, X, Trash2, Image, ChevronRight, ChevronLeft } from 'lucide-react'
import './Moments.css'

function formatDate(value) {
  return new Date(value).toLocaleDateString('ru', {day:'numeric', month:'long', year:'numeric'})
}

function Viewer({ item, index, total, close, move, remove }) {
  const swipe = useRef(null)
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
    <header>
      <button aria-label="Закрыть" onClick={close}><X size={21}/></button>
      <span>{index + 1} из {total}</span>
      {remove ? <button aria-label="Удалить фото" onClick={remove}><Trash2 size={19}/></button> : <span/>}
    </header>
    <div className="viewer-photo" onTouchStart={e => {swipe.current = e.touches.length === 1 ? e.touches[0].clientX : null}}
      onTouchEnd={e => {
        if (swipe.current === null) return
        const dx = e.changedTouches[0].clientX - swipe.current
        if (Math.abs(dx) > 65) move(dx < 0 ? 1 : -1)
        swipe.current = null
      }}>
      {item.photo_url || item.thumb_url ? <img src={item.photo_url || item.thumb_url} alt={item.title}/> : <Image size={54}/>}
    </div>
    <footer>
      <button disabled={!index} aria-label="Предыдущее фото" onClick={() => move(-1)}><ChevronLeft/></button>
      <div><h2>{item.title}</h2><small>{formatDate(item.created_at)}</small><p>{item.description}</p></div>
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
    if (data) setMoments(data)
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
    if (saving || !photo) return
    setSaving(true)
    try {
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
        user_id: session.user.id, title: title.trim() || formatDate(new Date()), description,
        photo_url: photoUrl, thumb_url: thumbUrl,
      })
      if (error) {
        await removeMedia(uid, [photoUrl, thumbUrl])
        throw error
      }

      resetForm(); setShowModal(false); loadMoments()
      toast.success('Фото добавлено')
      if (profile?.partner_id) {
        sendPushNotification(
          `📸 ${profile?.name || 'Партнёр'} · Новый момент`,
          photo ? `📷 ${title}` : `💝 ${title}`,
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
        <h2>Общий альбом</h2>
        <p>Добавьте первое совместное фото.</p>
      </div> :
      <div className="photo-grid">{moments.map(m => {
        const src = m.thumb_url || m.photo_url
        return <button key={m.id} onClick={() => select(m.id)} aria-label={m.title || 'Открыть фото'}>
          {src && !imgErrors[src] ? <img loading="lazy" src={src} alt={m.title}
            onError={() => setImgErrors(prev => ({...prev,[src]:true}))}/> : <span><Image/>{m.title}</span>}
        </button>
      })}</div>}
    {current && <Viewer item={current} index={index} total={moments.length} close={() => select(null)}
      move={delta => { if (moments[index+delta]) select(moments[index+delta].id) }}
      remove={current.user_id === uid ? () => deleteMoment(current.id) : null}/>}
    {showModal && <div className="modal-overlay" onClick={e => { if (e.target === e.currentTarget && !saving) setShowModal(false) }}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Новое фото">
        <div className="modal-handle"/>
        <button className="modal-close" aria-label="Закрыть" disabled={saving} onClick={() => setShowModal(false)}><X size={19}/></button>
        <h2 className="modal-title">Новое фото</h2>
        <form onSubmit={handleSubmit}>
          <div className="form-group">
            <label className="form-file-label"><Image size={20}/>{photo ? 'Выбрать другое фото' : 'Выбрать фото'}
              <input type="file" accept="image/*" onChange={handlePhotoSelect} disabled={saving}/>
            </label>
            {photoPreview && <img className="photo-preview" src={photoPreview} alt="Предпросмотр"/>}
          </div>
          <div className="form-group"><label className="form-label" htmlFor="photo-title">Название</label>
            <input id="photo-title" className="form-input" placeholder="Например, вечер у моря" value={title} onChange={e => setTitle(e.target.value)}/>
          </div>
          <div className="form-group"><label className="form-label" htmlFor="photo-text">Описание</label>
            <textarea id="photo-text" className="form-textarea" placeholder="Необязательно" value={description} onChange={e => setDescription(e.target.value)}/>
          </div>
          <button className="form-submit" disabled={!photo || saving}>{saving ? uploadStage || 'Сохраняем…' : 'Сохранить'}</button>
        </form>
      </div>
    </div>}
  </section>
}
