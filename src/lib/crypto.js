import { deviceKey } from './deviceKey.js'
/**
 * E2EE crypto module — uses only Web Crypto API (SubtleCrypto).
 * No custom primitives. No third-party libraries.
 *
 * Scheme:
 *   Identity:   ECDH P-256 key pair per user
 *   Room key:   ECDH(my_private, partner_public) → HKDF-SHA-256 → AES-GCM-256
 *   Message:    AES-GCM-256 with random 12-byte IV per message
 *   File:       random AES-GCM-256 key per file, file key wrapped with room key
 *
 * Private key storage:
 *   AES-GCM envelope with a non-exportable key in IndexedDB.
 *
 * Payload envelope (JSON, base64-encoded fields):
 *   { v: 1, alg: "AESGCM256", iv: "<b64>", ct: "<b64>" }
 *
 * Backward compatibility:
 *   Messages without is_encrypted=true are treated as legacy plaintext.
 *   Decryption failures surface a controlled error, never crash the UI.
 */

const ALGO_EC   = { name: 'ECDH', namedCurve: 'P-256' }
const ALGO_AES  = { name: 'AES-GCM', length: 256 }
const HKDF_INFO = new TextEncoder().encode('love-app-room-key-v1')
const PAYLOAD_V = 1
const PRIV_KEY_KEY  = 'e2ee_private_key_jwk'
const PUB_KEY_KEY   = 'e2ee_public_key_jwk'

// ── Utilities ────────────────────────────────────────────────────────────────

function b64encode(buf) {
  const bytes = new Uint8Array(buf)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(binary)
}

function b64decode(str) {
  const bin = atob(str)
  const arr = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i)
  return arr.buffer
}

function isAvailable() {
  return typeof window !== 'undefined' && !!window.crypto?.subtle
}

// ── Identity key management ──────────────────────────────────────────────────

/**
 * Generate a new ECDH P-256 identity key pair.
 * Returns { publicKeyJwk, privateKeyJwk } — raw JWK objects for storage.
 */
export async function generateIdentityKeys() {
  if (!isAvailable()) throw new Error('Web Crypto not available')
  const pair = await crypto.subtle.generateKey(ALGO_EC, true, ['deriveKey'])
  const publicKeyJwk  = await crypto.subtle.exportKey('jwk', pair.publicKey)
  const privateKeyJwk = await crypto.subtle.exportKey('jwk', pair.privateKey)
  return { publicKeyJwk, privateKeyJwk }
}

// Store the pair atomically. Never reuse another account's device identity.
const identityId = uid => 'love.identity.v2.' + uid
export const historyId = (uid, pid) => 'love.history.v2.' + uid + '.' + pid
export const fingerprint = jwk => jwk?.x && jwk?.y ? jwk.x + '.' + jwk.y : null

const sealedId = uid => 'love.identity.v3.' + uid

export async function saveIdentityKeys(uid, pair) {
  if (!uid || !pair.privateKeyJwk?.d || !fingerprint(pair.publicKeyJwk) ||
      fingerprint(pair.publicKeyJwk) !== fingerprint(pair.privateKeyJwk)) throw new Error('Invalid identity')
  await importPrivateKey(pair.privateKeyJwk)
  const key = await deviceKey(uid,'create')
  const payload = JSON.stringify({uid,pair})
  const sealed = await encryptMessage(payload,key)
  // Verify a fresh structured clone before retiring the legacy plaintext.
  if (await decryptMessage(sealed,await deviceKey(uid)) !== payload) throw new Error('Key storage failed')
  localStorage.setItem(sealedId(uid),sealed)
  localStorage.removeItem(identityId(uid))
  const old = localStorage.getItem(PUB_KEY_KEY)
  if (old) {
    try {
      if (fingerprint(JSON.parse(old)) === fingerprint(pair.publicKeyJwk)) {
        localStorage.removeItem(PRIV_KEY_KEY)
        localStorage.removeItem(PUB_KEY_KEY)
      }
    } catch { /* Leave an unrelated legacy account untouched. */ }
  }
}

export async function getIdentity(uid, registered) {
  const sealed = localStorage.getItem(sealedId(uid))
  if (sealed) {
    const key = await deviceKey(uid)
    if (!key) return null
    const saved = JSON.parse(await decryptMessage(sealed,key))
    if (saved.uid !== uid) throw new Error('Identity mismatch')
    return saved.pair
  }
  const saved = localStorage.getItem(identityId(uid))
  let pair
  if (saved) pair = JSON.parse(saved)
  else {
    if (!registered) return null
    const publicKeyJwk = JSON.parse(localStorage.getItem(PUB_KEY_KEY) || 'null')
    if (!publicKeyJwk || fingerprint(publicKeyJwk) !== fingerprint(registered)) return null
    pair = {publicKeyJwk,privateKeyJwk:JSON.parse(localStorage.getItem(PRIV_KEY_KEY) || 'null')}
  }
  try { await saveIdentityKeys(uid,pair) }
  catch {
    // Preserve access to an existing identity if the browser blocks IndexedDB.
    // Retry migration on the next launch. Never write a new plaintext identity.
    await importPrivateKey(pair.privateKeyJwk)
  }
  return pair
}

export async function forgetIdentity(uid) {
  localStorage.removeItem(sealedId(uid))
  localStorage.removeItem(identityId(uid))
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(historyId(uid, ''))) localStorage.removeItem(key)
  }
  await deviceKey(uid,'delete').catch(() => {})
}

async function backupKey(password, salt) {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' },
    material, ALGO_AES, false, ['encrypt', 'decrypt'])
}

export async function exportBackup(uid, pid, registered, password) {
  const pair = await getIdentity(uid, registered)
  if (!pair || !registered || fingerprint(pair.publicKeyJwk) !== fingerprint(registered)) throw new Error('missing')
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const history = pid ? localStorage.getItem(historyId(uid, pid)) : null
  const payload = JSON.stringify({ uid, pid, pair, history })
  const encrypted = await encryptMessage(payload, await backupKey(password, salt))
  return JSON.stringify({ version: 1, salt: b64encode(salt), encrypted })
}

export async function restoreBackup(uid, registered, password, file) {
  const { version, salt, encrypted } = JSON.parse(file)
  if (version !== 1 || !registered) throw new Error('invalid')
  const key = await backupKey(password, b64decode(salt))
  const backup = JSON.parse(await decryptMessage(encrypted, key))
  const { pair, history, pid } = backup
  if (backup.uid !== uid || fingerprint(pair.publicKeyJwk) !== fingerprint(registered)) throw new Error('mismatch')
  await importPrivateKey(pair.privateKeyJwk)
  await saveIdentityKeys(uid, pair)
  if (pid && history && !localStorage.getItem(historyId(uid, pid))) localStorage.setItem(historyId(uid, pid), history)
}

export async function messageFields(text, key) {
  if (!key || !text?.trim()) throw new Error('Encrypted text required')
  return { ciphertext: await encryptMessage(text.trim(), key), is_encrypted: true, text: null }
}

/**
 * Import a public key JWK (from partner's profile.public_key) into CryptoKey.
 * Use for ECDH derivation.
 */
export async function importPublicKey(jwk) {
  if (!isAvailable()) throw new Error('Web Crypto not available')
  return crypto.subtle.importKey('jwk', jwk, ALGO_EC, false, [])
}

/**
 * Import own private key JWK into CryptoKey.
 */
export async function importPrivateKey(jwk) {
  if (!isAvailable()) throw new Error('Web Crypto not available')
  return crypto.subtle.importKey('jwk', jwk, ALGO_EC, false, ['deriveKey'])
}

// ── Room key derivation ──────────────────────────────────────────────────────

/**
 * Derive a shared AES-GCM-256 room key from own private key + partner public key.
 * Uses ECDH → HKDF-SHA-256 → AES-GCM 256.
 * Both sides derive the SAME key deterministically.
 */
export async function deriveRoomKey(myPrivateKey, partnerPublicKey) {
  if (!isAvailable()) throw new Error('Web Crypto not available')

  const ecdhShared = await crypto.subtle.deriveKey(
    { name: 'ECDH', public: partnerPublicKey },
    myPrivateKey,
    { name: 'HKDF' },
    false,
    ['deriveKey'],
  )

  const roomKey = await crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(32), // zero salt — deterministic, both sides agree
      info: HKDF_INFO,
    },
    ecdhShared,
    ALGO_AES,
    false,
    ['encrypt', 'decrypt'],
  )

  return roomKey
}

/**
 * Convenience: derive room key from stored JWKs.
 * Returns null if keys missing or Web Crypto unavailable.
 */
export async function deriveRoomKeyFromJwks(myPrivateJwk, partnerPublicJwk) {
  try {
    const myPriv = await importPrivateKey(myPrivateJwk)
    const partPub = await importPublicKey(partnerPublicJwk)
    return await deriveRoomKey(myPriv, partPub)
  } catch (_e) {
    return null
  }
}

// ── Message encryption ───────────────────────────────────────────────────────

/**
 * Encrypt a plaintext string with the room key.
 * Returns a JSON-safe envelope string.
 *
 * Envelope: { v, alg, iv, ct }
 */
export async function encryptMessage(plaintext, roomKey) {
  if (!isAvailable()) throw new Error('Web Crypto not available')
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const encoded = new TextEncoder().encode(plaintext)
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, roomKey, encoded)
  return JSON.stringify({
    v: PAYLOAD_V,
    alg: 'AESGCM256',
    iv: b64encode(iv),
    ct: b64encode(ct),
  })
}

/**
 * Decrypt an envelope string with the room key.
 * Returns plaintext string, or throws on failure.
 */
export async function decryptMessage(envelope, roomKey) {
  if (!isAvailable()) throw new Error('Web Crypto not available')
  const { v, alg, iv, ct } = JSON.parse(envelope)
  if (v !== PAYLOAD_V || alg !== 'AESGCM256') throw new Error('Unknown envelope version')
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: b64decode(iv) },
    roomKey,
    b64decode(ct),
  )
  return new TextDecoder().decode(plain)
}

/**
 * Safe decrypt — returns { ok, text } instead of throwing.
 * UI should never crash on decryption failure.
 */
export async function safeDecryptMessage(envelope, roomKey) {
  try {
    const text = await decryptMessage(envelope, roomKey)
    return { ok: true, text }
  } catch (_e) {
    return { ok: false, text: null }
  }
}

/**
 * Try to decrypt an envelope against several candidate room keys
 * (handles key rotation: the message may have been encrypted with a
 * previously-derived key). Returns the first success.
 */
export async function safeDecryptWithKeys(envelope, roomKeys) {
  const keys = (Array.isArray(roomKeys) ? roomKeys : [roomKeys]).filter(Boolean)
  for (const key of keys) {
    const { ok, text } = await safeDecryptMessage(envelope, key)
    if (ok) return { ok: true, text }
  }
  return { ok: false, text: null }
}

// ── File / photo encryption ──────────────────────────────────────────────────

/**
 * Generate a random per-file AES-GCM-256 key.
 */
export async function generateFileKey() {
  if (!isAvailable()) throw new Error('Web Crypto not available')
  return crypto.subtle.generateKey(ALGO_AES, true, ['encrypt', 'decrypt'])
}

/**
 * Encrypt raw file bytes (ArrayBuffer) with a file key.
 * Returns { encryptedBuffer, iv } where iv is Uint8Array.
 */
export async function encryptFile(fileBuffer, fileKey) {
  if (!isAvailable()) throw new Error('Web Crypto not available')
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, fileKey, fileBuffer)
  return { encryptedBuffer: ct, iv }
}

/**
 * Decrypt raw encrypted bytes (ArrayBuffer) with a file key.
 */
export async function decryptFile(encryptedBuffer, fileKey, iv) {
  if (!isAvailable()) throw new Error('Web Crypto not available')
  const ivArr = iv instanceof Uint8Array ? iv : new Uint8Array(iv)
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv: ivArr }, fileKey, encryptedBuffer)
}

/**
 * Wrap a file key with the room key so it can be stored in message metadata.
 * Returns an envelope string (same format as message envelope).
 */
export async function encryptFileKey(fileKey, roomKey) {
  const exported = await crypto.subtle.exportKey('raw', fileKey)
  return encryptMessage(b64encode(exported), roomKey)
}

/**
 * Unwrap a file key envelope using the room key.
 * Returns a CryptoKey.
 */
export async function decryptFileKey(envelope, roomKey) {
  if (!isAvailable()) throw new Error('Web Crypto not available')
  const { ok, text } = await safeDecryptMessage(envelope, roomKey)
  if (!ok) throw new Error('Failed to decrypt file key')
  const raw = b64decode(text)
  return crypto.subtle.importKey('raw', raw, ALGO_AES, false, ['encrypt', 'decrypt'])
}

/**
 * Build encryption metadata object to store alongside an encrypted file.
 */
export function buildFileEncMeta({ iv, encryptedFileKeyEnvelope, mimeType, originalSize, algVersion = 1 }) {
  return {
    v: algVersion,
    alg: 'AESGCM256',
    iv: iv instanceof Uint8Array ? b64encode(iv) : iv,
    file_key_enc: encryptedFileKeyEnvelope,
    mime: mimeType,
    size: originalSize,
  }
}

// ── Versioned payload helpers ─────────────────────────────────────────────────

/**
 * Check if a string looks like an E2EE envelope (v1).
 * Used to distinguish legacy plaintext from encrypted ciphertext.
 */
export function isEncryptedEnvelope(str) {
  if (!str || typeof str !== 'string') return false
  try {
    const p = JSON.parse(str)
    return p.v === PAYLOAD_V && p.alg === 'AESGCM256' && !!p.iv && !!p.ct
  } catch { return false }
}

/**
 * Determine if a message record is E2EE encrypted.
 * Checks both the DB flag and payload shape (belt-and-suspenders).
 */
export function isMessageEncrypted(msg) {
  return !!msg.is_encrypted || isEncryptedEnvelope(msg.ciphertext)
}
