import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import webpush from 'https://esm.sh/web-push@3.6.7'

export function isScheduledRequest(req: Request) {
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const cron = Deno.env.get('CRON_SECRET')
  const header = req.headers.get('Authorization')
  return Boolean((service && header === 'Bearer ' + service) ||
    (cron && req.headers.get('x-cron-secret') === cron))
}

export async function pushToUser(client: SupabaseClient, userId: string, title: string, body: string) {
  const publicKey = Deno.env.get('VAPID_PUBLIC_KEY')
  const privateKey = Deno.env.get('VAPID_PRIVATE_KEY')
  const subject = Deno.env.get('VAPID_SUBJECT')
  if (!publicKey || !privateKey || !subject) {
    console.warn('Push configuration missing')
    return 0
  }
  webpush.setVapidDetails(subject, publicKey, privateKey)
  const { data } = await client.from('push_subscriptions').select('subscription').eq('user_id', userId)
  if (!data?.length) return 0
  const payload = JSON.stringify({ title, body })
  const results = await Promise.allSettled(data.map(row => webpush.sendNotification(row.subscription, payload)))
  for (const [i, result] of results.entries()) {
    if (result.status === 'rejected' && [404, 410].includes(result.reason?.statusCode)) {
      await client.from('push_subscriptions').delete().eq('user_id', userId)
        .eq('subscription->>endpoint', data[i].subscription.endpoint)
    }
  }
  return results.filter(r => r.status === 'fulfilled').length
}
