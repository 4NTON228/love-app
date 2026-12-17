import { usePair } from './Pair'
import { pairRows } from '../lib/pairRows'
import { useBackLayer } from '../hooks/useBack'
import { usePhotos } from '../hooks/useMedia'
import { localDay } from '../lib/sections'
import { useState, useEffect, useRef, useCallback } from 'react'
import { storyDate } from '../lib/photoStories'
import AlbumGrid from './AlbumGrid'
import PhotoViewer from './PhotoViewer'
import { supabase } from '../lib/supabase'
import { sendPushNotification } from '../lib/push'
import { processAndUpload, validateImageFile, deleteWithMedia, removeMedia } from '../lib/mediaUtils'
import { toast } from '../lib/helpers'

import { X, Image } from 'lucide-react'
import './Moments.css'

const byStory = data => [...data].sort((a,b) => storyDate(b).localeCompare(storyDate(a)))

export default function Moments({ session, profile, initialPhoto }) {
  const uid = session?.user?.id
  const pid = profile?.partner_id
  const {snapshots} = usePair()
  const [rows, setMoments] = useState(() => byStory(snapshots.read('moments') || []))
  const moments = usePhotos(rows)
  const [showModal, setShowModal] = useState(false)
  const [loading, setLoading] = useState(() => !snapshots.read('moments'))
  const [saving, setSaving] = useState(false)
  const [uploadStage, setUploadStage] = useState('')
  const [imgErrors, setImgErrors] = useState({})
  const fail = url => setImgErrors(prev => ({...prev, [url]:true}))
  const [selected, select] = useState(initialPhoto ?? null)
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
  useBackLayer(showModal, closeForm)

  const [photo, setPhoto] = useState(null)
  const [photoPreview, setPhotoPreview] = useState(null)

  const loadMoments = useCallback(async () => {
    const n = ++request.current
    try {
      const data = await pairRows(snapshots,'moments',uid,pid)
      if (n !== request.current || !data) return
      setError(false)
      setMoments(byStory(data))
    } catch { if (n === request.current) setError(true) }
    finally { if (n === request.current) setLoading(false) }
  }, [uid, pid, snapshots])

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
        request.current++
        snapshots.forget('moments','strip')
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

      snapshots.forget('moments','strip')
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
    snapshots.forget('moments','strip')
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
    <AlbumGrid items={moments} loading={loading} error={error} reload={loadMoments}
      select={select} add={() => setShowModal(true)} errors={imgErrors} fail={fail}/>
    {current && !showModal && <PhotoViewer item={current} index={index} total={moments.length}
      errors={imgErrors} fail={fail} close={() => select(null)}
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
