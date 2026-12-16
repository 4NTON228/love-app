import { localDay } from './sections.js'

const date = new Intl.DateTimeFormat('ru', {day:'numeric', month:'long', year:'numeric'})
const short = new Intl.DateTimeFormat('ru', {day:'numeric', month:'short'})
const month = new Intl.DateTimeFormat('ru', {month:'long'})

export function storyDate(item) {
  return item.memory_date || localDay(item.created_at)
}

export function formatDate(day, compact = false) {
  const d = new Date(day + 'T12:00:00')
  return compact ? short.format(d).replace(/\.$/, '') : date.format(d)
}

// Keep the same order as the fullscreen viewer, including ties on a single day.
export function groupMonths(items) {
  const groups = []
  for (const item of items) {
    const day = storyDate(item)
    const key = day.slice(0,7)
    if (groups.at(-1)?.key !== key) {
      const label = month.format(new Date(day + 'T12:00:00')) + ' ' + day.slice(0,4)
      groups.push({key, label, items:[]})
    }
    groups.at(-1).items.push(item)
  }
  return groups
}

export function photoSource(item, errors, full = false) {
  const { thumb_url:thumb, photo_url:photo } = item
  return (full ? [photo,thumb] : [thumb,photo]).find(url => url && !errors[url])
}
