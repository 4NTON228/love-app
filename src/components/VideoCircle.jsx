import { memo, useEffect, useRef, useState } from 'react'
import { Check, CheckCheck, Play, VolumeX, Minimize2, RotateCw } from 'lucide-react'
import { useBackLayer } from '../hooks/useBack'

export default memo(function VideoCircle({url,isMine,time,readAt}) {
  const ref = useRef(null)
  const [large,expand] = useState(false)
  const [playing,play] = useState(false)
  const [failed,fail] = useState(false)
  function close() {
    const v = ref.current
    v.pause()
    v.muted = true
    expand(false)
  }
  useBackLayer(large, close)

  useEffect(() => {
    const v = ref.current
    let visible = false
    function sync() {
      if (!visible || document.hidden || document.querySelector('.call-screen')) {
        v.pause()
        if (large && !visible) expand(false)
        return
      }
      if (!large) {
        v.muted = true
        v.play().catch(() => {})
      }
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting && entry.intersectionRatio >= .25
      sync()
    }, {threshold:[0,.25]})
    observer.observe(v)
    document.addEventListener('visibilitychange',sync)
    window.addEventListener('love:media',sync)
    function other(e) {
      if (e.target !== v && large && !e.target.muted) close()
    }
    const focus = e => { if (large && e.detail !== v) close() }
    window.addEventListener('love:circle',focus)
    document.addEventListener('play',other,true)
    return () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange',sync)
      window.removeEventListener('love:media',sync)
      window.removeEventListener('love:circle',focus)
      document.removeEventListener('play',other,true)
    }
  },[large,url])

  function toggle() {
    const v = ref.current
    if (failed) { fail(false); v.load() }
    if (!large) {
      // An already playing muted preview will not fire another play event.
      v.closest('.chat-thread')?.querySelectorAll('audio,video').forEach(el=>{
        if (el !== v && !el.muted) el.pause()
      })
      window.dispatchEvent(new CustomEvent('love:circle',{detail:v}))
      expand(true)
      v.muted = false
      v.loop = false
      v.currentTime = 0
      requestAnimationFrame(() => v.scrollIntoView({block:'nearest'}))
    } else if (!v.paused) return v.pause()
    v.play().catch(() => play(false))
  }
  return <div className="circle-player" data-open={large || undefined} role="button"
    aria-label="Видеосообщение" aria-expanded={large} tabIndex={0}
    onKeyDown={e => { if (e.target===e.currentTarget && ['Enter',' '].includes(e.key)) { e.preventDefault(); toggle() } }}
    onClick={e => { e.stopPropagation(); toggle() }}>
    <video src={url} ref={ref} muted={!large} loop={!large} playsInline preload="auto" disablePictureInPicture
      onPlaying={()=>play(true)} onPause={()=>play(false)} onError={()=>fail(true)}
      onEnded={close} onTimeUpdate={e=>{
        const v=e.currentTarget
        v.parentElement.style.setProperty('--played',(large && v.duration ? 360*v.currentTime/v.duration : 0)+'deg')
      }}/>
    {!playing && <span className="circle-play">{failed ? <RotateCw/> : <Play fill="currentColor"/>}</span>}
    {!large && <span className="circle-muted"><VolumeX size={15}/></span>}
    {large && <button aria-label="Свернуть кружок" onClick={e=>{e.stopPropagation();close()}}><Minimize2 size={19}/></button>}
    <span className="circle-stamp">{time}{isMine && (readAt ? <CheckCheck size={14}/> : <Check size={14}/>)}</span>
  </div>
})
