import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import { transformWithEsbuild } from 'vite'

async function paymentHandler(provider) {
  const calls = []
  const requests = []
  let handle
  const path = 'supabase/functions/yookassa/index.ts'
  const source = (await readFile(path, 'utf8')).replace(/^import .*createClient.*$/m, '')
  const { code } = await transformWithEsbuild(source, path)
  runInNewContext(code, {
    URL, Response, btoa, crypto, console,
    Deno: { serve: fn => { handle = fn }, env: { get: key => key === 'APP_URL' ? 'https://app.example' : 'test' } },
    createClient: () => ({
      auth: { getUser: async () => ({ data: { user: { id: 'alice' } } }) },
      rpc: async (name, args) => { calls.push({ name, args }); return { error: null } },
    }),
    fetch: async (url, options) => {
      requests.push({ url, options })
      return Response.json(provider)
    },
  })
  const post = (action, body) => handle(new Request('https://local.example/?action=' + action, {
    method: 'POST', headers: { Authorization: 'Bearer test' }, body: JSON.stringify(body),
  }))
  return { calls, requests, post }
}

test('Checkout uses the server plan and one return URL without replacing an active subscription', async () => {
  const { calls, requests, post } = await paymentHandler({ id: 'p1', confirmation: { confirmation_url: 'https://pay.example' } })
  const response = await post('create', { plan: 'premium_yearly' })
  assert.equal(response.status, 200)
  const checkout = JSON.parse(requests[0].options.body)
  assert.equal(checkout.confirmation.return_url, 'https://app.example/?tab=premium&payment=success')
  assert.equal(checkout.amount.value, '2490.00')
  assert.equal(calls.length, 0)
})

test('Payment processing waits for provider confirmation and checks the plan amount', async () => {
  const record = { id: 'p1', paid: true, status:'succeeded', metadata:{ plan:'premium', user_id:'alice' },
    amount:{ currency:'RUB', value:'299.00' } }
  const { calls, requests, post } = await paymentHandler(record)
  const event = { event: 'payment.succeeded', object: { id: record.id } }
  assert.equal((await post('webhook', event)).status, 200)
  assert.equal(requests[0].url, 'https://api.yookassa.ru/v3/payments/p1')
  assert.equal(calls[0].name, 'record_love_payment')
  assert.equal(calls[0].args.p_amount, 299)
  record.status = 'pending'
  assert.equal((await post('webhook', event)).status, 400)
  record.status = 'succeeded'
  record.amount.value = '2490.00'
  assert.equal((await post('webhook', event)).status, 400)
  assert.equal(calls.length, 1)
})

test('Offline fallback handles navigation only, without saving private responses', async () => {
  const listeners = {}
  const self = { location: { origin: 'https://app.example' }, addEventListener: (key, fn) => { listeners[key] = fn } }
  runInNewContext(await readFile('public/sw.js','utf8'), {
    self, URL, Response, fetch: async () => { throw new Error('offline') },
  })
  let response
  const request = { method: 'GET', url: self.location.origin, mode: 'cors' }
  const respondWith = result => { response = result }
  listeners.fetch({ request, respondWith })
  assert.equal(response, undefined)
  request.mode = 'navigate'
  listeners.fetch({ request, respondWith })
  const page = await response
  assert.equal(page.headers.get('cache-control'), 'no-store')
  assert.match(await page.text(), /Вопрос для двоих/)
})
