// The wrapping key never goes into localStorage, a backup or a network request.
// A readwrite transaction serializes first use across tabs. Never replace a
// missing key on read: restoring a password backup is a separate operation.
export async function deviceKey(uid, mode = 'read') {
  const candidate = mode === 'create'
    ? await crypto.subtle.generateKey({name:'AES-GCM',length:256}, false, ['encrypt','decrypt'])
    : null
  return new Promise((resolve,reject) => {
    const open = indexedDB.open('love.device-keys',1)
    open.onupgradeneeded = () => open.result.createObjectStore('keys')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      try {
        const tx = db.transaction('keys', mode === 'read' ? 'readonly' : 'readwrite')
        const store = tx.objectStore('keys')
        let key
        tx.oncomplete = () => resolve(key)
        tx.onabort = () => reject(tx.error || new Error('Key storage failed'))
        if (mode === 'delete') store.delete(uid)
        else {
          const request = store.get(uid)
          request.onsuccess = () => {
            key = request.result
            if (!key && candidate) {
              key = candidate
              try { store.add(key,uid) } catch { tx.abort() }
            }
          }
        }
      } catch (error) { reject(error) }
      finally { db.close() }
    }
  })
}
