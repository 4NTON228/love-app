import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import { transformWithEsbuild } from 'vite'

const uid=crypto.randomUUID(), pid=crypto.randomUUID(), other=crypto.randomUUID()
const secret='test-value-only-'.repeat(3)
const today=new Date().toISOString().slice(0,10)
const subscription=id=>({user_id:id,subscription:{endpoint:'https://web.push.apple.com/'+id}})
const shared=await readFile('supabase/functions/_shared/push.ts','utf8')

async function fixture(slug) {
  const calls=[], queries=[]
  const tables={
    love_job_auth:[],
    profiles:[{id:uid,partner_id:pid},{id:pid,partner_id:uid}],
    couples:[{id:'one',user_a:uid,user_b:pid,status:'active'}],
    calendar_events:[{user_id:uid,couple_id:'one',event_date:today,title:'Private title'}],
    push_subscriptions:[subscription(uid),subscription(pid)],
    couple_settings:[{id:1,user_id:uid,couple_id:'one',next_meeting:today,meeting_notified_at:null}],
  }
  const state={failure:0,secret,version:null}
  const client={
    auth:{getUser:async token=>({data:{user:token==='user'?{id:uid}:null}})},
    from(table) {
      queries.push(table)
      let rows=tables[table], change=null, remove=false, single=false
      return {
        select(){return this}, not(){return this}, lte(){return this},
        maybeSingle(){single=true;return this},
        update(data){change=data;return this},delete(){remove=true;return this},
        eq(key,value) {
          rows=rows.filter(r=>(key==='subscription->>endpoint'?r.subscription.endpoint:r[key])===value)
          return this
        },
        filter(key,op,value){return this.eq(key,op==='is'?null:value)},
        or(){rows=rows.filter(r=>!r.meeting_notified_at || r.meeting_notified_at<r.next_meeting);return this},
        in(key,list){rows=rows.filter(r=>list.includes(r[key]));return this},
        then(fn){
          if (remove) tables[table]=tables[table].filter(r=>!rows.includes(r))
          if (change) for (const r of rows) Object.assign(r,change)
          return fn({data:single?rows[0]:rows})
        }
      }
    },
  }
  const webpush={
    setVapidDetails(){},
    async sendNotification(sub,json,options){
      calls.push({target:sub.endpoint,body:JSON.parse(json),options})
      if(state.version) tables.push_subscriptions=[state.version]
      if(state.failure) throw {statusCode:state.failure}
    }
  }
  const path='supabase/functions/'+slug+'/index.ts'
  const source=(shared+'\n'+await readFile(path,'utf8')).replace(/^import .*$/gm,'').replace(/^export /gm,'')
  const {code}=await transformWithEsbuild(source,path)
  let handler
  runInNewContext(code,{URL,Response,console,crypto,TextEncoder,webpush,createClient:()=>client,Deno:{
    env:{get:k=>k==='REMINDER_CRON_SECRET'?state.secret:'mock'},serve:fn=>{handler=fn}
  }})
  const request=(body,headers={'x-cron-secret':secret},method='POST')=>handler(new Request('https://local.example',{
    method,headers,body:body?JSON.stringify(body):undefined
  }))
  const notify=(body,recipientId=pid)=>request({recipientId,title:'Love App · Звонок',body},{Authorization:'Bearer user'})
  return {calls,queries,tables,state,request,notify}
}

for(const slug of ['daily-reminders','meeting-reminder']) {
  test(slug+' ignores unverified requests before reading user records',async()=>{
    const f=await fixture(slug)
    assert.equal((await f.request(null,{})).status,401)
    assert.equal((await f.request(null,{'x-cron-secret':'wrong'})).status,401)
    assert.equal((await f.request(null,undefined,'GET')).status,401)
    f.state.secret=undefined
    assert.equal((await f.request()).status,401)
    assert.deepEqual(f.queries,['love_job_auth'])
  })
}

test('Calendar reminder hides event details and counts only accepted pushes',async()=>{
  const f=await fixture('daily-reminders')
  f.state.failure=503
  assert.equal((await (await f.request()).json()).sent,0)
  assert.equal(f.calls.length,2)
  assert.doesNotMatch(JSON.stringify(f.calls),/Private title/)
  f.state.failure=0
  assert.equal((await (await f.request()).json()).sent,2)
  f.tables.profiles[1].partner_id=other
  assert.equal((await (await f.request()).json()).sent,1)
  assert.equal(f.calls.at(-1).target,subscription(uid).subscription.endpoint)
  f.tables.profiles[1].partner_id=uid
  f.tables.calendar_events[0].couple_id=null
  assert.equal((await (await f.request()).json()).sent,1)
})

test('A meeting is claimed once, never for a dissolved couple',async()=>{
  const f=await fixture('meeting-reminder')
  f.tables.couples[0].status='dissolved'
  assert.equal((await (await f.request()).json()).sent,0)
  f.tables.couples[0].status='active'
  assert.equal((await (await f.request()).json()).sent,2)
  assert.equal((await (await f.request()).json()).sent,0)
  assert.equal(f.calls.length,2)
})

const ring=()=>({kind:'call',id:crypto.randomUUID(),video:true,expires:Date.now()+45000})
test('Mobile call requires a mutual partner and an unexpired notice',async()=>{
  const f=await fixture('send-notification')
  assert.equal((await f.request()).status,401)
  assert.equal((await f.notify(ring(),other)).status,403)
  f.tables.profiles[1].partner_id=other
  assert.equal((await f.notify(ring())).status,403)
  f.tables.profiles[1].partner_id=uid
  assert.equal((await f.notify({kind:'call'})).status,400)
  assert.equal((await (await f.notify({...ring(),expires:1})).json()).sent,0)
  assert.equal(f.calls.length,0)
  const call=ring()
  assert.equal((await (await f.notify(call)).json()).sent,1)
  assert.deepEqual(f.calls[0].body.body,call)
  assert.ok(f.calls[0].options.TTL<=45)
})

test('An expired push endpoint is removed without deleting its replacement',async()=>{
  const f=await fixture('send-notification')
  f.state.failure=410
  const updated=subscription(pid)
  updated.subscription.endpoint+='-new'
  f.state.version=updated
  assert.equal((await (await f.notify(ring())).json()).sent,0)
  assert.deepEqual(f.tables.push_subscriptions,[updated])
  f.state.version=null
  await f.notify(ring())
  assert.equal(f.tables.push_subscriptions.length,0)
})

test('Pushes use supported provider URLs only and cannot echo storage errors',async()=>{
  const f=await fixture('send-notification')
  f.tables.push_subscriptions[1].subscription.endpoint='https://invalid.example/unsupported'
  assert.equal((await (await f.notify(ring())).json()).sent,0)
  assert.equal(f.calls.length,0)
  f.tables.profiles=null
  const response=await f.notify(ring())
  assert.equal(response.status,500)
  assert.deepEqual(await response.json(),{error:'Notification failed'})
})

test('The scheduler accepts a matching Vault verifier and a readiness check sends nothing',async()=>{
  const f=await fixture('daily-reminders')
  f.state.secret=undefined
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(secret))
  const fingerprint=Buffer.from(bytes).toString('hex')
  f.tables.love_job_auth.push({job:'reminders',fingerprint})
  assert.equal((await f.request(null,{'x-cron-secret':fingerprint})).status,401)
  const res=await f.request(null,{'x-cron-secret':secret,'x-love-check':'1'})
  assert.deepEqual(await res.json(),{ready:true})
  assert.equal(f.calls.length,0)
  assert.equal((await (await f.request()).json()).sent,2)
})
