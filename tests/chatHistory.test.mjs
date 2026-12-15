import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compareMessages, fetchHistory, upsertMessage } from '../src/lib/chatHistory.js'

const row = id => ({ id, created_at:'2026-12-15T00:00:00+00:00' })
const list = ['a','b','c','e','f','g','h'].map(row)
const query = async (before, limit) => ({
  data: list.filter(x => !before || compareMessages(x,before)<0).reverse().slice(0,limit)
})

test('Offline changes replace old rows, including deletions, across tied page boundaries', async () => {
  const { rows, complete } = await fetchHistory(query, row('b'), null, 2)
  assert.deepEqual(rows,list.slice(1))
  assert.equal(complete,false)
  const older = await fetchHistory(query,null,rows[0],2)
  assert.equal(older.complete,true)
  assert.deepEqual(older.rows,[row('a')])
  await assert.rejects(fetchHistory(async () => ({ error:new Error('failed') })),/failed/)
})

test('Local acknowledgment and realtime delivery share one row, preserving order', () => {
  const changed = {...row('c'),text:'edited'}
  assert.deepEqual(upsertMessage(upsertMessage([row('e')],row('c')),changed),[changed,row('e')])
})
