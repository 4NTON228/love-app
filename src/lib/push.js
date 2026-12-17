import { supabase } from './supabase'

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const rawData = window.atob(base64)
  const outputArray = new Uint8Array(rawData.length)
  for (let i = 0; i < rawData.length; ++i) outputArray[i] = rawData.charCodeAt(i)
  return outputArray
}

const isPushSupported =
  typeof window !== 'undefined' &&
  'Notification' in window &&
  'serviceWorker' in navigator &&
  'PushManager' in window

// A PushSubscription belongs to the browser, not a particular account.
// Serialize local subscribe/unsubscribe so a pending upsert cannot outlive logout.
let pending=Promise.resolve()
function sequential(task) {
  pending=pending.then(task,task)
  return pending
}

export function disconnectPush(userId) {
  return sequential(async()=>{
    if (!isPushSupported) return true
    try {
      const reg=await navigator.serviceWorker.getRegistration()
      const sub=await reg?.pushManager?.getSubscription()
      const alerts=await reg?.getNotifications?.().catch(()=>[])
      alerts?.forEach(n=>n.close())
      if (!sub) return true
      const endpoint=sub.endpoint
      if (!await sub.unsubscribe()) return false
      // Preserve any newer subscription saved from another device.
      if (userId) await supabase.from('push_subscriptions').delete()
        .eq('user_id',userId).eq('subscription->>endpoint',endpoint)
      return true
    } catch { return false }
  })
}

export function subscribeToPush(userId) {
  // Keep the permission request inside the click gesture on mobile.
  if (!isPushSupported) return Promise.resolve(false)
  const permission=Notification.permission==='granted' ? Promise.resolve('granted') :
    Notification.requestPermission().catch(()=> 'denied')
  return sequential(async()=>await permission==='granted' && subscribe(userId))
}
// On upgrade, adopt an existing browser subscription only if it belongs to
// this account. Never opt a new account into notifications just on permission.
export function restorePush(userId) {
  if (!isPushSupported || Notification.permission !== 'granted') return Promise.resolve(false)
  return sequential(async () => {
    const key = 'love.push.' + userId
    const pref = localStorage.getItem(key)
    if (pref === 'off') return false
    const ok = await subscribe(userId, pref !== 'on')
    if (ok && pref === null) localStorage.setItem(key, 'on')
    return ok
  })
}

async function subscribe(userId, existingOnly = false) {
  if (!isPushSupported) return false

  try {
    const { data } = await supabase.auth.getSession()
    if (data?.session?.user?.id !== userId) return false

    const reg = await navigator.serviceWorker.getRegistration()
    if (!reg?.pushManager) return false

    const vapidKey = import.meta.env.VITE_VAPID_PUBLIC_KEY
    if (!vapidKey) {
      console.warn('VAPID key missing — set VITE_VAPID_PUBLIC_KEY in .env')
      return false
    }

    let sub = await reg.pushManager.getSubscription()
    if (sub) {
      const {data: row, error} = await supabase.from('push_subscriptions')
        .select('subscription').eq('user_id', userId).maybeSingle()
      if (error) return false
      if (row?.subscription?.endpoint !== sub.endpoint) {
        if (!await sub.unsubscribe()) return false
        sub = null
      }
    }
    if (!sub && existingOnly) return false
    const requested = urlBase64ToUint8Array(vapidKey)
    const previous = sub?.options?.applicationServerKey
    if (previous && (previous.byteLength !== requested.length ||
      new Uint8Array(previous).some((value, i) => value !== requested[i]))) {
      if (!await sub.unsubscribe()) return false
      sub = null
    }
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: requested,
      })
    }

    const {data:latest}=await supabase.auth.getSession()
    if (latest?.session?.user?.id !== userId) {
      await sub.unsubscribe()
      return false
    }
    const { error } = await supabase
      .from('push_subscriptions')
      .upsert(
        { user_id: userId, subscription: sub.toJSON(), updated_at: new Date().toISOString() },
        { onConflict: 'user_id' }
      )

    if (error) {
      // Fallback for tables without updated_at column
      if (error.code === '42703') {
        const fallback = await supabase
          .from('push_subscriptions')
          .upsert({ user_id: userId, subscription: sub.toJSON() }, { onConflict: 'user_id' })
        return !fallback.error
      } else {
        console.warn('Push subscription save error:', error.code)
        return false
      }
    }

    return true
  } catch (err) {
    console.warn('Push subscription error:', err.message)
    return false
  }
}

/**
 * Send a push notification to the current user's partner.
 * recipientId MUST be profile.partner_id — caller is responsible for validation.
 */
export async function sendPushNotification(title, body, recipientId) {
  if (!recipientId) return

  try {
    const { data: { session } } = await supabase.auth.getSession()
    if (!session) return

    // Safety: never send to self
    if (recipientId === session.user.id) {
      console.warn('sendPushNotification: recipientId matches sender — skipped')
      return
    }

    const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
    const response = await fetch(`${supabaseUrl}/functions/v1/send-notification`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({ title, body, recipientId }),
    })

    if (!response.ok) {
      console.warn('Push notification error:', response.status)
      return false
    }
    return (await response.json()).sent > 0
  } catch (err) {
    console.warn('Push notification exception:', err.message)
  }
}
