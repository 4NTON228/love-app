// Both the query and the UI use (created_at, id), including ties within one millisecond.
export function compareMessages(a, b) {
  return a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)
}

export function upsertMessage(list, msg) {
  const idx = list.findIndex(item => item.id === msg.id)
  if (idx >= 0) return list.map((item, i) => i === idx ? msg : item)
  if (!list.length || compareMessages(list.at(-1), msg) < 0) return [...list, msg]
  return [...list, msg].sort(compareMessages)
}

// Pages are requested newest-first, with an extra row to detect the end.
// Stop only after crossing the previous oldest row so a long offline gap
// cannot silently disconnect the visible history from the newest messages.
export async function fetchHistory(query, through, before, pageSize = 50) {
  const rows = []
  let cursor = before
  for (;;) {
    const { data, error } = await query(cursor, pageSize + 1)
    if (error || !data) throw error || new Error('Empty response')
    rows.push(...data.slice(0, pageSize))
    const last = rows.at(-1)
    if (data.length <= pageSize || !through || compareMessages(last, through) <= 0) {
      return { rows: rows.reverse(), complete: data.length <= pageSize }
    }
    if (cursor && compareMessages(last, cursor) >= 0) throw new Error('History cursor stalled')
    cursor = last
  }
}
