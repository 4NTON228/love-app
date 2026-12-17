// Per-pair, memory only. Store ciphertext, never plaintext, URLs or keys.
// A remounted player must still unwrap its key and authenticate the file.
export function createAttachmentCache(limit = 32 * 1024 * 1024, now = Date.now) {
  const saved = new Map()
  const pending = new Map()
  let bytes = 0

  function forget(ref) {
    const entry = saved.get(ref)
    if (entry) bytes -= entry.blob.size
    saved.delete(ref)
  }

  function put(ref, blob) {
    forget(ref)
    if (!blob.size || blob.size > limit) return
    while (bytes + blob.size > limit) forget(saved.keys().next().value)
    bytes += blob.size
    saved.set(ref, {blob, until:now() + 180000})
  }

  function get(ref, download) {
    const cached = saved.get(ref)
    if (cached && cached.until > now()) {
      saved.delete(ref)
      saved.set(ref,cached)
      return Promise.resolve(cached.blob)
    }
    forget(ref)
    if (!pending.has(ref)) {
      const job = Promise.resolve().then(download).then(blob => {
        put(ref,blob)
        return blob
      }).finally(() => pending.delete(ref))
      pending.set(ref,job)
    }
    return pending.get(ref)
  }

  return {get, put, forget}
}
