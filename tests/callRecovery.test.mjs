import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'

const speech = await readFile('src/lib/speech.worklet.js','utf8')
for (const sampleRate of [32000,44100,48000]) {
  test('speech packets contain exactly 160 ms at '+sampleRate+' Hz',()=>{
    let worker
    const frames=[]
    runInNewContext(speech,{
      sampleRate, AudioWorkletProcessor:class {},
      registerProcessor(name,Processor){worker=new Processor()},
    })
    worker.port={postMessage:buffer=>frames.push(new Int16Array(buffer))}
    worker.process([[new Float32Array(sampleRate*.32).fill(.5)]])
    assert.equal(frames.length,2)
    assert.equal(frames[0].length,1920)
    assert.equal(frames[1][1919],16384)
  })
}

const sessionCode = (await readFile('src/lib/calls.js','utf8'))
  .replace(/^import .*$/gm,'').replace('export function callSession','function callSession')

function setup() {
  const timers=new Map(), sent=[]
  let receive,view,listener,pc
  let stopped=0, relayClosed=0, tones=0
  const channel={
    state:'joined',
    on(_,__,fn){receive=fn;return this},subscribe(){},
    async send(message){sent.push(JSON.parse(message.payload.box));return 'ok'},
  }
  const state={
    crypto,Date,performance,window:{addEventListener(){},removeEventListener(){}},
    navigator:{mediaDevices:{getUserMedia:async()=>({getTracks:()=>[{stop(){stopped++}}]})}},
    setTimeout(fn,ms){timers.set(fn,ms);return fn},clearTimeout:id=>timers.delete(id),
    setInterval(fn,ms){timers.set(fn,ms);return fn},clearInterval:id=>timers.delete(id),
    supabase:{channel:()=>channel,removeChannel(){},auth:{getSession:async()=>({data:{session:null}})}},
    encryptMessage:async text=>text,decryptMessage:async text=>text,sendPushNotification(){},
    closeAlert(){},takeAction(){},openSound:()=>null,
    ringback(){tones++;return ()=>tones--},
    createRelay:async()=>({receive:()=>true,close:()=>relayClosed++}),
    RTCPeerConnection:class{
      constructor(){pc=this}
      addTrack(){}
      async createOffer(){return {type:'offer',sdp:'offer'}}
      async setLocalDescription(d){this.localDescription=d}
      close(){this.closed=true}
    },
  }
  runInNewContext(sessionCode,state)
  listener=state.callSession('me','you',{current:false},v=>view=v)
  return {
    listener,sent,get view(){return view},get pc(){return pc},get tones(){return tones},
    get stopped(){return stopped},get relayClosed(){return relayClosed},
    trigger(ms){ for(const [fn,time] of [...timers]) if(ms===time)fn() },
    signal(type,detail,device='peer'){return receive({payload:{box:JSON.stringify({
      app:'love-call-1',at:Date.now(),id:view.id,to:'me',from:'you',device,type,detail,
    })}})},
  }
}

const tick=()=>new Promise(resolve=>setImmediate(resolve))

test('early dial waits for the key, late key refresh does not end a call, no fallback before acceptance',async()=>{
  const t=setup()
  t.listener.dial(true)
  assert.equal(t.view.phase,'keys')
  t.listener.setKey('initial')
  await tick()
  assert.equal(t.tones,1)
  await t.signal('relay')
  assert.equal(t.view.phase,'ringing')
  await t.signal('accept')
  assert.equal(t.tones,0)
  t.listener.setKey(null)
  t.listener.setKey('renewed')
  assert.equal(t.stopped,0)
  await t.signal('relay',null,'another-device')
  assert.equal(t.view.phase,'connecting')
  t.trigger(8500)
  await tick()
  assert.equal(t.view.phase,'fallback')
  assert.equal(t.pc.closed,true)
  await t.signal('media',{seq:1})
  assert.equal(t.view.phase,'connected')
  t.listener.leave()
  assert.equal(t.stopped,1)
  assert.equal(t.relayClosed,1)
  assert.equal(t.view,null)
})

test('short ICE interruption recovers directly and a prolonged outage uses fallback',async()=>{
  const t=setup()
  t.listener.setKey('test')
  t.listener.dial(false)
  await tick()
  await t.signal('accept')
  const change=state=>{t.pc.connectionState=state;t.pc.onconnectionstatechange()}
  change('connected')
  change('disconnected')
  assert.equal(t.view.phase,'reconnecting')
  change('connected')
  t.trigger(4000)
  t.trigger(8500)
  assert.equal(t.view.phase,'connected')
  change('disconnected')
  t.trigger(4000)
  await tick()
  assert.equal(t.view.phase,'fallback')
  t.trigger(16000)
  assert.equal(t.view.phase,'error')
  assert.equal(t.stopped,1)
  assert.equal(t.relayClosed,1)
})

test('cancel during key exchange never reopens the microphone',async()=>{
  const t=setup()
  t.listener.dial(false)
  t.listener.leave()
  t.listener.setKey('late')
  await tick()
  assert.equal(t.sent.length,0)
  assert.equal(t.pc,undefined)
  assert.equal(t.view,null)
})

test('lost offer is sent again and an old device cannot end the accepted call',async()=>{
  const t=setup()
  t.listener.setKey('test')
  t.listener.dial(true)
  await tick()
  await t.signal('accept')
  t.trigger(1600)
  await tick()
  assert.equal(t.sent.filter(m=>m.type==='offer').length,2)
  await t.signal('end',null,'old-device')
  assert.equal(t.view.phase,'connecting')
  await t.signal('end')
  assert.equal(t.view,null)
  t.trigger(8500)
  assert.equal(t.stopped,1)
  assert.equal(t.relayClosed,0)
})
