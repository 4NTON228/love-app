// One instance per mounted user + partner. No credentials, photos or API
// responses are put into localStorage, the service worker or IndexedDB.
export const LINK_TTL = 15 * 60
const refreshAfter = (LINK_TTL - 180) * 1000
const retryAfter = 15000

export function createLinkCache(sign, now = Date.now) {
  const links = new Map()
  const pending = new Map()
  const batch = new Set()
  let scheduled = false

  const read = ref => {
    const entry = links.get(ref)
    return entry?.expires > now() ? entry.url : null
  }

  async function flush() {
    scheduled = false
    const keys = [...batch]
    batch.clear()
    const started = now()
    let resolved
    try {
      resolved = await sign(keys)
    } catch { /* Retry failed requests without extending the previous URL. */ }
    const time = now()
    for (const ref of keys) {
      const url = resolved?.[ref]
      const prev = links.get(ref)
      if (url) {
        links.set(ref, {url, refresh:started + refreshAfter, expires:started + LINK_TTL * 1000})
      } else {
        links.set(ref, {url:read(ref), expires:prev?.expires || 0, refresh:time + retryAfter})
      }
      pending.get(ref).done()
      pending.delete(ref)
    }
    for (const [ref, entry] of links) {
      if (entry.expires <= time && entry.refresh <= time) links.delete(ref)
    }
  }

  async function ensure(refs) {
    const wait = []
    const time = now()
    for (const ref of new Set(refs)) {
      if (links.get(ref)?.refresh > time) continue
      if (!pending.has(ref)) {
        let done
        const promise = new Promise(resolve => { done = resolve })
        pending.set(ref, {promise,done})
        batch.add(ref)
      }
      wait.push(pending.get(ref).promise)
    }
    if (batch.size && !scheduled) {
      scheduled = true
      queueMicrotask(flush)
    }
    await Promise.all(wait)
    let next = now() + refreshAfter
    for (const ref of refs) {
      const entry = links.get(ref)
      if (entry) next = Math.min(next,entry.refresh)
    }
    return Math.max(1000,next - now())
  }
  return {read,ensure}
}

// Short-lived, in-memory snapshots keep the last view visible during refresh.
// Mutations invalidate dependent screens and supersede any older in-flight read.
export function createSnapshots(now = Date.now) {
  const slots = new Map()
  const read = key => {
    const entry = slots.get(key)
    return entry && now() - entry.at < 30000 ? entry.value : undefined
  }
  function put(key,value) {
    slots.set(key,{value,at:now()})
    return value
  }
  function forget(...keys) {
    for (const key of keys) slots.delete(key)
  }
  function load(key,fetcher,force = false) {
    const previous = slots.get(key)
    if (previous?.pending && !force) return previous.pending
    if (!force && previous && now() - previous.at < 3000) return Promise.resolve(previous.value)
    const entry = {value:previous?.value, at:previous?.at ?? -Infinity}
    slots.set(key,entry)
    entry.pending = Promise.resolve().then(fetcher).then(value => {
      if (slots.get(key) === entry) return put(key,value)
      return slots.get(key)?.pending ?? read(key)
    }).finally(() => { delete entry.pending })
    return entry.pending
  }
  return {read,load,put,forget}
}
