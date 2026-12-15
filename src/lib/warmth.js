const EMOJI_RE = /\p{Extended_Pictographic}/u
const WE_RE = /(?:^|[^\p{L}\p{N}_])(мы|нас|нам|наш|наша|наше|наши|нашу|нашего|нашей|нашим|нашими|нами|нашем|наших)(?![\p{L}\p{N}_])/iu

export function calcWarmth(rows) {
  const messages = rows.filter(m => m.text?.trim()).sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
  if (messages.length < 3 || new Set(messages.map(m => m.user_id)).size < 2) return null
  const texts = messages.map(m => m.text ?? '')
  const avgLength = texts.reduce((s, t) => s + t.length, 0) / texts.length
  const withEmoji = texts.filter(t => EMOJI_RE.test(t)).length
  const emojiDens = withEmoji / texts.length
  const withWe    = texts.filter(t => WE_RE.test(t)).length
  const weRatio   = withWe / texts.length
  // Messages must be sorted ascending by created_at for correct RT calculation
  let totalRT = 0, rtSamples = 0
  for (let i = 1; i < messages.length; i++) {
    if (messages[i].user_id !== messages[i - 1].user_id) {
      // diff: time between consecutive messages from different users
      const diff = (new Date(messages[i].created_at) - new Date(messages[i - 1].created_at)) / 1000
      if (diff > 0 && diff < 86400) { totalRT += diff; rtSamples++ }
    }
  }
  const avgRT = rtSamples > 0 ? Math.round(totalRT / rtSamples) : 0
  const index = +Math.min(1, Math.max(0,
    Math.min(avgLength / 80, 1) * 0.25 +
    Math.min(emojiDens, 1) * 0.30 +
    Math.min(weRatio * 4, 1) * 0.25 +
    (avgRT > 0 ? Math.max(0, 1 - avgRT / 1800) * 0.20 : 0.10)
  )).toFixed(3)
  return { index, count: messages.length, details: { avgLength: Math.round(avgLength), emojiDens, weRatio, avgRT } }
}
