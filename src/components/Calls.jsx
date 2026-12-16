import { useState, useRef, useEffect } from 'react'
import { Phone, PhoneOff, Video, VideoOff, Mic, MicOff, Volume2 } from 'lucide-react'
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
    answer:()=>session.current?.answer(),
    end:()=>{ session.current?.leave(); setView(null) },
  }
}

function Feed({stream,local,video}) {
  const ref = useRef()
  const [blocked,setBlocked]=useState(false)
  useEffect(()=>{
    const el=ref.current
    el.srcObject=stream
    el.play().catch(()=>setBlocked(true))
    return ()=>{ el.srcObject=null }
  },[stream])
  return <>
    <video className={local?'self-view':'peer-view'} hidden={!video} ref={ref} muted={local} playsInline autoPlay
      onPlaying={()=>setBlocked(false)}/>
    {blocked && <button className="allow-play" onClick={()=>ref.current.play().catch(()=>{})}>
      <Volume2 size={20}/>{local?'Показать камеру':'Включить звук'}</button>}
  </>
}

const states={
  keys:'Ждём ключ чата…',incoming:'Входящий вызов',preparing:'Подготовка…',ringing:'Вызов…',
  connecting:'Соединяем…',fallback:'Пробуем запасную связь…',reconnecting:'Восстанавливаем связь…',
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

export function CallScreen({calls,partner}) {
  const {phase,video,connected,remote,local,reason,relay,sound}=calls.view
  const [blocked,setBlocked]=useState(false)
  useEffect(()=>{
    if (!relay || !sound) return
    const update=()=>setBlocked(sound.state!=='running')
    update()
    sound.addEventListener('statechange',update)
    return ()=>sound.removeEventListener('statechange',update)
  },[relay,sound])
  const incoming=phase==='incoming'
  const [seconds,setSeconds]=useState(0)
  const [mute,setMute]=useState(false)
  const [hide,setHide]=useState(false)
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
    {relay && video && <img className="peer-view relay-picture" ref={relay.attach} alt=""/>}
    {blocked && relay && <button className="allow-play" onClick={()=>sound.resume().catch(()=>{})}>
      <Volume2 size={20}/>Включить звук</button>}
    {remote && <Feed stream={remote} video={video} local={false}/>}
    {local && video && !hide && <Feed stream={local} video local/>}
    <header>
      <small>{video?'Видеозвонок':'Аудиозвонок'}</small>
      <h2>{name}</h2>
      <p role="status">{reason || states[phase] || ('На связи · '+duration)}</p>
      {relay && phase==='connected' && <small>Запасная связь{video?' · низкое качество':''}</small>}
    </header>
    {(!video || (!relay && !remote)) && <div className={'caller'+(incoming?' ringing':'')}>
      {partner?.avatar_url ? <img src={partner.avatar_url} alt=""/> : name.slice(0,1)}
    </div>}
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
      {local && video && <button aria-pressed={hide} aria-label={hide?'Включить камеру':'Выключить камеру'} onClick={()=>{
        local.getVideoTracks().forEach(t=>{ t.enabled=hide })
        setHide(!hide)
      }}>{hide?<VideoOff/>:<Video/>}</button>}
    </footer>
  </section>
}
