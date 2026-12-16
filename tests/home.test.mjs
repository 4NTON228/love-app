import test from 'node:test'
import assert from 'node:assert/strict'
import { dailyQuestion, skyAt } from '../src/lib/home.js'

test('both partners get the same local calendar question with a full month before repeats', () => {
  const month = Array.from({length:31},(_,i) => dailyQuestion('2026-12-'+String(i+1).padStart(2,'0')))
  assert.equal(new Set(month).size,31)
  assert.equal(dailyQuestion('2026-12-31',1),dailyQuestion('2027-01-01'))
  assert.equal(dailyQuestion('2026-12-01',31),month[0])
  assert.equal(dailyQuestion('2028-02-28',2),dailyQuestion('2028-03-01'))
})

test('the illustration uses the local hour including midnight', () => {
  assert.deepEqual([0,4,5,10,11,16,17,21,22,23].map(skyAt),
    ['night','night','morning','morning','day','day','sunset','sunset','night','night'])
})
