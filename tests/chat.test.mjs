import test from 'node:test'
import assert from 'node:assert/strict'
import {
  generateIdentityKeys, saveIdentityKeys, getIdentity, deriveRoomKeyFromJwks,
  messageFields, safeDecryptWithKeys, exportBackup, restoreBackup, forgetIdentity,
  generateFileKey, encryptFile, decryptFile, encryptFileKey, decryptFileKey,
} from '../src/lib/crypto.js'
import { calcWarmth } from '../src/lib/warmth.js'

globalThis.window = globalThis
const items = new Map()
Object.defineProperty(globalThis, 'localStorage', { value: {
  getItem: key => items.get(key) || null,
  setItem: (key, value) => items.set(key, value),
  removeItem: key => items.delete(key),
} })
// Emulate structured cloning and transaction completion with real Web Crypto.
const keys = new Map()
globalThis.indexedDB = {open(){
  const req = {result:{close(){},transaction(){
    const tx = {objectStore:()=>({
      get(uid){
        const read = {result:structuredClone(keys.get(uid))}
        queueMicrotask(()=>{read.onsuccess();tx.oncomplete()})
        return read
      },
      add(key,uid){keys.set(uid,structuredClone(key))},
      delete(uid){keys.delete(uid);queueMicrotask(()=>tx.oncomplete())}
    })}
    return tx
  }}}
  queueMicrotask(()=>req.onsuccess())
  return req
}}
const a = await generateIdentityKeys()
const b = await generateIdentityKeys()
const sender = await deriveRoomKeyFromJwks(a.privateKeyJwk, b.publicKeyJwk)
const receiver = await deriveRoomKeyFromJwks(b.privateKeyJwk, a.publicKeyJwk)

test('Messages and edits have only encrypted text. Missing keys block sending.', async () => {
  await assert.rejects(messageFields('Привет', null))
  for (const text of ['Привет', 'Мы дома ❤️']) {
    const row = await messageFields(text, sender)
    assert.equal(row.text, null)
    assert.equal(row.is_encrypted, true)
    assert.equal((await safeDecryptWithKeys(row.ciphertext, [receiver])).text, text)
  }
})

test('An attachment opens with the correct shared key only', async () => {
  const blob = new Uint8Array([0,2,4,8,255])
  const key = await generateFileKey()
  const envelope = await encryptFileKey(key, sender)
  const { encryptedBuffer, iv } = await encryptFile(blob, key)
  const unwrapped = await decryptFileKey(envelope, receiver)
  assert.deepEqual(new Uint8Array(await decryptFile(encryptedBuffer, unwrapped, iv)), blob)
  await assert.rejects(decryptFileKey(envelope, await generateFileKey()))
})

test('Password backup restores history on a new device, rejects wrong account and password', async () => {
  const old = await messageFields('Люблю тебя', sender)
  await saveIdentityKeys('alice', a)
  const password = 'example-long-passphrase'
  const backup = await exportBackup('alice','bob',a.publicKeyJwk,password)
  assert.ok(!backup.includes(a.privateKeyJwk.d))
  await forgetIdentity('alice')
  await assert.rejects(restoreBackup('bob', b.publicKeyJwk, password, backup))
  await assert.rejects(restoreBackup('alice', a.publicKeyJwk, 'incorrect', backup))
  assert.equal(await getIdentity('alice', a.publicKeyJwk), null)
  await restoreBackup('alice', a.publicKeyJwk, password, backup)
  const restored = await getIdentity('alice', a.publicKeyJwk)
  const key = await deriveRoomKeyFromJwks(restored.privateKeyJwk, b.publicKeyJwk)
  assert.equal((await safeDecryptWithKeys(old.ciphertext, [key])).text, 'Люблю тебя')
  assert.equal(await getIdentity('bob', b.publicKeyJwk), null)
})

test('Warmth ignores missing messages, counts Russian words and handles newest-first rows', async () => {
  const rows = ['Мы с тобой ❤️', 'Наши планы', 'Умылись', 'Мы?'].map((text, i) =>
    ({ text, created_at:new Date(i*60000).toISOString(), user_id: i%2 }))
  const decrypted = await Promise.all(rows.map(async m => {
    const row = await messageFields(m.text, sender)
    return { ...m, text: (await safeDecryptWithKeys(row.ciphertext, [receiver])).text }
  }))
  const result = calcWarmth([{ text: null }, ...decrypted.reverse()])
  assert.deepEqual(result, calcWarmth(rows))
  assert.equal(result.details.weRatio, .75)
  assert.equal(result.details.avgRT, 60)
  assert.equal(calcWarmth([{text:null},{text:null},{text:null}]), null)
})

test('Legacy keys migrate only after verified encrypted storage and remain account-bound',async()=>{
  items.set('love.identity.v2.legacy',JSON.stringify(a))
  const db = globalThis.indexedDB
  try {
    globalThis.indexedDB = undefined
    assert.deepEqual(await getIdentity('legacy',a.publicKeyJwk),a)
    assert.ok(items.has('love.identity.v2.legacy'))
    await assert.rejects(saveIdentityKeys('unavailable',b))
    assert.ok(!items.has('love.identity.v2.unavailable'))
  } finally { globalThis.indexedDB = db }
  assert.deepEqual(await getIdentity('legacy',a.publicKeyJwk),a)
  assert.ok(!items.has('love.identity.v2.legacy'))
  const sealed = items.get('love.identity.v3.legacy')
  assert.ok(!sealed.includes(a.privateKeyJwk.d))
  await assert.rejects(crypto.subtle.exportKey('raw',keys.get('legacy')))
  assert.deepEqual(await getIdentity('legacy',a.publicKeyJwk),a)
  await saveIdentityKeys('second',b)
  items.set('love.identity.v3.second',sealed)
  await assert.rejects(getIdentity('second',b.publicKeyJwk))
  await forgetIdentity('legacy')
  assert.ok(!keys.has('legacy'))
})
