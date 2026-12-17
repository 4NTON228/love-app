import test from 'node:test'
import assert from 'node:assert/strict'
import {createAttachmentCache} from '../src/lib/attachmentCache.js'

test('sent and reopened clips reuse ciphertext only within the pair and TTL',async()=>{
  let t=0, reads=0
  const cache=createAttachmentCache(5,()=>t)
  const clip=new Blob(['123'])
  const fetchClip=async()=>{reads++;return clip}
  cache.put('a',clip)
  assert.equal(await cache.get('a',fetchClip),clip)
  assert.equal(reads,0)
  await createAttachmentCache().get('a',fetchClip)
  assert.equal(reads,1)
  t=180001
  await Promise.all([cache.get('a',fetchClip),cache.get('a',fetchClip)])
  assert.equal(reads,2)
  cache.put('b',clip)
  await cache.get('a',fetchClip)
  assert.equal(reads,3)
  cache.forget('a')
  await assert.rejects(cache.get('a',async()=>{throw Error('offline')}))
  await cache.get('a',fetchClip)
  assert.equal(reads,4)
})
