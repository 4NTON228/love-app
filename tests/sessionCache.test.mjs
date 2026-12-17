import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createLinkCache,createSnapshots,LINK_TTL} from '../src/lib/sessionCache.js'

test('Screens share one signing batch and join pending requests only within the active pair', async()=>{
  const batches=[]
  let finish
  const links=createLinkCache(refs=>{
    batches.push(refs)
    return new Promise(resolve=>{finish=resolve})
  })
  const a=links.ensure(['a','a','b'])
  const b=links.ensure(['b','c'])
  await Promise.resolve()
  const c=links.ensure(['a'])
  finish({a:'signed-a',b:'signed-b',c:'signed-c'})
  await Promise.all([a,b,c])
  await links.ensure(['c','a'])
  assert.deepEqual(batches,[['a','b','c']])
  assert.equal(links.read('a'),'signed-a')
  assert.equal(createLinkCache(()=>({})).read('a'),null)
})

test('Failed refreshes do not extend URL expiry or discard successful entries',async()=>{
  let t=0
  let attempts=0
  const cache=createLinkCache(()=>{
    attempts++
    if (attempts===1) return {a:'first'}
    if (attempts===2) throw Error('offline')
    return {a:'recovered'}
  },()=>t)
  const wait=await cache.ensure(['a'])
  assert.ok(wait>0 && wait<LINK_TTL*1000)
  t=wait
  const retry=await cache.ensure(['a'])
  assert.equal(cache.read('a'),'first')
  assert.ok(retry>0 && retry<wait)
  await cache.ensure(['a'])
  assert.equal(attempts,2)
  t=LINK_TTL*1000
  assert.equal(cache.read('a'),null)
  await cache.ensure(['a'])
  assert.equal(cache.read('a'),'recovered')
})

test('Missing previews do not trigger immediate re-signing of valid originals',async()=>{
  let t=0
  const batches=[]
  const links=createLinkCache(refs=>{
    batches.push(refs)
    return {full:'ok'}
  },()=>t)
  t+=await links.ensure(['full','thumb'])
  await links.ensure(['full','thumb'])
  assert.deepEqual(batches,[['full','thumb'],['thumb']])
  assert.equal(links.read('thumb'),null)
  assert.equal(links.read('full'),'ok')
})

test('Snapshot loads coalesce and stale data expires even after a network error', async()=>{
  let t=0
  const cache=createSnapshots(()=>t)
  const first=cache.load('album',()=>['photo'])
  assert.equal(first,cache.load('album',assert.fail))
  await first
  t=2900
  assert.deepEqual(await cache.load('album',assert.fail),['photo'])
  t=3100
  await assert.rejects(cache.load('album',()=>{throw Error('offline')}),/offline/)
  assert.deepEqual(cache.read('album'),['photo'])
  t=30000
  assert.equal(cache.read('album'),undefined)
  assert.deepEqual(await cache.load('album',()=>[]),[])
})

test('Out-of-order reads cannot restore a deleted row or replace a broadcast refresh',async()=>{
  const cache=createSnapshots()
  let finish
  const old=cache.load('plans',()=>new Promise(resolve=>{finish=resolve}))
  await Promise.resolve()
  const recent=cache.load('plans',()=>['updated'],true)
  finish(['old'])
  assert.deepEqual(await recent,['updated'])
  assert.deepEqual(await old,['updated'])
  const stale=cache.load('plans',()=>['removed'],true)
  cache.forget('plans')
  assert.equal(await stale,undefined)
  assert.equal(cache.read('plans'),undefined)
})
