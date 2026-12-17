// Public links from the original client are identifiers only. Never fetch
// arbitrary remote URLs found in a profile, calendar item or message.
export function mediaLocation(value, origin) {
  if (typeof value !== 'string' || value.length > 2048) return null
  let bucket, path
  if (value.startsWith('pair-media:')) {
    bucket = 'pair-media'
    path = value.slice('pair-media:'.length)
  } else {
    try {
      const prefix = '/storage/v1/object/public/photos/'
      const url = new URL(value)
      if (url.protocol !== 'https:' || url.origin !== new URL(origin).origin ||
          url.username || url.password || !url.pathname.startsWith(prefix) ||
          /(?:%2f|%5c|%2e|\\|\/\.\.?\/)/i.test(value.split('?')[0])) return null
      bucket = 'photos'
      path = decodeURIComponent(url.pathname.slice(prefix.length))
    } catch { return null }
  }
  if (/[\\?#%]/.test(path) || [...path].some(c => c.charCodeAt(0)<32) ||
      path.split('/').some(part => !part || part === '.' || part === '..')) return null
  return {bucket,path}
}

export function previewUrl(value) {
  return typeof value === 'string' && (/^blob:/.test(value) || /^\/(?!\/)[a-z0-9._/-]+$/i.test(value))
    ? value : null
}
