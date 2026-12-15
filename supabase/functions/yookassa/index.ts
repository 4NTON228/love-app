/**
 * ЮKassa Edge Function
 *
 * POST /yookassa?action=create   — создать платёж
 * POST /yookassa?action=webhook  — вебхук от ЮKassa (настрой в ЛК ЮKassa)
 * GET  /yookassa?action=status   — получить статус подписки
 *
 * Секреты в Supabase Dashboard → Settings → Edge Functions:
 *   YK_SHOP_ID     — ID магазина из ЛК ЮKassa
 *   APP_URL        — HTTPS адрес приложения
 *   YK_SECRET_KEY  — Секретный ключ из ЛК ЮKassa
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Content-Type': 'application/json',
}

const YK_URL = 'https://api.yookassa.ru/v3'

function ykHeaders() {
  const shopId = Deno.env.get('YK_SHOP_ID')!
  const secretKey = Deno.env.get('YK_SECRET_KEY')!
  return {
    'Authorization': 'Basic ' + btoa(`${shopId}:${secretKey}`),
    'Content-Type': 'application/json',
    'Idempotence-Key': crypto.randomUUID(),
  }
}

function supabaseAdmin() {
  return createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  )
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })

  const url = new URL(req.url)
  const action = url.searchParams.get('action')

  try {
    // ── Создать платёж ──────────────────────────────────────────────────
    if (action === 'create' && req.method === 'POST') {
      // Авторизация пользователя
      const authHeader = req.headers.get('Authorization')
      if (!authHeader) return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401, headers: cors })

      const supabase = supabaseAdmin()
      const token = authHeader.replace('Bearer ', '')
      const { data: { user }, error: authErr } = await supabase.auth.getUser(token)
      if (authErr || !user) return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401, headers: cors })

      const body = await req.json()
      const plan = body.plan ?? 'premium'
      if (!['premium', 'premium_yearly'].includes(plan)) {
        return new Response(JSON.stringify({ error: 'Неизвестный тариф' }), { status: 400, headers: cors })
      }
      const amount = plan === 'premium_yearly' ? 2490 : 299  // руб.
      const description = plan === 'premium_yearly' ? 'Love App Premium — 1 год' : 'Love App Premium — 1 месяц'
      const returnUrl = new URL('/?tab=premium&payment=success', Deno.env.get('APP_URL'))
      if (returnUrl.protocol !== 'https:') throw new Error('APP_URL must be HTTPS')

      // Создаём платёж в ЮKassa
      const ykRes = await fetch(`${YK_URL}/payments`, {
        method: 'POST',
        headers: ykHeaders(),
        body: JSON.stringify({
          amount: { value: String(amount) + '.00', currency: 'RUB' },
          confirmation: {
            type: 'redirect',
            return_url: returnUrl.href,
          },
          capture: true,
          description,
          metadata: { user_id: user.id, plan },
        }),
      })

      const ykData = await ykRes.json()
      if (!ykRes.ok) {
        console.error('ЮKassa error:', ykRes.status)
        return new Response(JSON.stringify({ error: 'Ошибка создания платежа' }), { status: 500, headers: cors })
      }

      // Existing access remains untouched until a payment is confirmed.
      return new Response(JSON.stringify({
        payment_id: ykData.id,
        confirmation_url: ykData.confirmation.confirmation_url,
      }), { headers: cors })
    }

    // ── Получить статус подписки ─────────────────────────────────────────
    if (action === 'status' && req.method === 'GET') {
      const authHeader = req.headers.get('Authorization')
      if (!authHeader) return new Response(JSON.stringify({ active: false }), { headers: cors })

      const supabase = supabaseAdmin()
      const { data: { user } } = await supabase.auth.getUser(authHeader.replace('Bearer ', ''))
      if (!user) return new Response(JSON.stringify({ active: false }), { headers: cors })

      const { data: me, error: profileError } = await supabase.from('profiles')
        .select('partner_id').eq('id', user.id).single()
      if (profileError) throw profileError
      const users = [user.id]
      if (me?.partner_id) {
        const { data: partner, error } = await supabase.from('profiles').select('id')
          .eq('id', me.partner_id).eq('partner_id', user.id).maybeSingle()
        if (error) throw error
        if (partner) users.push(partner.id)
      }
      const { data: sub, error } = await supabase.from('subscriptions')
        .select('status, plan, expires_at, started_at').in('user_id', users)
        .in('status', ['active','cancelled']).gt('expires_at', new Date().toISOString())
        .order('expires_at', { ascending: false }).limit(1).maybeSingle()
      if (error) throw error
      return new Response(JSON.stringify({ active: !!sub, subscription: sub }), { headers: cors })
    }

    // ── Вебхук от ЮKassa ─────────────────────────────────────────────────
    if (action === 'webhook' && req.method === 'POST') {
      const event = await req.json()
      const id = event.object?.id
      if (!['payment.succeeded','payment.canceled'].includes(event.event)) return new Response('ok')
      if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(id)) return new Response('Invalid id', { status: 400 })

      // Fetch authoritative state using the shop's credentials, independent of the notification payload.
      const check = await fetch(YK_URL + '/payments/' + encodeURIComponent(id), {
        headers: { Authorization: ykHeaders().Authorization },
      })
      if (!check.ok) return new Response('Unable to verify payment', { status: 502 })
      const payment = await check.json()
      const plan = payment.metadata?.plan
      const amount = plan === 'premium_yearly' ? 2490 : plan === 'premium' ? 299 : 0
      if (payment.id !== id || 'payment.' + payment.status !== event.event ||
          (payment.status === 'succeeded' && payment.paid !== true) ||
          !payment.metadata?.user_id || !amount || payment.amount?.currency !== 'RUB' ||
          payment.amount?.value !== amount + '.00') {
        return new Response('Payment mismatch', { status: 400 })
      }
      const { error } = await supabaseAdmin().rpc('record_love_payment', {
        p_user: payment.metadata.user_id, p_payment: id, p_plan: plan,
        p_amount: amount, p_event: event.event,
      })
      if (error) throw error
      return new Response('ok')
    }

    // ── Отмена подписки ──────────────────────────────────────────────────
    if (action === 'cancel' && req.method === 'POST') {
      const authHeader = req.headers.get('Authorization')
      if (!authHeader) return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401, headers: cors })

      const supabase = supabaseAdmin()
      const { data: { user } } = await supabase.auth.getUser(authHeader.replace('Bearer ', ''))
      if (!user) return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401, headers: cors })

      // Помечаем как отменённую (продолжает работать до expires_at)
      const { error } = await supabase.from('subscriptions').update({
        cancelled_at: new Date().toISOString(),
        status: 'cancelled',
        updated_at: new Date().toISOString(),
      }).eq('user_id', user.id).eq('status', 'active').select('id').single()
      if (error) throw error

      return new Response(JSON.stringify({ ok: true, message: 'Подписка отменена. Доступ сохранится до конца периода.' }), { headers: cors })
    }

    return new Response(JSON.stringify({ error: 'Unknown action' }), { status: 400, headers: cors })

  } catch (e) {
    console.error('Payment processing error', e instanceof Error ? e.name : 'database')
    return new Response(JSON.stringify({ error: 'Не удалось обработать платёж' }), { status: 500, headers: cors })
  }
})
