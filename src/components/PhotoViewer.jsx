import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X, Trash2, Image, Pencil, Play, Pause, ChevronRight, ChevronLeft, MapPin } from 'lucide-react'
import { formatDate, photoSource, storyDate } from '../lib/photoStories'
import { useBackLayer } from '../hooks/useBack'

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

// A photo reached by swiping may have no visible thumbnail to return to.
function thumbnailTransform(stage, id) {
  const tile = document.querySelector(`[data-photo-id="${CSS.escape(String(id))}"] .story-frame`)
  if (!tile) return 'scale(.94)'
  const a = tile.getBoundingClientRect()
  const b = stage.parentElement.getBoundingClientRect()
  if (!b.width || a.bottom < 0 || a.top > window.innerHeight) return 'scale(.94)'
  const x = a.left + a.width / 2 - b.left - b.width / 2
  const y = a.top + a.height / 2 - b.top - b.height / 2
  return `translate(${x}px,${y}px) scale(${a.width/b.width})`
}

export default function PhotoViewer({ item, index, total, close, move, remove, edit, errors, fail }) {
  const viewer = useRef(null)
  const stage = useRef(null)
  const swipe = useRef(null)
  const closing = useRef(false)
  const direction = useRef(0)
  const [playing,setPlaying] = useState(false)
  const [ready,setReady] = useState(null)
  const src = photoSource(item,errors,true)
  const preview = photoSource(item,errors)
  const loaded = !src || ready === src

  useLayoutEffect(() => {
    const node = stage.current
    if (reduced() || !node.animate) return
    const dx = direction.current
    const transform = dx ? `translateX(${dx*14}%)` : thumbnailTransform(node,item.id)
    const animation = node.animate([{transform,opacity:.35},{transform:'none',opacity:1}],{
      duration:dx ? 245 : 325, easing:'cubic-bezier(.16,.76,.24,1)',
    })
    return () => animation.cancel()
  },[item.id])

  useLayoutEffect(() => {
    const behind = document.querySelectorAll('.app-content, .dock')
    const previous = document.activeElement
    behind.forEach(node => { node.inert = true })
    viewer.current.focus({preventScroll:true})
    return () => {
      behind.forEach(node => { node.inert = false })
      previous?.focus({preventScroll:true})
    }
  },[])

  function dismiss() {
    if (closing.current) return
    closing.current = true
    const node = stage.current
    if (reduced() || !node.animate) return close()
    const transform = thumbnailTransform(node,item.id)
    node.animate([{transform:getComputedStyle(node).transform}, {transform}],{
      duration:195,easing:'ease-in',fill:'forwards',
    })
    const fade = viewer.current.animate([{opacity:1},{opacity:0}],{duration:200,fill:'forwards'})
    fade.onfinish = close
  }

  function step(delta) {
    if (closing.current || index+delta < 0 || index+delta >= total) return
    direction.current = Math.sign(delta)
    move(delta)
  }

  useBackLayer(true, dismiss)
  useEffect(() => {
    const key = e => {
      if (e.key === 'Escape') dismiss()
      if (e.key === 'ArrowLeft') step(-1)
      if (e.key === 'ArrowRight') step(1)
    }
    window.addEventListener('keydown',key)
    return () => window.removeEventListener('keydown',key)
  })

  function resetDrag() {
    swipe.current = null
    const node = stage.current
    node.removeAttribute('data-dragging')
    node.style.removeProperty('transform')
  }

  function drag(e) {
    if (!swipe.current) return
    if (e.touches.length !== 1 || window.visualViewport?.scale > 1.01) return resetDrag()
    if (reduced()) return
    const dx = e.touches[0].clientX - swipe.current.clientX
    const dy = e.touches[0].clientY - swipe.current.clientY
    const node = stage.current
    const edge = (dx > 0 && !index) || (dx < 0 && index === total-1)
    node.dataset.dragging = ''
    node.style.transform = Math.abs(dx) > Math.abs(dy)
      ? `translateX(${dx*(edge ? .14 : .55)}px)`
      : `translateY(${Math.max(0,dy)*.55}px) scale(${1-Math.min(.12,Math.max(0,dy)/1500)})`
  }

  function release(e) {
    const start = swipe.current
    if (!start || e.touches.length || window.visualViewport?.scale > 1.01) return resetDrag()
    const dx = e.changedTouches[0].clientX - start.clientX
    const dy = e.changedTouches[0].clientY - start.clientY
    if (dy > 78 && dy > Math.abs(dx)*1.5) return dismiss()
    resetDrag()
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy)*1.5) step(dx < 0 ? 1 : -1)
  }

  return createPortal(<div className="viewer" ref={viewer} role="dialog" tabIndex={-1} aria-modal="true" aria-label="Просмотр фото">
    {preview && <div className="story-glow" style={{backgroundImage:'url("'+preview+'")'}}/>}
    <header>
      <button aria-label="Закрыть" onClick={dismiss}><X size={21}/></button>
      <span>{index + 1} из {total}</span>
      {total > 1 && <button aria-label={playing ? 'Пауза' : 'Слайд-шоу'} onClick={() => {
        if (!playing && index === total-1) step(-index)
        setPlaying(!playing)
      }}>{playing ? <Pause size={18}/> : <Play size={18}/>}</button>}
      {edit && <button aria-label="Изменить историю" onClick={edit}><Pencil size={17}/></button>}
      {remove && <button aria-label="Удалить фото" onClick={remove}><Trash2 size={18}/></button>}
      <div className="story-track"><i key={item.id} className={playing ? 'showing' : ''}
        style={{animationPlayState:loaded ? 'running' : 'paused'}}
        onAnimationEnd={() => { if (index < total-1) step(1); else setPlaying(false) }}/></div>
    </header>
    <div className="viewer-photo" onTouchStart={e => {
      if (e.touches.length === 1) swipe.current = e.touches[0]
      else resetDrag()
    }} onTouchMove={drag} onTouchCancel={resetDrag} onTouchEnd={release}>
      <div className="photo-stage" key={item.id} ref={stage}>
        {!loaded && preview && preview !== src && <img src={preview} alt="" onError={() => fail(preview)}/>}
        {src ? <img key={src} src={src} alt={item.title || 'Фото'} draggable={false}
          className={loaded ? 'ready' : 'loading'} onLoad={() => setReady(src)} onError={() => fail(src)}/>
          : <Image size={54}/>}
      </div>
    </div>
    <footer>
      <button disabled={!index} aria-label="Предыдущее фото" onClick={() => step(-1)}><ChevronLeft/></button>
      <div key={item.id} aria-live="polite"><small>{formatDate(storyDate(item))}</small>
        <h2>{item.title || 'Наш момент'}</h2>
        {item.place && <span className="story-place"><MapPin size={14}/>{item.place}</span>}
        {item.description && <p>{item.description}</p>}</div>
      <button disabled={index === total-1} aria-label="Следующее фото" onClick={() => step(1)}><ChevronRight/></button>
    </footer>
  </div>,document.body)
}
