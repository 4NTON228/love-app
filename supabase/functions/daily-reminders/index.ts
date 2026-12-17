// Scheduled POST only. Configure the dedicated Vault secret before deploying.
import { isReminderRequest, pushToUser } from '../_shared/push.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.95.3'

const supabase = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
)

function mmdd(d: Date) { return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
function ymd(d: Date) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
function md(dateStr: string) { const x = new Date(dateStr); return `${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}` }
function yearsWord(n: number) { const a = n % 10, b = n % 100; if (a === 1 && b !== 11) return 'год'; if (a >= 2 && a <= 4 && (b < 10 || b >= 20)) return 'года'; return 'лет' }

Deno.serve(async (req: Request) => {
  if (!await isReminderRequest(req, supabase)) return new Response('Unauthorized', { status: 401 })
  if (req.headers.get('x-love-check') === '1') return Response.json({ ready: true })
  const now = new Date()
  const tomorrow = new Date(now.getTime() + 86400000)
  const todayMD = mmdd(now), tomMD = mmdd(tomorrow)
  const todayYMD = ymd(now), tomYMD = ymd(tomorrow)
  let sent = 0

  try {
    const { data: profiles, error: profileError } = await supabase
      .from('profiles')
      .select('id,birthday,partner_id,couple_start_date')
    if (profileError) throw profileError
    const pmap = new Map<string, any>()
    ;(profiles || []).forEach(p => pmap.set(p.id, p))

    const mutual = (a: string, b: string) => Boolean(a && b && a !== b &&
      pmap.get(a)?.partner_id === b && pmap.get(b)?.partner_id === a)
    const when = (dStr: string) => md(dStr) === tomMD ? 'Завтра' : md(dStr) === todayMD ? 'Сегодня' : null

    // 1) Birthdays → notify the partner
    for (const p of profiles || []) {
      if (!p.birthday || !mutual(p.id, p.partner_id)) continue
      const w = when(p.birthday)
      if (!w) continue
      sent += await pushToUser(supabase, p.partner_id, 'Love App', w + ' день рождения партнёра')
    }

    // 2) Anniversary → notify both (from couples table, fallback to profile)
    const { data: couples, error: coupleError } = await supabase
      .from('couples')
      .select('id,user_a,user_b,couple_start_date,status')
    if (coupleError) throw coupleError
    const active = new Map<string, Set<string>>()
    const annivSeen = new Set<string>()
    const handleAnniv = async (startStr: string, a: string, b: string) => {
      const w = when(startStr)
      if (!w) return
      const years = (w === 'Завтра' ? tomorrow : now).getFullYear() - new Date(startStr).getFullYear()
      const txt = years > 0 ? `${w}: ${years} ${yearsWord(years)} вместе 💕` : `${w} — ваша годовщина 💕`
      for (const r of [a, b]) sent += await pushToUser(supabase, r, '💍 Годовщина', txt)
    }
    for (const c of couples || []) {
      if (c.status !== 'active' || !mutual(c.user_a, c.user_b)) continue
      active.set(c.id, new Set([c.user_a, c.user_b]))
      const start = c.couple_start_date || pmap.get(c.user_a)?.couple_start_date || pmap.get(c.user_b)?.couple_start_date
      if (!start) continue
      const key = `${c.user_a}-${c.user_b}`
      if (annivSeen.has(key)) continue
      annivSeen.add(key)
      await handleAnniv(start, c.user_a, c.user_b)
    }

    // 3) Calendar events for today/tomorrow → notify the couple
    const { data: events, error: eventError } = await supabase
      .from('calendar_events')
      .select('user_id,couple_id,event_date')
      .in('event_date', [todayYMD, tomYMD])
    if (eventError) throw eventError
    for (const ev of events || []) {
      const w = ev.event_date === tomYMD ? 'Завтра' : 'Сегодня'
      const recipients = new Set<string>([ev.user_id])
      const partner = pmap.get(ev.user_id)?.partner_id
      // Without a stored couple, never infer access for a different future partner.
      if (active.get(ev.couple_id)?.has(ev.user_id) && mutual(ev.user_id, partner)) recipients.add(partner)
      for (const r of recipients) sent += await pushToUser(supabase, r, 'Love App', w + ' событие в календаре')
    }

    return new Response(JSON.stringify({ ok: true, sent }), { headers: { 'Content-Type': 'application/json' } })
  } catch {
    return Response.json({ error: 'Reminder processing failed' }, { status: 500 })
  }
})
