import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.95.3'
import { pushToUser } from '../_shared/push.ts'

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'private, no-store',
}

const reply = (status: number, data: object) => Response.json(data, { status, headers })
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers })
  if (req.method !== 'POST') return reply(405, { error: 'Method not allowed' })
  const jwt = /^Bearer (\S+)$/i.exec(req.headers.get('Authorization') || '')?.[1]
  if (!jwt) return reply(401, { error: 'Unauthorized' })
  try {
    const client = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const { data, error } = await client.auth.getUser(jwt)
    const caller = data?.user?.id
    if (error || !caller) return reply(401, { error: 'Unauthorized' })
    if (Number(req.headers.get('content-length')) > 8192) return reply(413, { error: 'Too large' })
    const { recipientId, title, body } = await req.json().catch(() => null) || {}
    const isCall = title === 'Love App · Звонок'
    const validBody = isCall ? body?.kind === 'call' && typeof body.id === 'string' &&
      uuid.test(body.id) && typeof body.video === 'boolean' && Number.isSafeInteger(body.expires) &&
      body.expires <= Date.now() + 120000 : typeof body === 'string' && body.length <= 512
    if (typeof recipientId !== 'string' || !uuid.test(recipientId) ||
        typeof title !== 'string' || !title.trim() || title.length > 128 || !validBody) {
      return reply(400, { error: 'Invalid notification' })
    }
    if (caller !== recipientId) {
      const { data: profiles, error: lookupError } = await client.from('profiles')
        .select('id,partner_id').in('id', [caller, recipientId])
      if (lookupError) throw lookupError
      if (!profiles?.some(p => p.id === caller && p.partner_id === recipientId) ||
          !profiles.some(p => p.id === recipientId && p.partner_id === caller)) {
        return reply(403, { error: 'Forbidden' })
      }
    }
    if (isCall && body.expires <= Date.now()) return reply(200, { sent: 0 })
    const message = isCall ? { kind: 'call', id: body.id, video: body.video, expires: body.expires } : body
    const sent = await pushToUser(client, recipientId, title, message)
    return reply(200, { sent })
  } catch {
    return reply(500, { error: 'Notification failed' })
  }
})
