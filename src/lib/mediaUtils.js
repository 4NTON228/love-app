import { LINK_TTL } from './sessionCache.js'
/**
 * Media pipeline utilities.
 *
 * Provides:
 *   compressImage      — resize + quality-reduce before upload
 *   createThumbnail    — small preview for list rendering
 *   uploadChatFile    — encrypt before uploading to private storage
 *   downloadAndDecrypt — download encrypted blob → decrypt → return object URL
 *
 * All canvas operations are async to avoid blocking the main thread.
 * Object URLs returned by this module MUST be revoked by the caller when done.
 */

import { supabase } from './supabase'
import { mediaLocation } from './mediaLocation'

export const locate = value => mediaLocation(value,import.meta.env.VITE_SUPABASE_URL)
import {
  generateFileKey,
  encryptFile,
  decryptFile,
  encryptFileKey,
  decryptFileKey,
  buildFileEncMeta,
} from './crypto'

// ── Constants ────────────────────────────────────────────────────────────────

const MAX_FULL_W      = 1600  // px — max width/height for full image
const FULL_QUALITY    = 0.85  // JPEG quality for full image
const THUMB_W         = 320   // px — max width/height for thumbnail
const THUMB_QUALITY   = 0.75

const ALLOWED_TYPES   = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']
const MAX_FILE_MB     = 10

// ── Validation ───────────────────────────────────────────────────────────────

export function validateImageFile(file) {
  if (!file) return 'Файл не выбран'
  if (!ALLOWED_TYPES.includes(file.type)) return 'Формат: JPEG, PNG, WebP, GIF'
  if (file.size > MAX_FILE_MB * 1024 * 1024) return `Макс. размер: ${MAX_FILE_MB} МБ`
  return null
}

// ── Canvas helpers ────────────────────────────────────────────────────────────

/**
 * Load a File / Blob into an HTMLImageElement.
 * Returns a Promise<HTMLImageElement>.
 */
function loadImage(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob)
    const img = new Image()
    img.onload  = () => { URL.revokeObjectURL(url); resolve(img) }
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Image load failed')) }
    img.src = url
  })
}

/**
 * Draw image to canvas at target dimensions and export as Blob.
 */
function canvasToBlob(img, maxDim, quality, type = 'image/jpeg') {
  return new Promise((resolve, reject) => {
    let w = img.naturalWidth
    let h = img.naturalHeight
    if (w > maxDim || h > maxDim) {
      if (w > h) { h = Math.round((h / w) * maxDim); w = maxDim }
      else       { w = Math.round((w / h) * maxDim); h = maxDim }
    }
    const canvas = document.createElement('canvas')
    canvas.width  = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) { reject(new Error('Canvas not available')); return }
    ctx.drawImage(img, 0, 0, w, h)
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Canvas toBlob failed')), type, quality)
  })
}

// ── Public API ───────────────────────────────────────────────────────────────

/**
 * Compress an image File.
 * Returns a Blob at reduced dimensions + quality.
 * GIFs are returned as-is (no canvas re-encode, would lose animation).
 */
export async function compressImage(file) {
  if (file.type === 'image/gif') return file   // preserve gif animation
  const img = await loadImage(file)
  return canvasToBlob(img, MAX_FULL_W, FULL_QUALITY)
}

/**
 * Create a small thumbnail Blob from a File.
 */
export async function createThumbnail(file) {
  if (file.type === 'image/gif') return file
  const img = await loadImage(file)
  return canvasToBlob(img, THUMB_W, THUMB_QUALITY)
}


const storage = () => supabase.storage.from('pair-media')
const prefix = 'pair-media:'
export const isPrivate = url => typeof url === 'string' && url.startsWith(prefix)
const pathOf = ref => ref.slice(prefix.length)

// The DB holds permanent object references, never time-limited URLs.
async function put(uid, pid, blob, label='') {
  if (!uid) throw new Error('Войдите в аккаунт')
  const path = [uid, pid || 'solo', label + crypto.randomUUID()].join('/')
  const { error } = await storage().upload(path, blob, { contentType: blob.type, cacheControl: '0' })
  if (error) throw error
  return prefix + path
}

export async function uploadAvatar(file, uid) {
  const err = validateImageFile(file)
  if (err) throw new Error(err)
  const jpeg = await canvasToBlob(await loadImage(file), 640, FULL_QUALITY)
  return put(uid, null, jpeg, 'avatar-')
}

export async function uploadPhoto(file, uid, pid) {
  const err = validateImageFile(file)
  if (err) throw new Error(err)
  return put(uid, pid, await compressImage(file))
}

export async function processAndUpload(file, uid, pid) {
  const err = validateImageFile(file)
  if (err) throw new Error(err)
  // Decode the original once. A GIF stays animated in the viewer, with
  // a small still for the grid instead of a second copy of the entire file.
  const image = await loadImage(file)
  const results = await Promise.allSettled([
    file.type === 'image/gif' ? put(uid,pid,file)
      : canvasToBlob(image,MAX_FULL_W,FULL_QUALITY).then(blob => put(uid,pid,blob)),
    canvasToBlob(image,THUMB_W,THUMB_QUALITY).then(blob => put(uid,pid,blob)),
  ])
  const failure = results.find(item => item.status === 'rejected')
  if (failure) {
    await removeMedia(uid,results.map(item => item.value))
    throw failure.reason
  }
  return { full:results[0].value, thumb:results[1].value }
}

// Never derive deletion targets from arbitrary URLs or another user's paths.
export async function removeMedia(uid, refs) {
  const files = refs.filter(Boolean)
  const paths = files.filter(isPrivate).map(pathOf)
    .filter(path => path.startsWith(uid + '/') && /^[a-z0-9-]+\/[a-z0-9-]+\/[a-z0-9-]+$/.test(path))
  if (!paths.length) return !files.length
  try {
    const { error, data } = await storage().remove(paths)
    return !error && data?.length === files.length
  } catch { return false }
}

export async function deleteWithMedia(table, id, uid, columns) {
  const { data, error } = await supabase.from(table).delete().eq('id', id).eq('user_id', uid)
    .select(columns.join(',')).single()
  if (error || !data) return 'failed'
  const removed = await removeMedia(uid, columns.map(key => data[key]))
  return removed ? 'deleted' : 'retained'
}

export async function uploadChatFile(file, uid, pid, roomKey, cache) {
  if (!pid || !roomKey) throw new Error('Дождитесь обмена ключами')
  if (file.size > 48 * 1024 * 1024) throw new Error('Максимальный размер файла — 48 МБ')
  const fileKey = await generateFileKey()
  const { encryptedBuffer, iv } = await encryptFile(await file.arrayBuffer(), fileKey)
  const meta = buildFileEncMeta({
    iv, encryptedFileKeyEnvelope: await encryptFileKey(fileKey, roomKey),
    mimeType: file.type.split(';')[0], originalSize: file.size,
  })
  const encrypted = new Blob([encryptedBuffer], { type: 'application/octet-stream' })
  const ref = await put(uid, pid, encrypted)
  cache?.put(ref, encrypted)
  return { ref, meta }
}

export async function downloadAndDecrypt(ref, meta, roomKeys, cache) {
  const file = locate(ref)
  if (file?.bucket === 'photos') {
    const { data, error } = await supabase.storage.from('photos').download(file.path)
    if (error || !data) throw new Error('Missing attachment')
    return URL.createObjectURL(data)
  }
  if (!file || !meta) throw new Error('Missing media metadata')
  let key
  for (const roomKey of roomKeys) {
    try { key = await decryptFileKey(meta.file_key_enc, roomKey); break }
    catch { /* try older partner keys */ }
  }
  if (!key) throw new Error('No matching key')
  const download = async () => {
    const { data, error } = await storage().download(file.path)
    if (error || !data) throw error || new Error('Missing attachment')
    return data
  }
  const iv = Uint8Array.from(atob(meta.iv), c => c.charCodeAt(0))
  const data = await (cache ? cache.get(ref, download) : download())
  let plain
  try {
    plain = await decryptFile(await data.arrayBuffer(), key, iv)
  } catch (error) {
    cache?.forget(ref)
    throw error
  }
  const type = /^(audio|video)\/[a-z0-9.+-]+$/.test(meta.mime) || ALLOWED_TYPES.includes(meta.mime)
    ? meta.mime : 'application/octet-stream'
  return URL.createObjectURL(new Blob([plain], { type }))
}

export async function signPhotos(refs) {
  const links = Object.create(null)
  const groups = new Map()
  for (const ref of refs) {
    const file = locate(ref)
    if (!file) continue
    if (!groups.has(file.bucket)) groups.set(file.bucket, new Map())
    const paths = groups.get(file.bucket)
    if (!paths.has(file.path)) paths.set(file.path, [])
    paths.get(file.path).push(ref)
  }
  // Old and new photos may live in different buckets. A failed batch must
  // not throw away other valid results or block the whole album.
  await Promise.allSettled([...groups].map(async ([bucket, paths]) => {
    const names = [...paths.keys()]
    for (let i=0; i<names.length; i+=100) {
      const {data,error} = await supabase.storage.from(bucket).createSignedUrls(names.slice(i,i+100),LINK_TTL)
      if (error || !data) continue
      for (const item of data) {
        if (item.signedUrl) for (const ref of paths.get(item.path) || []) links[ref] = item.signedUrl
      }
    }
  }))
  return links
}
