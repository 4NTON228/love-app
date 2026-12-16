import test from 'node:test'
import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'
import { readFile } from 'node:fs/promises'
import handle from '../api/call-ice.js'

const worker = await readFile('public/sw.js','utf8')
function setup(){
  const hooks={}, alerts=[], actions=[], opened=[]
  const client={postMessage:(msg,ports)=>{ actions.push(msg); ports[0].postMessage(true) }}
  const clients={matchAll:async()=>[],openWindow:async url=>{ opened.push(url);return client }}
  const self={location:{origin:'https://test.example'},addEventListener:(name,f)=>{hooks[name]=f},
    registration:{showNotification:(title,options)=>alerts.push({title,...options})}}
  runInNewContext(worker,{self,clients,URL,MessageChannel,setTimeout,clearTimeout})
  async function trigger(name,event){
    let result
    hooks[name]({...event,waitUntil:p=>{result=p}})
    await result
  }
  const push=body=>trigger('push',{data:{json:()=>({title:'Love App · Звонок',body})}})
  const click=action=>trigger('notificationclick',{action,notification:{...alerts[0],close(){}}})
  return {push,click,alerts,actions,opened}
}

for (const action of ['answer','decline','']) {
  test('Call notification passes the explicit choice to a cold start: '+(action||'open'),async()=>{
    const {push,click,alerts,actions,opened}=setup()
    const call={kind:'call',id:crypto.randomUUID(),video:true,expires:Date.now()+45000}
    await push(call)
    assert.equal(alerts[0].actions.length,2)
    assert.equal(alerts[0].title,'Входящий видеозвонок')
    await click(action)
    assert.deepEqual(opened,['/?tab=chat'])
    assert.equal(actions.length,1)
    assert.equal(actions[0].action,action)
    assert.equal(actions[0].id,call.id)
  })
}

test('Expired notifications never start capture',async()=>{
  const {push,click,alerts,actions}=setup()
  await push({kind:'call',id:crypto.randomUUID(),video:false,expires:Date.now()-1})
  assert.equal(alerts[0].actions.length,0)
  await click('answer')
  assert.equal(actions.length,0)
})

test('Relay credentials require a signed-in pair and are not cached',async t=>{
  const vars={TURN_SECRET:'test-only',TURN_URLS:'turn:example.org:3478,turns:example.org:443',VITE_SUPABASE_URL:'https://test.example',VITE_SUPABASE_ANON_KEY:'test'}
  const before={...process.env}
  Object.assign(process.env,vars)
  t.after(()=>{for(const key of Object.keys(vars)) {
    if(before[key]===undefined) delete process.env[key]
    else process.env[key]=before[key]
  }})
  let paired=false
  t.mock.method(globalThis,'fetch',async()=>Response.json(paired ? 'partner' : null))
  const request = headers => handle(new Request('https://test.example/api/call-ice',{method:'POST',headers}))
  assert.equal((await request()).status,401)
  const headers={authorization:'Bearer test'}
  assert.equal((await request(headers)).status,403)
  paired=true
  const result=await request(headers)
  assert.match(result.headers.get('cache-control'),/no-store/)
  const json=await result.json()
  assert.equal(json.iceServers[0].urls.length,2)
  assert.ok(json.iceServers[0].credential)
  assert.ok(!JSON.stringify(json).includes(vars.TURN_SECRET))
})

test('Cloudflare access is scoped to the backend and to signed-in pairs',async t=>{
  const vars={
    TURN_KEY_API_TOKEN:'private-turn-secret',TURN_KEY_ID:'example-key',
    VITE_SUPABASE_URL:'https://test.example',VITE_SUPABASE_ANON_KEY:'test',
    TURN_URLS:'',TURN_SECRET:'',
  }
  const before={...process.env}
  Object.assign(process.env,vars)
  t.after(()=>{ for (const k in vars) {
    if (before[k]===undefined) delete process.env[k]
    else process.env[k]=before[k]
  }})
  let paired=false,down=false,requests=0
  const allowed=['turn:turn.cloudflare.com:3478?transport=udp','turns:turn.cloudflare.com:443?transport=tcp']
  t.mock.method(globalThis,'fetch',async(url,request)=>{
    assert.equal(request.method,'POST')
    if (String(url)==='https://test.example/rest/v1/rpc/get_partner_id') {
      assert.equal(request.headers.authorization,'Bearer user-jwt')
      return Response.json(paired ? 'partner' : null)
    }
    requests++
    assert.equal(url,'https://rtc.live.cloudflare.com/v1/turn/keys/example-key/credentials/generate-ice-servers')
    assert.equal(request.headers.Authorization,'Bearer private-turn-secret')
    assert.equal(request.redirect,'error')
    assert.deepEqual(JSON.parse(request.body),{ttl:3600})
    if (down) return new Response('private failure details',{status:403})
    return Response.json({iceServers:[{urls:'stun:stun.cloudflare.com:3478'},{
      urls:[...allowed,'turn:example.org:3478','turn:turn.cloudflare.com:53?transport=udp'],
      username:'temp',credential:'ephemeral',extra:'private-turn-secret',
    }]})
  })
  const post=()=>handle(new Request('https://test.example/api/call-ice',{
    method:'POST',headers:{authorization:'Bearer user-jwt'},
  }))
  assert.equal((await handle(new Request('https://test.example/api/call-ice'))).status,405)
  assert.equal((await post()).status,403)
  assert.equal(requests,0)
  paired=true
  const ok=await post()
  assert.match(ok.headers.get('cache-control'),/no-store/)
  assert.deepEqual(await ok.json(),{iceServers:[{urls:allowed,username:'temp',credential:'ephemeral'}]})
  down=true
  const error=await post()
  assert.equal(error.status,503)
  assert.deepEqual(await error.json(),{iceServers:[],code:'provider_failed'})
  process.env.TURN_URLS='turn:own.example.org:3478'
  process.env.TURN_SECRET='own-secret'
  assert.equal((await (await post()).json()).iceServers[0].urls[0],process.env.TURN_URLS)
  down=false
  assert.equal((await (await post()).json()).iceServers.length,2)
  process.env.TURN_KEY_API_TOKEN=''
  process.env.TURN_SECRET=''
  assert.deepEqual(await (await post()).json(),{iceServers:[],code:'not_configured'})
})
