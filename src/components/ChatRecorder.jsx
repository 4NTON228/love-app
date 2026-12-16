import { useImperativeHandle } from 'react'
import { LiveWave, openMeter } from './VoiceWave'
import { useState, useRef, useEffect } from 'react'
import { Mic, Video, Lock, Trash2, Send, Square, ChevronLeft, ChevronUp } from 'lucide-react'
import { recordGesture } from '../lib/chatActions'

function dispose(job) {
  job.context?.close().catch(() => {})
  clearTimeout(job.press)
  clearTimeout(job.limit)
  clearInterval(job.interval)
  if (job.rec) {
    job.rec.onstop = null
    job.rec.ondataavailable = null
    job.rec.onerror = null
    if (job.rec.state !== 'inactive') job.rec.stop()
  }
  job.stream?.getTracks().forEach(track => track.stop())
}

export default function ChatRecorder({ recordApi, disabled, onMedia, onError, onActivity, onBusy }) {
  const [video, setVideo] = useState(false)
  const [blocked,setBlocked] = useState(false)
  const [hint, setHint] = useState(false)
  const [phase, setPhase] = useState('idle')
  const [seconds, setSeconds] = useState(0)
  const active = useRef(null)
  const preview = useRef(null)
  const mode = video ? 'Кружок' : 'Голосовое'
  const locked = phase === 'lock'
  const busy = phase !== 'idle'

  useEffect(() => {
    if (!hint) return
    const id = setTimeout(() => setHint(false), 2400)
    return () => clearTimeout(id)
  }, [hint, video])

  useEffect(() => () => {
    const job = active.current
    if (job) {
      active.current = null
      dispose(job)
    }
  }, [])

  useEffect(() => {
    if (!busy) return
    function abort() {
      if (active.current) clear(active.current)
    }
    function background() { if (document.hidden) abort() }
    function key(e) { if (e.key === 'Escape') abort() }
    document.addEventListener('visibilitychange',background)
    window.addEventListener('pagehide',abort)
    window.addEventListener('keydown',key)
    return () => {
      document.removeEventListener('visibilitychange',background)
      window.removeEventListener('pagehide',abort)
      window.removeEventListener('keydown',key)
    }
  })

  function playPreview(el) {
    el.muted = true
    el.defaultMuted = true
    el.playsInline = true
    el.play().then(() => setBlocked(false)).catch(() => {
      if (preview.current === el && el.paused) setBlocked(true)
    })
  }
  const hasVideo = video && (phase === 'hold' || phase === 'lock')
  useEffect(() => {
    const el = preview.current
    if (!hasVideo || !el) return
    el.srcObject = active.current?.stream || null
    playPreview(el)
    return () => { el.srcObject = null }
  }, [hasVideo])

  useImperativeHandle(recordApi, () => ({
    circle() {
      if (disabled || active.current) return
      setVideo(true)
      const job = { locked:true }
      active.current = job
      begin(job,true)
    }
  }))

  function clear(job) {
    if (!job || job !== active.current) return
    active.current = null
    dispose(job)
    if (job.started) onActivity(null)
    setPhase('idle')
    setSeconds(0)
    onBusy(false)
  }

  function finish(send) {
    const job = active.current
    if (!job || job.ending) return
    if (!job.rec || job.rec.state !== 'recording') return clear(job)
    job.ending = true
    job.send = send
    job.rec.stop()
  }

  async function begin(job, isVideo = video) {
    setBlocked(false)
    job.context = openMeter()
    job.pending = true
    setPhase('permission')
    setHint(false)
    onError('')
    onBusy(true)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio:true, video:isVideo ? { facingMode:'user', width:480, height:480 } : false,
      })
      // A release or cancellation can arrive before the browser permission prompt closes.
      if (active.current !== job) return stream.getTracks().forEach(t => t.stop())
      job.stream = stream
      const types = isVideo ? ['video/mp4','video/webm'] : ['audio/mp4','audio/webm;codecs=opus','audio/webm']
      const mimeType = types.find(t => MediaRecorder.isTypeSupported(t))
      const rec = new MediaRecorder(stream, mimeType ? { mimeType } : {})
      job.rec = rec
      const chunks = []
      rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data) }
      rec.onerror = () => {
        clear(job)
        onError('Не удалось записать сообщение. Попробуйте ещё раз.')
      }
      rec.onstop = () => {
        if (job !== active.current) return
        const elapsed = performance.now() - job.started
        const type = rec.mimeType || chunks[0]?.type || mimeType
        const file = new Blob(chunks, { type })
        clear(job)
        if (!type || !file.size || elapsed < 400) return onError('Запись слишком короткая. Удерживайте кнопку дольше.')
        if (file.size > 48 * 1024 * 1024) return onError('Запись больше 48 МБ. Запишите сообщение покороче.')
        onMedia({ file, seconds:Math.max(1,Math.round(elapsed / 1000)), kind:isVideo ? 'circle' : 'voice' }, !!job.send)
      }
      rec.start()
      job.started = performance.now()
      setPhase(job.locked ? 'lock' : 'hold')
      onActivity(isVideo ? 'video' : 'voice')
      job.interval = setInterval(() => setSeconds(Math.floor((performance.now()-job.started)/1000)), 250)
      job.limit = setTimeout(() => finish(false), isVideo ? 60000 : 600000)
    } catch {
      if (active.current !== job) return
      clear(job)
      onError((isVideo ? 'Камера или микрофон недоступны.' : 'Микрофон недоступен.') + ' Проверьте разрешения браузера.')
    }
  }

  function down(e) {
    if (disabled || active.current || e.button !== 0 || !e.isPrimary) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const job = { x:e.clientX, y:e.clientY, id:e.pointerId }
    active.current = job
    job.press = setTimeout(() => begin(job), 230)
  }

  function move(e) {
    const job = active.current
    if (!job || job.id !== e.pointerId || job.locked) return
    const action = recordGesture(e.clientX-job.x,e.clientY-job.y)
    if (action === 'cancel') clear(job)
    if (action === 'lock') {
      job.locked = true
      if (job.started) setPhase('lock')
    }
  }

  function release(e) {
    const job = active.current
    if (!job || job.id !== e.pointerId || job.locked) return
    if (job.started) finish(true)
    else {
      clear(job)
      if (job.pending) {
        onError('Для записи удерживайте кнопку ещё раз после разрешения доступа.')
      } else {
        setVideo(v => !v)
        setHint(true)
      }
    }
  }

  function cancel(e) {
    const job = active.current
    if (job && job.id === e.pointerId && !job.locked && !job.ending) clear(job)
  }

  return <>
    {hint && <div role="status" className="rec-tip">{mode} · удерживайте для записи</div>}
    {busy && <div className="rec-bar">
      {hasVideo && <div className="rec-stage">
        <div className="rec-orbit" style={{'--angle':seconds*6+'deg'}}>
          <video aria-label="Камера" className="rec-view" ref={preview} autoPlay muted playsInline disablePictureInPicture/>
          {blocked && <button className="preview-start" onClick={() => playPreview(preview.current)}>Показать камеру</button>}
        </div>
      </div>}
      {phase === 'permission' ? <span>Запрашиваем доступ…</span> : <>
        <span className="rec-time">{Math.floor(seconds/60)}:{String(seconds%60).padStart(2,'0')}</span>
        <LiveWave job={active.current}/>
        {!locked && <><span className="rec-drag"><ChevronLeft size={16}/> Отмена</span>
          <div className="rec-lock"><Lock size={16}/><ChevronUp size={16}/></div></>}
      </>}
      {locked && <>
        <button aria-label="Удалить запись" onClick={() => clear(active.current)}><Trash2 size={20}/></button>
        <button aria-label="Остановить и проверить" onClick={() => finish(false)}><Square size={18}/></button>
        <button aria-label="Отправить запись" className="chat-send" onClick={() => finish(true)}><Send size={20}/></button>
      </>}
    </div>}
    <button className="rec-button" aria-label={video ? 'Записать кружок' : 'Записать голосовое'}
      title="Нажмите для смены режима, удерживайте для записи. Вверх — закрепить, влево — отменить."
      disabled={!busy && disabled} onContextMenu={e => e.preventDefault()}
      onPointerDown={down} onPointerMove={move} onPointerUp={release} onPointerCancel={cancel}
      onLostPointerCapture={cancel} onClick={e => {
        if (e.detail === 0 && !active.current && !disabled) {
          const job = { locked:true }
          active.current = job
          begin(job)
        }
      }}>
      {video ? <Video size={24}/> : <Mic size={24}/>}
    </button>
  </>
}
