import test from 'node:test'
import assert from 'node:assert/strict'
import {passwordWarning} from '../src/lib/passwordCheck.js'
import handler from '../api/password-range.js'

test('Only a prefix is sent, padding is ignored, errors block submission',async t=>{
  const sample='unique-test-only'
  const hash=Buffer.from(await crypto.subtle.digest('SHA-1',new TextEncoder().encode(sample))).toString('hex').toUpperCase()
  let content=hash.slice(5)+':1'
  const request=t.mock.method(globalThis,'fetch',async()=>new Response(content))
  assert.match(await passwordWarning(sample),/утечках/)
  assert.deepEqual(JSON.parse(request.mock.calls[0].arguments[1].body),{prefix:hash.slice(0,5)})
  content=hash.slice(5)+':0'
  assert.equal(await passwordWarning(sample),'')
  content='bad'
  assert.match(await passwordWarning(sample),/Не удалось/)
})
test('Range proxy accepts only five hex digits and pads requests',async t=>{
  const body='B'.repeat(35)+':10'
  const request=t.mock.method(globalThis,'fetch',async()=>new Response(body))
  const res={setHeader(){},status(code){this.code=code;return this},end(value){this.value=value}}
  await handler({method:'POST',body:{prefix:'invalid'}},res)
  assert.equal(res.code,400)
  assert.equal(request.mock.callCount(),0)
  await handler({method:'POST',body:{prefix:'012AB'}},res)
  assert.equal(request.mock.calls[0].arguments[1].headers['Add-Padding'],'true')
  assert.equal(res.code,200)
  assert.equal(res.value,body)
})
