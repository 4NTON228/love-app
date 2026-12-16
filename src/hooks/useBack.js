import { useEffect, useLayoutEffect, useRef } from 'react'
import { backSwipe } from '../lib/navigation'

// Dismiss the currently open layer before leaving the underlying section.
export function useBackLayer(open, close) {
  useLayoutEffect(() => {
    if (!open) return
    const handle = e => {
      if (!e.defaultPrevented) {
        e.preventDefault()
        close()
      }
    }
    window.addEventListener('love:back',handle)
    return () => window.removeEventListener('love:back',handle)
  }, [open,close])
}

export function useBack(back) {
  const latest = useRef(back)
  useLayoutEffect(() => { latest.current = back })
  useEffect(() => {
    let start
    const reset = () => { start = null }
    const begin = e => {
      reset()
      if (e.touches.length !== 1 || window.visualViewport?.scale > 1.01) return
      if (e.target.closest('input,textarea,select,audio,video[controls],.rec-button,.rec-bar,.search-tabs,.dock,[data-horizontal]')) return
      const t = e.touches[0]
      start = { x:t.clientX, y:t.clientY, id:t.identifier, viewer:!!e.target.closest('.viewer-photo') }
    }
    const move = e => {
      if (!start) return
      const t = e.touches[0]
      if (!t || Math.abs(t.clientY-start.y) > Math.max(16, Math.abs(t.clientX-start.x))) reset()
    }
    const end = e => {
      const t = e.changedTouches[0], p = start
      reset()
      if (!p || e.touches.length || t.identifier !== p.id) return
      if (!backSwipe(p.x,p.y,t.clientX,t.clientY,window.innerWidth,p.viewer)) return
      if (e.cancelable) e.preventDefault()
      // The photo viewer uses the middle of the screen for previous/next.
      e.stopPropagation()
      if (window.dispatchEvent(new Event('love:back',{cancelable:true}))) latest.current()
    }
    const opts = {capture:true, passive:true}
    window.addEventListener('touchstart',begin,opts)
    window.addEventListener('touchmove',move,opts)
    window.addEventListener('touchcancel',reset,opts)
    window.addEventListener('touchend',end,{capture:true,passive:false})
    return () => {
      window.removeEventListener('touchstart',begin,true)
      window.removeEventListener('touchmove',move,true)
      window.removeEventListener('touchcancel',reset,true)
      window.removeEventListener('touchend',end,true)
    }
  },[])
}
