import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatDate, groupMonths, photoSource, storyDate } from '../src/lib/photoStories.js'

test('Album groups use the story date, distinguish years and preserve viewer order', () => {
  const items = [
    {id:1, memory_date:'2026-03-08', created_at:'2026-04-04'},
    {id:2, memory_date:'2026-03-08'},
    {id:3, created_at:'2025-03-31'},
    {id:4, created_at:'2024-12-31'},
  ]
  const months = groupMonths(items)
  assert.deepEqual(months.map(m => m.key),['2026-03','2025-03','2024-12'])
  assert.deepEqual(months.flatMap(m => m.items),items)
  assert.equal(storyDate(items[0]),'2026-03-08')
  assert.equal(formatDate('2026-03-08',true).startsWith('8 '), true)
  assert.deepEqual(groupMonths([]),[])
})

test('Thumbnails come first in the grid, full photos in the viewer, with fallback on error', () => {
  const item = {photo_url:'full',thumb_url:'thumb'}
  assert.equal(photoSource(item,{}),'thumb')
  assert.equal(photoSource(item,{},true),'full')
  assert.equal(photoSource(item,{thumb:true}),'full')
  assert.equal(photoSource(item,{full:true},true),'thumb')
  assert.equal(photoSource(item,{full:true,thumb:true}),undefined)
  assert.equal(photoSource({photo_url:'legacy'},{}),'legacy')
  assert.equal(photoSource({photo_url:null,thumb_url:null},{}),undefined)
})
