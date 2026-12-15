// ══════════════════════════════════════════════════════════════
// relationship-keeper — Edge Function для ИИ-советчика
//
// Режимы работы:
//   1. Cron (раз в 6 часов): тело { type: 'cron' }
//      — генерирует вопрос дня Зеркала в 20:00
//      — проверяет триггеры капсул времени
//      — находит незавершённые диалоги
//   2. AI-прокси: тело { messages: [{role, content}], model?, ... }
//      — использует xAI /v1/responses (модель: grok-4.20-reasoning)
//      — принимает OpenAI-формат, возвращает OpenAI-формат
//      — секрет AI_API_KEY задаётся в Supabase Dashboard → Secrets
// ══════════════════════════════════════════════════════════════

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { pushToUser, isScheduledRequest } from '../_shared/push.ts'

// ── Заголовки CORS ────────────────────────────────────────────
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Content-Type': 'application/json',
}

// ── Банк вопросов для Зеркала (30 вопросов) ──────────────────
const MIRROR_QUESTIONS: string[] = [
  'Что в нашем партнёре вдохновляет тебя больше всего прямо сейчас?',
  'Каким был наш лучший совместный день за последние месяцы?',
  'Какую мечту ты хочешь осуществить вместе с партнёром?',
  'Что ты больше всего ценишь в наших отношениях?',
  'Какой момент вместе ты будешь помнить всегда?',
  'Что партнёр делает, что неизменно поднимает тебе настроение?',
  'Какое приключение ты хочешь пережить с партнёром?',
  'Что тебя удивило в партнёре за последнее время?',
  'Какая наша традиция нравится тебе больше всего?',
  'Что бы ты хотел сказать партнёру, но ещё не сказал?',
  'Какое место в мире ты хочешь посетить вместе?',
  'Чем ты гордишься в нашей паре?',
  'Что делает тебя счастливым в тихие моменты вместе?',
  'Какое качество партнёра ты хочешь перенять?',
  'Как ты представляешь себе нашу жизнь через 5 лет?',
  'Что для тебя значит «дом»?',
  'Какую песню ты ассоциируешь с нашими отношениями?',
  'Что ты хочешь, чтобы партнёр знал о тебе лучше?',
  'Какой наш общий страх и как мы его преодолеваем?',
  'Что заставляет тебя чувствовать себя любимым?',
  'Какое наше первое совместное воспоминание самое дорогое?',
  'Что бы ты изменил в нашем распорядке дня?',
  'Какой подарок (не вещь) ты хотел бы получить от партнёра?',
  'Что делает конфликт в наших отношениях конструктивным?',
  'Какое маленькое действие партнёра значит для тебя больше всего?',
  'Что нас объединяет сильнее всего?',
  'Какую привычку ты хочешь развить вместе?',
  'Что ты чувствуешь, когда видишь партнёра после долгой разлуки?',
  'Какой разговор ты всё время откладываешь?',
  'Что ты хочешь, чтобы партнёр понял о твоих мечтах?',
]

// Главный обработчик
// ══════════════════════════════════════════════════════════════
Deno.serve(async (req: Request) => {
  // Preflight CORS
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: cors })
  }

  try {
    const body = await req.json().catch(() => ({}))

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    )
    if (Array.isArray(body.messages)) {
      const token = req.headers.get('Authorization')?.match(/^Bearer (.+)$/i)?.[1]
      if (!token || !(await supabase.auth.getUser(token)).data.user) {
        return new Response('Unauthorized', { status: 401, headers: cors })
      }
      if (!body.messages.length || body.messages.length > 40 || JSON.stringify(body.messages).length > 32000) {
        return new Response('Invalid message length', { status: 400, headers: cors })
      }
      return await handleAIProxy(body)
    }
    if (!isScheduledRequest(req)) return new Response('Unauthorized', { status: 401, headers: cors })
    const taskType = body.type ?? 'cron'
    const results: Record<string, unknown> = {}

    if (taskType === 'cron' || taskType === 'mirror') {
      results.mirror = await generateDailyMirrorQuestions(supabase)
    }
    if (taskType === 'cron' || taskType === 'metrics') {
      results.metrics = { computed: 'on-device' }
    }
    if (taskType === 'cron' || taskType === 'capsules') {
      results.capsules = await checkTimeCapsules(supabase)
    }
    if (taskType === 'cron' || taskType === 'dialogs') {
      results.dialogs = await findUnfinishedDialogs(supabase)
    }

    return new Response(JSON.stringify({ ok: true, ...results }), { headers: cors })
  } catch (err) {
    console.error('[relationship-keeper] error:', err)
    return new Response(
      JSON.stringify({ error: String(err) }),
      { status: 500, headers: cors },
    )
  }
})

// ══════════════════════════════════════════════════════════════
// 1. Генерация вопроса дня для игры Зеркало
//    Запускается в 20:00 по UTC (настраивается в cron Supabase).
//    Для каждой пары создаётся одна запись на сегодня.
// ══════════════════════════════════════════════════════════════
async function generateDailyMirrorQuestions(supabase: ReturnType<typeof createClient>) {
  const today = new Date().toISOString().slice(0, 10) // YYYY-MM-DD

  // Выбираем вопрос дня детерминированно по номеру дня года
  const dayOfYear = Math.floor(
    (Date.now() - new Date(new Date().getFullYear(), 0, 0).getTime()) / 86400000,
  )
  const question = MIRROR_QUESTIONS[dayOfYear % MIRROR_QUESTIONS.length]

  // Загружаем все профили, у которых есть partner_id
  const { data: profiles, error } = await supabase
    .from('profiles')
    .select('id, partner_id')
    .not('partner_id', 'is', null)

  if (error) throw error

  let created = 0

  // Создаём записи для каждой уникальной пары (по одной на пару)
  const seenPairs = new Set<string>()
  for (const p of profiles ?? []) {
    const pairKey = [p.id, p.partner_id].sort().join(':')
    if (seenPairs.has(pairKey)) continue
    seenPairs.add(pairKey)

    // Проверяем, существует ли уже вопрос на сегодня
    const { data: existing } = await supabase
      .from('sync_mirror')
      .select('id')
      .eq('user_id', p.id)
      .eq('partner_id', p.partner_id)
      .gte('created_at', `${today}T00:00:00Z`)
      .lt('created_at', `${today}T23:59:59Z`)
      .maybeSingle()

    if (existing) continue

    const { error: insertErr } = await supabase.from('sync_mirror').insert({
      user_id: p.id,
      partner_id: p.partner_id,
      question,
    })

    if (!insertErr) {
      created++
      // Уведомляем обоих участников пары
      await pushToUser(supabase, p.id,        'Зеркало', `Вопрос дня: ${question.slice(0, 60)}...`)
      await pushToUser(supabase, p.partner_id, 'Зеркало', `Вопрос дня: ${question.slice(0, 60)}...`)
    }
  }

  return { question, created, date: today }
}

// ══════════════════════════════════════════════════════════════
// 3. Проверка триггеров капсул времени
// ══════════════════════════════════════════════════════════════
async function checkTimeCapsules(supabase: ReturnType<typeof createClient>) {
  const now = new Date()
  let fired = 0

  // ── Тип 'date': наступила дата отправки ──────────────────
  const { data: dateCapsules } = await supabase
    .from('time_capsules')
    .select('*')
    .eq('is_sent', false)
    .eq('trigger_type', 'date')
    .lte('trigger_date', now.toISOString())

  for (const cap of dateCapsules ?? []) {
    if (await sendCapsule(supabase, cap)) fired++
  }

  // ── Тип 'days': прошло N дней с создания ─────────────────
  const { data: daysCapsules } = await supabase
    .from('time_capsules')
    .select('*')
    .eq('is_sent', false)
    .eq('trigger_type', 'days')

  for (const cap of daysCapsules ?? []) {
    if (!cap.trigger_days) continue
    const sendAt = new Date(cap.created_at)
    sendAt.setDate(sendAt.getDate() + cap.trigger_days)
    if (now >= sendAt) {
      if (await sendCapsule(supabase, cap)) fired++
    }
  }

  // ── Тип 'fight': нет сообщений 8+ часов (необычное молчание) ─
  const { data: fightCapsules } = await supabase
    .from('time_capsules')
    .select('*')
    .eq('is_sent', false)
    .eq('trigger_type', 'fight')

  for (const cap of fightCapsules ?? []) {
    // Проверяем последнее сообщение пары
    const { data: lastMsg } = await supabase
      .from('messages')
      .select('created_at')
      .or(`user_id.eq.${cap.user_id},user_id.eq.${cap.partner_id}`)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (!lastMsg) continue

    const silenceHours =
      (now.getTime() - new Date(lastMsg.created_at).getTime()) / 3600000

    // Обычная активность: считаем среднее за последние 7 дней
    const { data: recentMsgs } = await supabase
      .from('messages')
      .select('created_at')
      .or(`user_id.eq.${cap.user_id},user_id.eq.${cap.partner_id}`)
      .gte('created_at', new Date(now.getTime() - 7 * 86400000).toISOString())
      .order('created_at', { ascending: false })

    // Если за 7 дней было хотя бы 14 сообщений (~2/день) и молчание > 8ч
    if ((recentMsgs?.length ?? 0) >= 14 && silenceHours >= 8) {
      if (await sendCapsule(supabase, cap)) fired++
    }
  }

  return { fired }
}

// ── Отправить капсулу в чат + push-уведомление партнёру ──────
async function sendCapsule(
  supabase: ReturnType<typeof createClient>,
  cap: Record<string, unknown>,
) {
  const { data: sent, error } = await supabase.rpc('deliver_love_capsule', { p_id: cap.id })
  if (error) throw error
  if (!sent) return false

  // Уведомляем партнёра о прибытии капсулы
  await pushToUser(
    supabase,
    cap.partner_id as string,
    'Капсула времени',
    'Тебе пришло письмо из прошлого. Открой чат.',
  )
  return true
}

// ══════════════════════════════════════════════════════════════
// 4. Поиск незавершённых диалогов (вопрос без ответа > 12 часов)
// ══════════════════════════════════════════════════════════════
async function findUnfinishedDialogs(supabase: ReturnType<typeof createClient>) {
  const cutoff = new Date(Date.now() - 12 * 3600000).toISOString()
  const found: Array<{ userId: string; partnerId: string; topic: string; messageId: string }> = []

  // Ищем сообщения с вопросительным знаком, без ответа 12+ часов
  const { data: questions } = await supabase
    .from('messages')
    .select('id, user_id, text, created_at')
    .like('text', '%?%')
    .lte('created_at', cutoff)
    .order('created_at', { ascending: false })
    .limit(50)

  if (!questions) return { found: 0 }

  for (const q of questions) {
    // Получаем партнёра
    const { data: profile } = await supabase
      .from('profiles')
      .select('partner_id')
      .eq('id', q.user_id)
      .maybeSingle()

    if (!profile?.partner_id) continue

    // Проверяем: есть ли ответ партнёра после этого вопроса?
    const { data: reply } = await supabase
      .from('messages')
      .select('id')
      .eq('user_id', profile.partner_id)
      .gt('created_at', q.created_at)
      .limit(1)
      .maybeSingle()

    if (!reply) {
      // Укорачиваем тему до 60 символов
      const topic = (q.text ?? '').slice(0, 60).replace(/\n/g, ' ').trim()
      found.push({
        userId: profile.partner_id,   // уведомляем партнёра
        partnerId: q.user_id,
        topic,
        messageId: q.id,
      })

      // Тихий push-напоминалка партнёру о незавершённом диалоге
      await pushToUser(
        supabase,
        profile.partner_id,
        'Незавершённый разговор',
        `Тебя ждёт ответ: «${topic}»`,
      )

      // Сохраняем инсайт для InsightsWidget (через таблицу ai_advisor_insights)
      // На упрощённом уровне обновляем флаг в ai_advisor_settings
      await supabase.from('ai_advisor_settings').upsert(
        { user_id: profile.partner_id },
        { onConflict: 'user_id', ignoreDuplicates: true },
      )
    }
  }

  return { found: found.length, dialogs: found.slice(0, 5) }
}

// ══════════════════════════════════════════════════════════════
// 5. Прокси к xAI Grok через нативный эндпоинт /v1/responses
//
//    Формат запроса (от клиента — OpenAI-совместимый):
//      { messages: [{role, content}, ...], model?, ... }
//
//    Формат к xAI API:
//      POST https://api.x.ai/v1/responses
//      { model, input, system, ... }
//
//    Ответ возвращается в OpenAI-совместимом формате,
//    чтобы клиентский код не пришлось менять.
// ══════════════════════════════════════════════════════════════
async function handleAIProxy(body: Record<string, unknown>): Promise<Response> {
  // Ключ добавляется через:
  //   supabase secrets set AI_API_KEY=xai-...
  // или Dashboard → Edge Functions → Secrets → AI_API_KEY
  const aiKey = Deno.env.get('AI_API_KEY')
  if (!aiKey) {
    return new Response(
      JSON.stringify({ error: 'AI_API_KEY не настроен. Добавь ключ xAI в Supabase Dashboard → Settings → Edge Functions → Secrets' }),
      { status: 500, headers: cors },
    )
  }

  const messages = (body.messages ?? []) as Array<{ role: string; content: string }>
  const model = Deno.env.get('AI_MODEL') || 'grok-4.20-reasoning'

  // Системный промпт советчика по отношениям
  const systemPrompt =
    'Ты тактичный советчик по отношениям. ' +
    'Отвечай по-русски, кратко и тепло. ' +
    'Не навязывай советы — предлагай мягко. ' +
    'Избегай клише. Фокусируйся на конкретной ситуации пары.'

  // Если клиент прислал свой system-промпт — объединяем с нашим
  const clientSystem = messages.find(m => m.role === 'system')?.content ?? ''
  const fullSystem   = clientSystem ? `${systemPrompt}\n\n${clientSystem}` : systemPrompt

  // input для Responses API — массив user/assistant сообщений (без system)
  const inputMessages = messages
    .filter(m => m.role !== 'system')
    .map(m => ({ role: m.role, content: m.content }))

  // Вызов xAI /v1/responses (Responses API для reasoning-моделей)
  const upstream = await fetch('https://api.x.ai/v1/responses', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${aiKey}`,
    },
    body: JSON.stringify({
      model,
      input: inputMessages.length > 0 ? inputMessages : 'Привет',
      system: fullSystem,
    }),
  })

  const xaiData = await upstream.json()

  if (!upstream.ok) {
    console.error('[relationship-keeper] xAI error:', upstream.status)
    return new Response(JSON.stringify({ error: 'Ошибка ИИ' }), {
      status: upstream.status,
      headers: cors,
    })
  }

  // Извлекаем текст из ответа Responses API
  // Формат: { output: [{ type: "message", content: [{ type: "output_text", text: "..." }] }] }
  let assistantText = ''
  try {
    const outputItem = (xaiData.output ?? []).find(
      (o: Record<string, unknown>) => o.type === 'message',
    )
    const contentItem = ((outputItem as Record<string, unknown>)?.content as Array<Record<string, unknown>> ?? []).find(
      (c: Record<string, unknown>) => c.type === 'output_text',
    )
    assistantText = (contentItem?.text as string) ?? ''
  } catch (_) {
    assistantText = xaiData.text ?? xaiData.content ?? JSON.stringify(xaiData)
  }

  // Возвращаем в OpenAI Chat Completions формате
  return new Response(JSON.stringify({
    id:      xaiData.id ?? `chatcmpl-${Date.now()}`,
    object:  'chat.completion',
    model,
    choices: [{
      index:         0,
      message:       { role: 'assistant', content: assistantText },
      finish_reason: 'stop',
    }],
    usage: xaiData.usage ?? {},
  }), {
    status: 200,
    headers: cors,
  })
}
