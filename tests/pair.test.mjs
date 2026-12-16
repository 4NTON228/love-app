import { test } from 'node:test'
import assert from 'node:assert/strict'
import { birthCountdown } from '../src/lib/sections.js'
import { dateIdeas, ideaDecks } from '../src/lib/dateIdeas.js'

test('Partner birthday uses local calendar dates across years, including leap day', () => {
  assert.deepEqual(birthCountdown('2000-01-01','2026-01-01'),{date:'1 января',label:'Сегодня'})
  assert.equal(birthCountdown('2000-01-01','2026-12-31').label,'Завтра')
  assert.equal(birthCountdown('2000-02-29','2028-02-27').label,'Через 2 дня')
  assert.equal(birthCountdown('2000-02-29','2027-02-28').label,'Через 366 дней')
  assert.equal(birthCountdown('2000-01-21','2026-12-31').label,'Через 21 день')
  assert.equal(birthCountdown('2000-02-30'),null)
  assert.equal(birthCountdown(null),null)
})

test('Each setting cycles through distinct ideas and skips pending dates only', () => {
  const decks = ideaDecks([])
  const titles = Object.values(decks).flat().map(idea => idea[2])
  assert.equal(new Set(titles).size, titles.length)
  for (const [setting, entries] of Object.entries(dateIdeas)) {
    assert.deepEqual(new Set(decks[setting]), new Set(entries))
    const plans = entries.map(([, , title]) => ({title, completed:false}))
    assert.deepEqual(ideaDecks(plans)[setting],[])
    plans[0].completed = true
    assert.deepEqual(ideaDecks(plans)[setting],[entries[0]])
  }
})
