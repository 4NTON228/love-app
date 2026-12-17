import { useState, useEffect, useMemo, useContext, createContext } from 'react'
import { downloadAndDecrypt, isPrivate, locate, signPhotos } from '../lib/mediaUtils'
import { legacyThumbnail, previewUrl } from '../lib/mediaLocation'

import { createLinkCache } from '../lib/sessionCache'

export const MediaContext = createContext(null)

export function usePhotos(items, legacy = true) {
  const rows = useMemo(() => (items || []).map(item => {
    if (!legacy || item.thumb_url) return item
    const thumb = legacyThumbnail(item.photo_url, import.meta.env.VITE_SUPABASE_URL)
    return thumb ? {...item, thumb_url:thumb} : item
  }), [items,legacy])
  const shared = useContext(MediaContext)
  // Onboarding runs outside the signed-in pair and has its own cache.
  const cache = useMemo(() => shared || createLinkCache(signPhotos), [shared])
  const [revision,update] = useState(0)
  const signature = useMemo(() => JSON.stringify([...new Set(rows
    .flatMap(row => [row.photo_url, row.thumb_url]).filter(locate))]), [rows])
  useEffect(() => {
    const refs = JSON.parse(signature)
    if (!refs.length) return
    let disposed = false
    let timer
    let loading = false
    async function refresh() {
      if (disposed || loading || document.hidden) return
      loading = true
      clearTimeout(timer)
      const delay = await cache.ensure(refs)
      loading = false
      if (disposed) return
      update(n => n+1)
      timer = setTimeout(refresh,delay)
    }
    refresh()
    document.addEventListener('visibilitychange',refresh)
    window.addEventListener('online',refresh)
    return () => {
      disposed = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange',refresh)
      window.removeEventListener('online',refresh)
    }
  }, [cache,signature])
  return useMemo(() => {
    const url = ref => locate(ref) ? cache.read(ref) : previewUrl(ref)
    return rows.map(row => ({ ...row,photo_url:url(row.photo_url),thumb_url:url(row.thumb_url) }))
  // The cache changes only when a batch completes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows,cache,revision])
}

export function useAvatar(value) {
  const rows = useMemo(() => [{ photo_url:value }], [value])
  const avatar = usePhotos(rows)[0]
  return avatar.thumb_url || avatar.photo_url || null
}

// Decrypt chat attachments only near the viewport. Keep blob URLs out of the DB.
export function useChatMedia(msg, keys, element) {
  const cache = useContext(MediaContext)?.attachments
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
        url = await downloadAndDecrypt(ref, meta ? JSON.parse(meta) : null, keys, cache)
        if (gone) URL.revokeObjectURL(url)
        else setResult({ ref, url, keys, meta })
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
      }, { rootMargin: field === 'video_url' ? '0px' : '200px' })
      observer.observe(element.current)
    } else load()
    return () => {
      gone = true
      observer?.disconnect()
      if (url) URL.revokeObjectURL(url)
    }
  }, [ref, keys, meta, element, retry, encrypted, cache, field])
  if (!ref) return { message: msg }
  const clean = { ...msg, photo_url:null, video_url:null, audio_url:null }
  if (previewUrl(ref)) return { message:{...clean,[field]:ref} }
  if (result?.ref !== ref || result.keys !== keys || result.meta !== meta || !result.url) {
    return { message: clean, waiting: true, failed: result?.failed || !locate(ref) || (encrypted && !keys.length),
      retry: () => { setResult(null); setRetry(v => v + 1) } }
  }
  return { message: { ...clean, [field]: result.url } }
}
