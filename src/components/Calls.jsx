import { dragPosition } from '../lib/camera'
import { useAvatar } from '../hooks/useMedia'
import { useState, useRef, useEffect } from 'react'
import { Phone, PhoneOff, Video, VideoOff, Mic, MicOff, SwitchCamera, Volume2 } from 'lucide-react'
import { callSession } from '../lib/calls'
import './Calls.css'

export function useCalls(uid,pid,key) {
  const [view,setView] = useState(null)
  const session = useRef(null)
  const recording = useRef(false)
  useEffect(()=>{
    setView(null)
    if (!pid || pid===uid) return
    const engine=callSession(uid,pid,recording,setView)
    session.current=engine
    return ()=>{ session.current=null; engine.dispose() }
  },[uid,pid])
  // A reconnect re-derives the chat key. Keep the existing session and its
  // negotiated key until hangup, using the refreshed key for future calls.
  useEffect(()=>{session.current?.setKey(key)},[key,uid,pid])
  return {
    recording,view,
    dial(video) {
      if (!session.current) return setView({phase:'error',reason:'Для звонка нужен ключ чата. Проверьте подключение обоих участников.'})
      session.current.dial(video)
    },
    flip:()=>session.current?.flip(),
    answer:()=>session.current?.answer(),
    end:()=>{ session.current?.leave(); setView(null) },
  }
}

function Feed({stream,local,audio,onPlayback}) {
  const ref = useRef()
  const [blocked,setBlocked]=useState(false)
  useEffect(()=>{
    const el=ref.current
    let mounted=true
    const play=()=>{
      if (!mounted || document.hidden) return
      el.play().catch(()=>{
        if (mounted && el.paused) setBlocked(true)
      })
    }
    const paused=()=>{
      if (!mounted) return
      onPlayback?.(null)
      if (!document.hidden) setBlocked(true)
    }
    el.srcObject=stream
    el.addEventListener('pause',paused)
    document.addEventListener('visibilitychange',play)
    play()
    return ()=>{
      mounted=false
      document.removeEventListener('visibilitychange',play)
      el.removeEventListener('pause',paused)
      el.srcObject=null
    }
  },[stream,onPlayback])
  const playing=()=>{
    setBlocked(false)
    onPlayback?.(stream)
  }
  return <>
    {audio ? <audio className="peer-audio" ref={ref} autoPlay onPlaying={playing}/> :
      <video className="call-picture" disablePictureInPicture ref={ref} muted playsInline autoPlay onPlaying={playing}/>}
    {blocked && <button className={'allow-play '+(audio?'sound':'picture')} onClick={()=>ref.current.play().catch(()=>{})}>
      {audio?<Volume2 size={20}/>:<Video size={20}/>}{audio?'Включить звук':local?'Показать камеру':'Показать видео'}</button>}
  </>
}

const states={
  keys:'Ждём ключ чата…',incoming:'Входящий вызов',preparing:'Подготовка…',ringing:'Вызов…',
  connecting:'Соединяем…',reconnecting:'Восстанавливаем связь…',
}
function tone() {
  try {
    const ctx = new AudioContext()
    const ring = () => {
      if (document.hidden || ctx.state!=='running') return
      for (const [index,freq] of [523,659,784].entries()) {
        const osc=ctx.createOscillator(), gain=ctx.createGain(), start=ctx.currentTime+index*.17
        osc.frequency.value=freq
        gain.gain.setValueAtTime(.001,start)
        gain.gain.linearRampToValueAtTime(.08,start+.025)
        gain.gain.exponentialRampToValueAtTime(.001,start+.4)
        osc.connect(gain).connect(ctx.destination)
        osc.start(start)
        osc.stop(start+.42)
      }
    }
    ctx.resume().then(ring).catch(()=>{})
    const timer=setInterval(ring,2600)
    return ()=>{clearInterval(timer);ctx.close().catch(()=>{})}
  } catch { return undefined }
}

function Picture({stream,small,local,mirror,position,move,swap}) {
  const drag=useRef(null)
  const moved=useRef(false)
  function down(e) {
    if (!e.isPrimary || e.button!==0) return
    const el=e.currentTarget
    const box=el.getBoundingClientRect()
    const area=el.parentElement.parentElement.getBoundingClientRect()
    moved.current=false
    drag.current={id:e.pointerId,x:e.clientX,y:e.clientY,left:box.left-area.left,top:box.top-area.top,
      width:area.width-box.width,height:area.height-box.height}
    el.setPointerCapture(e.pointerId)
  }
  function slide(e) {
    const start=drag.current
    if (!start || start.id!==e.pointerId) return
    if (!moved.current && Math.hypot(e.clientX-start.x,e.clientY-start.y)<6) return
    moved.current=true
    move(dragPosition(start,e.clientX,e.clientY))
  }
  return <div className={small?'call-float':'call-full'}>
    <div className={'call-frame'+(mirror?' mirrored':'')} style={small?{
      left:position.x*100+'%',top:position.y*100+'%',
      transform:'translate('+(-position.x*100)+'%,'+(-position.y*100)+'%)'
    }:undefined}>
      <Feed stream={stream} local={local}/>
      {small && <button className="call-drag" aria-label={local?'Развернуть своё видео':'Развернуть видео партнёра'}
        onPointerDown={down} onPointerMove={slide}
        onLostPointerCapture={()=>{drag.current=null}}
        onPointerCancel={()=>{drag.current=null; moved.current=true}}
        onContextMenu={e=>e.preventDefault()}
        onClick={e=>{if (!moved.current || e.detail===0) swap()}}/>}
    </div>
  </div>
}

export function CallScreen({calls,partner}) {
  const {phase,video,connected,remote,local,reason,audio,route}=calls.view
  const [playing,setPlaying]=useState(null)
  const incoming=phase==='incoming'
  const [seconds,setSeconds]=useState(0)
  const [mute,setMute]=useState(false)
  const [hide,setHide]=useState(false)
  const [bigSelf,setBigSelf]=useState(false)
  const [position,move]=useState({x:1,y:1})
  const selfMain=bigSelf && !hide && !!local && !!remote
  const layout={position,move,swap:()=>{if (remote && local && !hide) setBigSelf(v=>!v)}}
  const {side,switching,cameraError}=calls.view
  const avatar=useAvatar(partner?.avatar_url)
  const name=partner?.name || 'Партнёр'
  useEffect(()=>{
    document.querySelectorAll('.chat-room audio,.chat-room video').forEach(el=>el.pause())
    return ()=>{ window.dispatchEvent(new Event('love:media')) }
  },[])
  useEffect(()=>{ if (incoming) return tone() },[incoming])
  useEffect(()=>{
    if (!connected) return
    const timer=setInterval(()=>setSeconds(Math.floor((Date.now()-connected)/1000)),500)
    return ()=>clearInterval(timer)
  },[connected])
  const duration=Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0')
  return <section className="call-screen" role="dialog" aria-modal="true" aria-label="Звонок">
    {audio && <Feed stream={audio} audio onPlayback={setPlaying}/>}
    {remote && video && <Picture stream={remote} small={selfMain} {...layout}/>}
    {local && video && !hide && <Picture stream={local} local small={!selfMain} mirror={side!=='environment'} {...layout}/>}
    <header>
      <small>{video?'Видеозвонок':'Аудиозвонок'}</small>
      <h2>{name}</h2>
      <p role="status">{reason || states[phase] || (playing===audio?'На связи · '+duration:'Ожидаем звук…')}</p>
      {phase==='connected' && route && <small>{route}</small>}
    </header>
    {(!video || !remote) && <div className={'caller'+(incoming?' ringing':'')}>
      {avatar ? <img src={avatar} alt=""/> : name.slice(0,1)}
    </div>}
    {cameraError && <div className="camera-note" role="status">{cameraError}</div>}
    <footer>
      {local && <button aria-pressed={mute} aria-label={mute?'Включить микрофон':'Выключить микрофон'} onClick={()=>{
        local.getAudioTracks().forEach(t=>{ t.enabled=mute })
        setMute(!mute)
      }}>{mute?<MicOff/>:<Mic/>}</button>}
      <button className="hangup" aria-label={incoming?'Отклонить':reason?'Закрыть':'Завершить звонок'} onClick={calls.end}>
        <PhoneOff/>{incoming && <span>Отклонить</span>}{reason && <span>Закрыть</span>}
      </button>
      {incoming && <button className="answer" aria-label="Ответить" onClick={calls.answer}>
        {video?<Video/>:<Phone/>}<span>Ответить</span>
      </button>}
      {local && video && <button disabled={switching} aria-pressed={hide} aria-label={hide?'Включить камеру':'Выключить камеру'} onClick={()=>{
        local.getVideoTracks().forEach(t=>{ t.enabled=hide })
        setBigSelf(false)
        setHide(!hide)
      }}>{hide?<VideoOff/>:<Video/>}</button>}
      {local && video && !hide && <button aria-label="Переключить камеру" disabled={switching}
        onClick={calls.flip}><SwitchCamera/></button>}
    </footer>
  </section>
}
