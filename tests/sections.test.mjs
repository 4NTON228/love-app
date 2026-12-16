import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sections, sectionFor, localDay, daysTogether, dayLabel } from '../src/lib/sections.js'

test('Navigation exposes only the six requested sections and handles old deep links', () => {
  assert.deepEqual(Object.keys(sections), ['home','chat','moments','calendar','plans','settings'])
  for (const id of Object.keys(sections)) assert.equal(sectionFor(id),id)
  for (const id of ['advisor','mirror','premium','toString','',null]) assert.equal(sectionFor(id),'home')
})

test('Relationship days count calendar dates across leap days and DST', () => {
  assert.equal(daysTogether('2024-02-28','2024-03-01'),2)
  assert.equal(daysTogether('2026-03-07','2026-03-09'),2)
  assert.equal(daysTogether('2026-01-01','2026-01-01'),0)
  assert.equal(daysTogether('2026-01-01','2025-01-01'),null)
  assert.equal(daysTogether(null),null)
  assert.equal(localDay('2026-04-04'),'2026-04-04')
  assert.equal(localDay(new Date(2026,1,1,23,59)),'2026-02-01')
  assert.deepEqual([0,1,3,11,12,21,24,111].map(dayLabel),['дней','день','дня','дней','дней','день','дня','дней'])
})
