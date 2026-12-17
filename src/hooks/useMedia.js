import { useState, useEffect, useMemo } from 'react'
import { downloadAndDecrypt, isPrivate, locate, signPhotos } from '../lib/mediaUtils'
import { previewUrl } from '../lib/mediaLocation'

export function usePhotos(rows) {
  const [signed, setSigned] = useState({})
  const refs = useMemo(() => [...new Set((rows || []).flatMap(r => [r.photo_url, r.thumb_url]).filter(locate))], [rows])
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
    const url = ref => locate(ref) ? signed[ref] || null : previewUrl(ref)
    return (rows || []).map(row => ({ ...row, photo_url: url(row.photo_url), thumb_url: url(row.thumb_url) }))
  }, [rows, signed])
}

export function useAvatar(value) {
  const rows = useMemo(() => [{ photo_url:value }], [value])
  return usePhotos(rows)[0]?.photo_url || null
}

// Decrypt chat attachments only near the viewport. Keep blob URLs out of the DB.
export function useChatMedia(msg, keys, element) {
  const field = ['photo_url','video_url','audio_url'].find(name => msg[name])
  const ref = field ? msg[field] : null
  const encrypted = isPrivate(ref)
  const [result, setResult] = useState(null)
  const [retry, setRetry] = useState(0)
  const meta = JSON.stringify(msg.photo_enc_meta)
  useEffect(() => {
    if (!locate(ref) || (encrypted && !keys.length)) return
    let gone = false
    let url
    const load = async () => {
      try {
        url = await downloadAndDecrypt(ref, meta ? JSON.parse(meta) : null, keys)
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
  }, [ref, keys, meta, element, retry, encrypted])
  if (!ref) return { message: msg }
  const clean = { ...msg, photo_url:null, video_url:null, audio_url:null }
  if (previewUrl(ref)) return { message:{...clean,[field]:ref} }
  if (result?.ref !== ref || !result.url) {
    return { message: clean, waiting: true, failed: result?.failed || !locate(ref) || (encrypted && !keys.length),
      retry: () => { setResult(null); setRetry(v => v + 1) } }
  }
  return { message: { ...clean, [field]: result.url } }
}
