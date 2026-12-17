// Scheduled POST only. Configure the dedicated Vault secret before deploying.
import { isReminderRequest, pushToUser } from '../_shared/push.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.95.3'

const supabase = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
)

Deno.serve(async (req: Request) => {
  if (!await isReminderRequest(req, supabase)) return new Response('Unauthorized', { status: 401 })
  if (req.headers.get('x-love-check') === '1') return Response.json({ ready: true })
  const now = new Date().toISOString()
  let processed = 0, sent = 0

  try {
    const { data: rows, error: rowsError } = await supabase
      .from('couple_settings')
      .select('id, user_id, couple_id, next_meeting, meeting_notified_at')
      .not('next_meeting', 'is', null)
      .lte('next_meeting', now)

    if (rowsError) throw rowsError
    for (const row of rows ?? []) {
      if (row.meeting_notified_at && new Date(row.meeting_notified_at) >= new Date(row.next_meeting)) {
        continue
      }

      if (!row.user_id) continue
      const recipients = new Set<string>([row.user_id])
      if (row.couple_id) {
        const { data: couple, error } = await supabase.from('couples')
          .select('user_a,user_b').eq('id', row.couple_id).eq('status', 'active').maybeSingle()
        if (error) throw error
        if (!couple || ![couple.user_a, couple.user_b].includes(row.user_id)) continue
        const { data: members, error: lookupError } = await supabase.from('profiles')
          .select('id,partner_id').in('id', [couple.user_a, couple.user_b])
        if (lookupError) throw lookupError
        if (!members?.some(p => p.id === couple.user_a && p.partner_id === couple.user_b) ||
            !members.some(p => p.id === couple.user_b && p.partner_id === couple.user_a)) continue
        recipients.add(couple.user_a)
        recipients.add(couple.user_b)
      }
      // Atomic claim — only proceed if still un-notified for this meeting
      const { data: claimed, error: claimError } = await supabase
        .from('couple_settings')
        .update({ meeting_notified_at: now })
        .eq('id', row.id)
        .eq('next_meeting', row.next_meeting).eq('user_id', row.user_id)
        .filter('couple_id', row.couple_id ? 'eq' : 'is', row.couple_id ?? 'null')
        .or(`meeting_notified_at.is.null,meeting_notified_at.lt.${row.next_meeting}`)
        .select('id')

      if (claimError) throw claimError
      if (!claimed || claimed.length === 0) continue

      for (const recipientId of recipients) {
        sent += await pushToUser(supabase, recipientId, 'Love App', 'Время встречи')
      }
      processed++
    }

    return new Response(JSON.stringify({ ok: true, processed, sent }), {
      headers: { 'Content-Type': 'application/json' },
    })
  } catch {
    return Response.json({ error: 'Reminder processing failed' }, { status: 500 })
  }
})
