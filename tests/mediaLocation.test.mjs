import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mediaLocation, previewUrl} from '../src/lib/mediaLocation.js'
const origin='https://sample.supabase.co'
const base=origin+'/storage/v1/object/public/photos/'

test('Legacy links are converted to storage paths, dropping query parameters',()=>{
  assert.deepEqual(mediaLocation(base+'avatars/pic.jpg?t=10',origin),{bucket:'photos',path:'avatars/pic.jpg'})
  assert.deepEqual(mediaLocation('pair-media:me/solo/avatar-123',origin),{bucket:'pair-media',path:'me/solo/avatar-123'})
})

test('Untrusted destinations do not become previews or signing targets',()=>{
  for (const ref of [base+'%2e%2e/file',base+'dir%2Ffile',base+'pic%zz',base.replace('sample','another')+'a.jpg',
    '//other.example/a.jpg','pair-media:me/../pic','https://outside.example/image']) {
    assert.equal(mediaLocation(ref,origin),null)
    assert.equal(previewUrl(ref),null)
  }
})
