import {test} from 'node:test'
import assert from 'node:assert/strict'
import {runInNewContext} from 'node:vm'
import {readFile} from 'node:fs/promises'

const source=(await readFile('src/lib/push.js','utf8')).replace(/^import .*$/m,'')
  .replace(/^export /gm,'').replace('import.meta.env.VITE_SUPABASE_URL', "'https://example.test'").replace('import.meta.env.VITE_VAPID_PUBLIC_KEY',"'AQID'")

function browser(owner,pref=null) {
  const called=[]
  const sub={endpoint:'https://web.push.apple.com/example',toJSON:()=>({}),unsubscribe:async()=>{called.push('off');return true}}
  const store={getItem:()=>pref,setItem:(k,v)=>{called.push(v)}}
  const supabase={
    auth:{getSession:async()=>({data:{session:{user:{id:'me'}}}})},
    from:()=>({select(){return this},eq(){return this},maybeSingle:async()=>({
      data:{subscription:{endpoint:owner==='me'?sub.endpoint:'different'}}
    }),upsert:async()=>{called.push('subscribed');return {error:null}}})
  }
  const context={atob,supabase,console,localStorage:store,window:{PushManager:{},Notification:{},atob},
    Notification:{permission:'granted'},navigator:{serviceWorker:{getRegistration:async()=>({
      pushManager:{getSubscription:async()=>sub,subscribe:async()=>{called.push('new');return sub}}
    })}}}
  runInNewContext(source,context)
  return {restore:()=>context.restorePush('me'),called}
}

test('Upgrade preserves a subscription confirmed for this account',async()=>{
 const b=browser('me')
 assert.equal(await b.restore(),true)
 assert.deepEqual(b.called,['subscribed','on'])
})
test('Login from a different account never inherits old push delivery',async()=>{
 const b=browser('other')
 assert.equal(await b.restore(),false)
 assert.deepEqual(b.called,['off'])
})
test('Disabling notifications survives reload',async()=>{
 const b=browser('me','off')
 assert.equal(await b.restore(),false)
 assert.deepEqual(b.called,[])
})
