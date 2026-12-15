import { useState, useEffect, useMemo } from 'react'
import { downloadAndDecrypt, isPrivate, signPhotos } from '../lib/mediaUtils'

export function usePhotos(rows) {
  const [signed, setSigned] = useState({})
  const refs = useMemo(() => [...new Set((rows || []).flatMap(r => [r.photo_url, r.thumb_url]).filter(isPrivate))], [rows])
  useEffect(() => {
    if (!refs.length) return
    let disposed = false
    let timer
    async function refresh() {
      clearTimeout(timer)
      try {
        const links = await signPhotos(refs)
        if (!disposed) {
          setSigned(links)
          timer = setTimeout(refresh, 12 * 60 * 1000)
        }
      } catch {
        if (!disposed) timer = setTimeout(refresh, 30000)
      }
    }
    const resume = () => { if (!document.hidden) refresh() }
    refresh()
    document.addEventListener('visibilitychange', resume)
    return () => {
      disposed = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [refs])
  return useMemo(() => {
    const url = ref => isPrivate(ref) ? signed[ref] || null : ref
    return (rows || []).map(row => ({ ...row, photo_url: url(row.photo_url), thumb_url: url(row.thumb_url) }))
  }, [rows, signed])
}

// Decrypt chat attachments only near the viewport. Keep blob URLs out of the DB.
export function useChatMedia(msg, keys, element) {
  const ref = [msg.photo_url, msg.audio_url, msg.video_url].find(isPrivate)
  const [result, setResult] = useState(null)
  const [retry, setRetry] = useState(0)
  const meta = JSON.stringify(msg.photo_enc_meta)
  useEffect(() => {
    if (!ref || !keys.length) return
    let gone = false
    let url
    const load = async () => {
      try {
        url = await downloadAndDecrypt(ref, JSON.parse(meta), keys)
        if (gone) URL.revokeObjectURL(url)
        else setResult({ ref, url })
      } catch {
        if (!gone) setResult({ ref, failed: true })
      }
    }
    let observer
    if (window.IntersectionObserver && element.current) {
      observer = new IntersectionObserver(entries => {
        if (!entries.some(e => e.isIntersecting)) return
        observer.disconnect()
        load()
      }, { rootMargin: '350px' })
      observer.observe(element.current)
    } else load()
    return () => {
      gone = true
      observer?.disconnect()
      if (url) URL.revokeObjectURL(url)
    }
  }, [ref, keys, meta, element, retry])
  if (!ref) return { message: msg }
  if (result?.ref !== ref || !result.url) {
    return { message: msg, waiting: true, failed: result?.failed || !keys.length,
      retry: () => { setResult(null); setRetry(v => v + 1) } }
  }
  const field = msg.photo_url === ref ? 'photo_url' : msg.video_url === ref ? 'video_url' : 'audio_url'
  return { message: { ...msg, [field]: result.url } }
}
