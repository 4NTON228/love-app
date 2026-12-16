export const sections = {
  home: 'Главная', chat: 'Чат', moments: 'Фото',
  calendar: 'Календарь', plans: 'Планы', settings: 'Профиль',
}

export function sectionFor(value) {
  return Object.hasOwn(sections, value) ? value : 'home'
}

// A date column describes a calendar day. Only timestamps need timezone conversion.
export function localDay(value = new Date()) {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value
  const date = new Date(value)
  return [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')].join('-')
}

export function daysTogether(start, today = localDay()) {
  if (!start) return null
  const diff = (Date.parse(localDay(today)) - Date.parse(localDay(start))) / 86400000
  return Number.isFinite(diff) && diff >= 0 ? diff : null
}

export function dayLabel(n) {
  if (n % 100 >= 11 && n % 100 <= 14) return 'дней'
  if (n % 10 === 1) return 'день'
  return [2,3,4].includes(n % 10) ? 'дня' : 'дней'
}
