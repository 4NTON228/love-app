import { test } from 'node:test'
import assert from 'node:assert/strict'
import { backSwipe, visit } from '../src/lib/navigation.js'

test('Right swipe and inward swipe from the right edge navigate back', () => {
  assert.ok(backSwipe(63,180,185,185,390))
  assert.ok(backSwipe(370,140,223,160,390))
  assert.ok(!backSwipe(240,130,113,130,390))
  assert.ok(!backSwipe(35,90,220,470,390))
  assert.ok(!backSwipe(40,100,60,101,390))
})

test('Story paging uses the centre of the photo, back works from either edge', () => {
  assert.ok(!backSwipe(92,100,240,100,390,true))
  assert.ok(!backSwipe(272,100,87,105,390,true))
  assert.ok(backSwipe(20,100,235,100,390,true))
  assert.ok(backSwipe(367,100,180,105,390,true))
})

test('Return path does not accumulate duplicate tab cycles', () => {
  const history = ['home','plans','settings','chat']
  assert.deepEqual(visit(history,'plans'),['home','plans'])
  assert.deepEqual(visit(history,'home'),['home'])
  assert.deepEqual(visit(history,'chat'),history)
  assert.deepEqual(visit(['home'],'chat'),['home','chat'])
})
