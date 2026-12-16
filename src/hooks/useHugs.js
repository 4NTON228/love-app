import { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { sendPushNotification } from '../lib/push'

// Keep the existing pair channel alive across tab changes. A broadcast reaching
// the server doesn't mean anyone saw it, so wait for the other client to reply.
export function useHugs(uid, pid, name) {
  const channel = useRef(null)
  const pending = useRef(null)
  const [status, setStatus] = useState('')
  const [incoming, setIncoming] = useState(null)

  useEffect(() => {
    if (!pid || pid === uid) return
    const ch = supabase.channel('think-' + [uid, pid].sort().join('-'))
    channel.current = ch
    ch.on('broadcast', { event: 'heart' }, ({ payload }) => {
      if (payload?.from !== pid || payload.kind !== 'hug' || document.hidden) return
      setIncoming({ id: payload.id })
      if (payload.id) ch.send({
        type: 'broadcast', event: 'hug-received', payload: { from: uid, id: payload.id },
      }).catch(() => {})
    }).on('broadcast', { event: 'hug-received' }, ({ payload }) => {
      const current = pending.current
      if (current && payload?.from === pid && payload.id === current.id) current.ack()
    }).subscribe()
    return () => {
      pending.current?.cancel()
      pending.current = null
      channel.current = null
      supabase.removeChannel(ch)
    }
  }, [pid, uid])

  useEffect(() => {
    if (!incoming) return
    const timeout = setTimeout(() => setIncoming(null), 9000)
    return () => clearTimeout(timeout)
  }, [incoming])

  useEffect(() => {
    if (!status || status === 'sending') return
    const timeout = setTimeout(() => setStatus(''), 3500)
    return () => clearTimeout(timeout)
  }, [status])

  async function send() {
    const ch = channel.current
    if (!ch || pending.current || (status === 'sent' && !incoming)) return
    if (!navigator.onLine) { setStatus('error'); return }
    setStatus('sending')
    setIncoming(null)
    const id = crypto.randomUUID()
    const received = new Promise(resolve => {
      const timeout = setTimeout(() => resolve(false), 1600)
      pending.current = {
        id,
        ack() { clearTimeout(timeout); resolve(true) },
        cancel() { clearTimeout(timeout); resolve(false) },
      }
    })
    ch.send({type:'broadcast', event:'heart', payload:{ from:uid, kind:'hug', id }})
      .catch(() => pending.current?.id === id && pending.current.cancel())
    let delivered = await received
    if (pending.current?.id !== id) return
    if (!delivered) {
      delivered = await sendPushNotification(name || 'Партнёр', 'Крепко обнимает тебя 🫂', pid)
    }
    if (pending.current?.id !== id) return
    pending.current = null
    setStatus(delivered ? 'sent' : 'error')
  }

  return { send, status, incoming, dismiss: () => setIncoming(null) }
}
