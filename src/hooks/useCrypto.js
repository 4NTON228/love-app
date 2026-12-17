/**
 * useCrypto — React hook for E2EE key lifecycle management.
 *
 * Responsibilities:
 *   1. Generate + persist identity key pair on first use
 *   2. Upload own public key to profiles.public_key
 *   3. Derive room key(s) from the partner's public key(s)
 *   4. Expose { roomKey, roomKeys, isReady, error } to consumers
 *
 * Key rotation resilience:
 *   Either partner may regenerate their identity keys (cleared storage,
 *   reinstall, new device). When that happens the shared room key changes
 *   and messages encrypted with the previous key would otherwise become
 *   undecryptable. To survive this we:
 *     - keep a HISTORY of every partner public key we've ever seen
 *       (persisted in localStorage),
 *     - derive a room key from each one,
 *     - try all of them when decrypting (newest first),
 *     - always ENCRYPT with the newest key,
 *     - re-derive live via a realtime subscription when the partner
 *       publishes a new public key.
 *
 * roomKey / roomKeys are non-extractable CryptoKeys — they never leave the heap.
 */

import { useState, useEffect, useCallback, useRef } from 'react'
import { supabase } from '../lib/supabase'
import {
  generateIdentityKeys, saveIdentityKeys, getIdentity, fingerprint, historyId, deriveRoomKeyFromJwks,
} from '../lib/crypto'

async function readKey(uid) {
  const { data, error } = await supabase.from('profiles').select('public_key').eq('id', uid).single()
  if (error) throw error
  return data.public_key ? JSON.parse(data.public_key) : null
}

function previousKeys(uid, pid) {
  try {
    const saved = localStorage.getItem(historyId(uid, pid)) || localStorage.getItem('e2ee_partner_pubs_' + pid)
    const entries = JSON.parse(saved || '[]')
    return entries.filter(item => fingerprint(item?.jwk))
  } catch { return [] }
}

/**
 * @param {object} session  — Supabase session
 * @param {object} profile  — current user profile (needs partner_id)
 * @returns {{ roomKey, roomKeys, isReady, cryptoError, refreshKeys }}
 */
export function useCrypto(session, profile) {
  const [roomKey,     setRoomKey]     = useState(null)   // newest key — used to ENCRYPT
  const [roomKeys,    setRoomKeys]    = useState([])     // all candidate keys — used to DECRYPT
  const [isReady,     setIsReady]     = useState(false)
  const [waitingForPartner, setWaitingForPartner] = useState(false)
  const [cryptoError, setCryptoError] = useState(null)

  const run = useRef(0)
  const knownPartnerKey = useRef(null)
  const uid = session?.user?.id
  const pid = profile?.partner_id
  const initKeys = useCallback(async () => {
    const id = ++run.current
    if (!uid) return
    setWaitingForPartner(false)
    setCryptoError(null)
    setIsReady(false)
    setRoomKey(null)
    try {
      const registered = await readKey(uid)
      if (run.current !== id) return
      let pair = await getIdentity(uid, registered)
      if (run.current !== id) return
      if (!registered) {
        if (!pair) {
          pair = await generateIdentityKeys()
          if (run.current !== id) return
          await saveIdentityKeys(uid, pair)
          if (run.current !== id) return
        }
        // First device wins. Never rotate another device's key silently.
        const { error } = await supabase.from('profiles')
          .update({ public_key: JSON.stringify(pair.publicKeyJwk) })
          .eq('id', uid).is('public_key', null).select('id').single()
        if (error) throw error
      } else if (!pair || fingerprint(pair.publicKeyJwk) !== fingerprint(registered)) {
        setRoomKeys([])
        setCryptoError('Восстановите ключ чата в настройках с помощью копии с прежнего устройства.')
        return
      }
      if (!pid) return
      const current = await readKey(pid)
      if (run.current !== id) return
      knownPartnerKey.current = current ? JSON.stringify(current) : null
      const history = previousKeys(uid, pid)
      if (current && fingerprint(current)) {
        const fp = fingerprint(current)
        const old = history.filter(h => fingerprint(h.jwk) !== fp)
        history.splice(0, history.length, { jwk: current, fp }, ...old)
        localStorage.setItem(historyId(uid, pid), JSON.stringify(history))
      }
      const keys = await Promise.all(history.map(h => deriveRoomKeyFromJwks(pair.privateKeyJwk, h.jwk)))
      if (run.current !== id) return
      setRoomKeys(keys.filter(Boolean))
      if (fingerprint(current) && keys[0]) setRoomKey(keys[0])
      else {
        setWaitingForPartner(!current)
        setCryptoError('Попросите партнёра открыть чат, чтобы обменяться ключами.')
      }
    } catch {
      if (run.current === id) setCryptoError('Не удалось подготовить шифрование. Проверьте соединение.')
    } finally {
      if (run.current === id) setIsReady(true)
    }
  }, [uid, pid])

  useEffect(() => {
    initKeys()
    const retry = () => initKeys()
    const cancel = () => { run.current += 1 }
    window.addEventListener('online', retry)
    window.addEventListener('love:keys',retry)
    return () => { cancel(); window.removeEventListener('online', retry); window.removeEventListener('love:keys',retry) }
  }, [initKeys])

  // Profile updates are not always in the Realtime publication.
  useEffect(() => {
    if (!isReady || !waitingForPartner) return
    const retry = () => { if (!document.hidden && navigator.onLine) initKeys() }
    const timer = setInterval(retry, 6000)
    document.addEventListener('visibilitychange', retry)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', retry)
    }
  }, [isReady, waitingForPartner, initKeys])

  // Re-derive live when the partner publishes a new public key (key rotation)
  useEffect(() => {
    const partnerId = profile?.partner_id
    if (!partnerId) return
    const ch = supabase
      .channel(`crypto-partner-${partnerId}`)
      .on('postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'profiles', filter: `id=eq.${partnerId}` },
        payload => { if (payload.new?.public_key !== knownPartnerKey.current) initKeys() })
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [profile?.partner_id, initKeys])

  return { roomKey, roomKeys, isReady, cryptoError, refreshKeys: initKeys }
}
