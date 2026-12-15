/**
 * useSubscription — хук для проверки статуса подписки
 *
 * Использование:
 *   const { isPremium, loading, subscription } = useSubscription()
 *
 *   if (!isPremium) return <Paywall />
 */
import { useState, useEffect, useCallback } from 'react'
import { supabase } from '../lib/supabase'

export function useSubscription() {
  const [isPremium, setIsPremium] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  const [pending, setPending] = useState(() => new URLSearchParams(location.search).get('payment') === 'success')
  const [loading, setLoading] = useState(true)
  const [subscription, setSubscription] = useState(null)

  const check = useCallback(async () => {
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) { setIsPremium(false); setLoading(false); return }

      const res = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/yookassa?action=status`,
        { headers: { 'Authorization': `Bearer ${session.access_token}` } }
      )
      if (!res.ok) throw new Error('status')
      const data = await res.json()
      const active = !!data.active
      setUnavailable(false)
      if (active) setPending(false)
      setIsPremium(active)
      setSubscription(data.subscription)

    } catch (_e) {
      setUnavailable(true)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    check()
    if (new URLSearchParams(location.search).get('payment') !== 'success') return
    const url = new URL(location.href)
    url.searchParams.delete('payment')
    const timers = [2000, 6000, 15000].map(delay => setTimeout(check, delay))
    timers.push(setTimeout(() => {
      history.replaceState(history.state, '', url.href)
      setPending(false)
    }, 30000))
    return () => timers.forEach(clearTimeout)
  }, [check])

  return { isPremium, loading, subscription, unavailable, pending, refresh: check }
}
