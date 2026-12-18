import { flipCamera, circleOutput, circleSize, facing } from '../lib/camera'
import { useImperativeHandle, useState, useRef, useEffect } from 'react'
import { LiveWave, openMeter } from './VoiceWave'
import { Mic, Video, SwitchCamera, Lock, Pause, Play, Trash2, Send, Square, ChevronLeft, ChevronUp } from 'lucide-react'
import { recordGesture } from '../lib/chatActions'

// A short tap only changes mode. Never open devices speculatively on tap.
const HOLD_MS = 125

function elapsed(job) {
  return (job.stoppedAt ?? job.pausedAt ?? performance.now()) - job.started - job.pauseTime
}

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
  job.output?.close()
  job.stream?.getTracks().forEach(track => track.stop())
}

export default function ChatRecorder({ video, setVideo, recordApi, disabled, onMedia, onError, onActivity, onBusy }) {
  const [side,setSide]=useState('user')
  const [switching,setSwitching]=useState(false)
  const [cameraError,setCameraError]=useState(false)
  const [blocked,setBlocked] = useState(false)
  const [hint, setHint] = useState(false)
  const [phase, setPhase] = useState('idle')
  const [seconds, setSeconds] = useState(0)
  const active = useRef(null)
  const preview = useRef(null)
  const mode = video ? 'Кружок' : 'Голосовое'
  const paused = phase === 'paused'
  const locked = phase === 'lock' || phase === 'locking' || paused
  const waiting = phase === 'permission' || phase === 'locking'
  const pressing = phase === 'press'
  const busy = phase !== 'idle' && !pressing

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
    if (!busy && !pressing) return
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
  const hasVideo = video && busy && !waiting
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
    if (job.started != null) onActivity(null)
    setPhase('idle')
    setSeconds(0)
    if (job.pending) onBusy(false)
  }

  function finish(send) {
    const job = active.current
    if (!job || job.ending) return
    if (!job.rec || job.rec.state === 'inactive') return clear(job)
    job.stoppedAt = job.pausedAt ?? performance.now()
    job.ending = true
    job.send = send
    job.rec.stop()
  }

  function togglePause() {
    const job = active.current
    if (!job?.locked || !job.rec || job.ending) return
    if (job.rec.state === 'recording') {
      job.rec.pause()
      job.pausedAt = performance.now()
      clearTimeout(job.limit)
      job.stream.getTracks().forEach(t => { t.enabled = false })
      onActivity(null)
      setPhase('paused')
    } else if (job.rec.state === 'paused') {
      job.stream.getTracks().forEach(t => { t.enabled = true })
      job.rec.resume()
      job.pauseTime += performance.now() - job.pausedAt
      job.pausedAt = null
      job.limit = setTimeout(() => finish(false), job.max - elapsed(job))
      onActivity(video ? 'video' : 'voice')
      setPhase('lock')
    }
  }

  function watch(job,track) {
    track.addEventListener('ended', () => {
      if (job !== active.current || job.ending || !job.stream.getTracks().includes(track)) return
      if (track.kind==='video' && job.flipping) return
      clear(job)
      onError('Запись прервалась. Проверьте доступ к микрофону и камере.')
    }, { once:true })
  }

  async function flip() {
    const job=active.current
    if (!job || job.ending || job.flipping || job.rec?.state!=='recording') return
    const track=job.stream.getVideoTracks()[0]
    const live=()=>active.current===job && !job.ending
    job.flipping=true
    setSwitching(true)
    setCameraError(false)
    try {
      const result=await flipCamera({track,side,size:circleSize,live,replace:job.output && (next=>{
        watch(job,next)
        job.stream=new MediaStream([...job.stream.getAudioTracks(),next])
        const el=preview.current
        if (el) {
          el.srcObject=job.stream
          playPreview(el)
        }
      })})
      if (live()) setSide(result)
    } catch {
      if (live()) {
        setCameraError(true)
        setSide(facing(job.stream.getVideoTracks()[0]) || side)
        if (job.stream.getVideoTracks()[0].readyState==='ended') finish(false)
      }
    } finally {
      job.flipping=false
      if (live()) setSwitching(false)
    }
  }

  async function begin(job, isVideo = video) {
    if (active.current !== job || job.pending) return
    if (document.hidden) return clear(job)
    clearTimeout(job.press)
    setBlocked(false)
    job.pending = true
    setSwitching(false)
    setCameraError(false)
    setPhase(job.locked ? 'locking' : 'permission')
    setHint(false)
    onError('')
    onBusy(true)
    try {
      const request = navigator.mediaDevices.getUserMedia({
        audio:true, video:isVideo ? { facingMode:'user', ...circleSize } : false,
      })
      job.context = openMeter()
      const stream = await request
      // A release or cancellation can arrive before the browser permission prompt closes.
      if (active.current !== job) return stream.getTracks().forEach(t => t.stop())
      job.stream = stream
      for (const track of stream.getTracks()) watch(job,track)
      if (isVideo) {
        setSide(facing(stream.getVideoTracks()[0]) || 'user')
        job.output=circleOutput(stream,preview)
      }
      const types = isVideo ? ['video/mp4','video/webm'] : ['audio/mp4','audio/webm;codecs=opus','audio/webm']
      const mimeType = types.find(t => MediaRecorder.isTypeSupported(t))
      const options = mimeType ? { mimeType } : {}
      let rec
      const input=job.output?.recording || stream
      if (isVideo) {
        try {
          rec = new MediaRecorder(input, { ...options, videoBitsPerSecond:800000, audioBitsPerSecond:64000 })
        } catch { /* Older WebKit versions may reject encoder hints. */ }
      }
      if (!rec) {
        try { rec = new MediaRecorder(input, options) }
        catch {
          if (!job.output) throw new Error('Recorder unavailable')
          job.output.close()
          job.output=null
          rec = new MediaRecorder(stream, options)
        }
      }
      job.rec = rec
      const chunks = []
      rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data) }
      rec.onerror = () => {
        clear(job)
        onError('Не удалось записать сообщение. Попробуйте ещё раз.')
      }
      rec.onstop = () => {
        if (job !== active.current) return
        const duration = elapsed(job)
        const type = rec.mimeType || chunks[0]?.type || mimeType
        const file = new Blob(chunks, { type })
        clear(job)
        if (job.output && !job.output.hasFrame) return onError('Камера не передала изображение. Запишите кружок ещё раз.')
        if (!type || !file.size || duration < 350) return onError('Запись слишком короткая. Удерживайте кнопку дольше.')
        if (file.size > 48 * 1024 * 1024) return onError('Запись больше 48 МБ. Запишите сообщение покороче.')
        onMedia({ file, seconds:Math.max(1,Math.round(duration / 1000)), kind:isVideo ? 'circle' : 'voice' }, !!job.send)
      }
      job.pauseTime = 0
      job.max = isVideo ? 60000 : 600000
      try { rec.start() }
      catch (error) {
        if (!job.output) throw error
        const direct=new MediaRecorder(stream,options)
        direct.onstop=rec.onstop
        direct.ondataavailable=rec.ondataavailable
        direct.onerror=rec.onerror
        rec.onstop=rec.onerror=rec.ondataavailable=null
        job.output.close()
        job.output=null
        rec=job.rec=direct
        direct.start()
      }
      job.started = performance.now()
      setPhase(job.locked ? 'lock' : 'hold')
      onActivity(isVideo ? 'video' : 'voice')
      job.interval = setInterval(() => setSeconds(Math.floor(elapsed(job)/1000)), 250)
      job.limit = setTimeout(() => finish(false), job.max)
    } catch {
      if (active.current !== job) return
      clear(job)
      onError((isVideo ? 'Камера или микрофон недоступны.' : 'Микрофон недоступен.') + ' Проверьте разрешения браузера.')
    }
  }

  function down(e) {
    if (disabled || active.current || e.button !== 0 || !e.isPrimary) return
    e.preventDefault()
    e.currentTarget.style.removeProperty('--slide-x')
    e.currentTarget.style.removeProperty('--slide-y')
    e.currentTarget.setPointerCapture(e.pointerId)
    setHint(false)
    setPhase('press')
    const job = { x:e.clientX, y:e.clientY, id:e.pointerId }
    active.current = job
    job.press = setTimeout(() => begin(job), HOLD_MS)
  }

  function move(e) {
    const job = active.current
    if (!job || job.id !== e.pointerId || job.locked) return
    const dx = e.clientX-job.x, dy = e.clientY-job.y
    const action = recordGesture(dx,dy)
    if (action === 'hold' && job.pending) {
      e.currentTarget.style.setProperty('--slide-x',Math.max(-50,Math.min(0,dx))+'px')
      e.currentTarget.style.setProperty('--slide-y',Math.max(-50,Math.min(0,dy))+'px')
    }
    if (action === 'cancel') clear(job)
    if (action === 'lock') {
      job.locked = true
      if (!job.pending) begin(job)
      else setPhase(job.started != null ? 'lock' : 'locking')
    }
  }

  function release(e) {
    const job = active.current
    if (!job || job.id !== e.pointerId || job.locked) return
    move(e)
    if (active.current !== job || job.locked) return
    if (job.started != null) finish(true)
    else {
      clear(job)
      if (job.pending) {
        onError('Запись не началась. Удерживайте кнопку до появления таймера.')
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
    {busy && <div className="rec-bar" data-paused={paused || undefined}>
      {video && waiting && <div className="rec-stage" aria-hidden="true">
        <div className="rec-orbit rec-wait"><Video size={40}/></div>
      </div>}
      {hasVideo && <div className="rec-stage">
        <div className="rec-orbit" style={{'--angle':seconds*6+'deg'}}>
          <video aria-label="Камера" className="rec-view" data-rear={side==='environment' || undefined} ref={preview} autoPlay muted playsInline disablePictureInPicture/>
          {!paused && <button className="rec-flip" aria-label="Переключить камеру" disabled={switching}
            onClick={flip}><SwitchCamera size={23}/></button>}
          {cameraError && <span className="rec-camera-note" role="status">Камера недоступна</span>}
          {blocked && <button className="preview-start" onClick={() => playPreview(preview.current)}>Показать камеру</button>}
        </div>
      </div>}
      {waiting ? <span className="rec-loading" role="status">{video ? 'Включаем камеру…' : 'Включаем микрофон…'}</span> : <>
        <span className="rec-time">{Math.floor(seconds/60)}:{String(seconds%60).padStart(2,'0')}</span>
        {!paused && <LiveWave job={active.current}/>}
        {paused && <span className="rec-paused">Пауза</span>}
      </>}
      {!locked && <>
        {!waiting && <span className="rec-drag"><ChevronLeft size={16}/> Отмена</span>}
        <div className="rec-lock"><Lock size={16}/><ChevronUp size={16}/></div>
      </>}
      {locked && <button aria-label="Удалить запись" onClick={() => clear(active.current)}><Trash2 size={20}/></button>}
      {locked && !waiting && <>
        <button disabled={switching} aria-label={paused ? 'Продолжить запись' : 'Приостановить запись'} onClick={togglePause}>
          {paused ? <Play size={19}/> : <Pause size={19}/>}
        </button>
        <button aria-label="Остановить и проверить" onClick={() => finish(false)}><Square size={18}/></button>
        <button aria-label="Отправить запись" className="chat-send" onClick={() => finish(true)}><Send size={20}/></button>
      </>}
    </div>}
    <button className="rec-button" data-press={pressing || undefined} tabIndex={busy ? -1 : 0} aria-label={video ? 'Записать кружок' : 'Записать голосовое'}
      title="Нажмите для смены режима, удерживайте для записи. Вверх — закрепить, влево — отменить."
      disabled={!busy && disabled} onContextMenu={e => e.preventDefault()}
      onPointerDown={down} onPointerMove={move} onPointerUp={release} onPointerCancel={cancel}
      onLostPointerCapture={cancel} onClick={e => {
        if (!e.nativeEvent.pointerType && e.detail === 0 && !active.current && !disabled) {
          const job = { locked:true }
          active.current = job
          begin(job)
        }
      }}>
      {video ? <Video size={24}/> : <Mic size={24}/>}
    </button>
  </>
}
