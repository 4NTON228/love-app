import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.95.3'
import webpush from 'https://esm.sh/web-push@3.6.7'

export function isScheduledRequest(req: Request) {
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const cron = Deno.env.get('CRON_SECRET')
  const header = req.headers.get('Authorization')
  return Boolean((service && header === 'Bearer ' + service) ||
    (cron && req.headers.get('x-cron-secret') === cron))
}

// The reminder scheduler uses its own secret, never a user's token or a project admin key.
export async function isReminderRequest(req: Request, client: SupabaseClient) {
  if (req.method !== 'POST') return false
  const token = req.headers.get('x-cron-secret')
  if (!token || !/^[a-zA-Z0-9_-]{32,128}$/.test(token)) return false
  const secret = Deno.env.get('REMINDER_CRON_SECRET')
  if (secret) return secret === token
  // The client never sends the digest. Read only the server's verifier.
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  const hex = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,'0')).join('')
  const { data, error } = await client.from('love_job_auth')
    .select('fingerprint').eq('job', 'reminders').maybeSingle()
  return !error && data?.fingerprint === hex
}

type CallNotice = { kind: 'call', id: string, video: boolean, expires: number }

export async function pushToUser(client: SupabaseClient, userId: string, title: string, body: string | CallNotice) {
  const publicKey = Deno.env.get('VAPID_PUBLIC_KEY') || Deno.env.get('VITE_VAPID_PUBLIC_KEY')
  const privateKey = Deno.env.get('VAPID_PRIVATE_KEY')
  const subject = Deno.env.get('VAPID_SUBJECT') || 'https://love-app-omega.vercel.app/'
  if (!publicKey || !privateKey || !subject) {
    console.warn('Push configuration missing')
    return 0
  }
  webpush.setVapidDetails(subject, publicKey, privateKey)
  const { data, error } = await client.from('push_subscriptions').select('subscription').eq('user_id', userId)
  if (error) throw new Error('Subscription lookup failed')
  if (!data?.length) return 0
  const payload = JSON.stringify({ title, body })
  const results = await Promise.allSettled(data.map(async row => {
    const endpoint = new URL(row.subscription.endpoint)
    // Only send to browser push services. Support Apple, Firefox and Chromium.
    if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.port ||
        !/^(?:fcm\.googleapis\.com|(?:[a-z0-9-]+\.)*push\.apple\.com|(?:[a-z0-9-]+\.)*push\.services\.mozilla\.com|(?:[a-z0-9-]+\.)*notify\.windows\.com)$/.test(endpoint.hostname)) {
      throw new Error('Unsupported push provider')
    }
    const TTL = typeof body === 'string' ? 3600 : Math.max(0, Math.min(60, Math.ceil((body.expires - Date.now()) / 1000)))
    return webpush.sendNotification(row.subscription, payload, { TTL, timeout: 5000 })
  }))
  for (const [i, result] of results.entries()) {
    if (result.status === 'rejected' && [404, 410].includes(result.reason?.statusCode)) {
      await client.from('push_subscriptions').delete().eq('user_id', userId)
        .eq('subscription->>endpoint', data[i].subscription.endpoint)
    }
  }
  return results.filter(r => r.status === 'fulfilled').length
}
