import { flipCamera, facing, callSize } from '../src/lib/camera.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'

const sessionCode = (await readFile('src/lib/calls.js','utf8'))
  .replace(/^import .*$/gm,'').replace('export function callSession','function callSession')

function setup(turn=true,tracks) {
  const timers=new Map(), sent=[]
  let receive,view,listener,pc
  let stopped=0, tones=0
  const channel={
    state:'joined',
    on(_,__,fn){receive=fn;return this},subscribe(){},
    async send(message){sent.push(JSON.parse(message.payload.box));return 'ok'},
  }
  const state={
    flipCamera, facing, callSize, crypto,Date,performance,window:{addEventListener(){},removeEventListener(){}},
    navigator:{mediaDevices:{getUserMedia:async()=>tracks ? new state.MediaStream(tracks) : ({getTracks:()=>[{stop(){stopped++}}]})}},
    setTimeout(fn,ms){timers.set(fn,ms);return fn},clearTimeout:id=>timers.delete(id),
    setInterval(fn,ms){timers.set(fn,ms);return fn},clearInterval:id=>timers.delete(id),
    supabase:{channel:()=>channel,removeChannel(){},auth:{getSession:async()=>({data:{session:null}})}},
    encryptMessage:async text=>text,decryptMessage:async text=>text,sendPushNotification(){},
    closeAlert(){},takeAction(){},openSound:()=>null,
    ringback(){tones++;return ()=>tones--},
    callNetwork:async()=>({iceServers:[],turn,code:'not_configured'}),
    networkProblem:()=> 'TURN недоступен',
    MediaStream:class {
      constructor(tracks){this.tracks=tracks}
      getTracks(){return this.tracks}
      getVideoTracks(){return this.tracks.filter(t=>t.kind==='video')}
      getAudioTracks(){return this.tracks.filter(t=>t.kind==='audio')}
    },
    RTCPeerConnection:class{
      constructor(options){pc=this;this.options=options;this.candidates=[]}
      async setRemoteDescription(d){this.remoteDescription=d}
      async createAnswer(){return {type:'answer',sdp:'answer'}}
      async addIceCandidate(data){this.candidates.push(data)}
      connect(){this.connectionState='connected';this.onconnectionstatechange()}
      audio(muted=false){
        const track={kind:'audio',muted,readyState:'live',stop(){this.readyState='ended'}}
        this.ontrack({track})
        return track
      }
      getSenders(){return this.senders || []}
      addTrack(track){
        this.senders ||= []
        this.senders.push({track,async replaceTrack(next){this.track=next}})
      }
      async createOffer(){return {type:'offer',sdp:'offer'}}
      async setLocalDescription(d){this.localDescription=d}
      close(){this.closed=true}
    },
  }
  runInNewContext(sessionCode,state)
  listener=state.callSession('me','you',{current:false},v=>view=v)
  return {
    listener,sent,get view(){return view},get pc(){return pc},get tones(){return tones},
    get stopped(){return stopped},get pending(){return timers.size},
    trigger(ms){ for(const [fn,time] of [...timers]) if(ms===time)fn() },
    signal(type,detail,device='peer',round=0){return receive({payload:{box:JSON.stringify({
      app:'love-call-1',at:Date.now(),id:view?.id || 'incoming-call',round,to:'me',from:'you',device,type,detail,
    })}})},
  }
}

const tick=()=>new Promise(resolve=>setImmediate(resolve))

test('dial waits for keys, ringback ends on acceptance and no media is broadcast',async()=>{
  const t=setup()
  t.listener.dial(true)
  assert.equal(t.view.phase,'keys')
  t.listener.setKey('initial')
  await tick()
  assert.equal(t.tones,1)
  await t.signal('restart',null,'peer',1)
  assert.equal(t.view.phase,'ringing')
  assert.equal(t.pc,undefined)
  await t.signal('accept')
  assert.equal(t.tones,0)
  t.listener.setKey(null)
  t.listener.setKey('renewed')
  assert.equal(t.stopped,0)
  await t.signal('restart',null,'another-device',1)
  assert.equal(t.view.phase,'connecting')
  const first=t.pc
  assert.equal(first.options.iceTransportPolicy,'all')
  t.trigger(12000)
  await tick()
  assert.equal(t.view.phase,'reconnecting')
  assert.equal(first.closed,true)
  assert.equal(t.pc.options.iceTransportPolicy,'relay')
  assert.equal(t.sent.at(-1).type,'offer')
  assert.equal(t.sent.at(-1).round,1)
  await t.signal('media',{seq:1})
  first.connect()
  assert.equal(t.view.phase,'reconnecting')
  await t.signal('answer',{type:'answer',sdp:'old'})
  assert.equal(t.pc.remoteDescription,undefined)
  await t.signal('answer',{type:'answer',sdp:'fresh'},'peer',1)
  assert.equal(t.pc.remoteDescription.sdp,'fresh')
  t.pc.connect()
  const track=t.pc.audio(true)
  assert.equal(t.view.phase,'reconnecting')
  track.muted=false
  track.onunmute()
  assert.equal(t.view.phase,'connected')
  assert.equal(t.view.key,undefined)
  assert.equal(t.view.network,undefined)
  t.listener.leave()
  await tick()
  assert.ok(t.sent.every(m=>['ring','offer','restart','end'].includes(m.type)))
  assert.equal(track.readyState,'ended')
  assert.equal(t.stopped,1)
  assert.equal(t.pending,0)
  assert.equal(t.view,null)
})

test('temporary disconnection recovers in place, prolonged outage gets one bounded retry',async()=>{
  const t=setup()
  t.listener.setKey('test')
  t.listener.dial(false)
  await tick()
  await t.signal('accept')
  const disconnect=()=>{t.pc.connectionState='disconnected';t.pc.onconnectionstatechange()}
  t.pc.audio()
  t.pc.connect()
  disconnect()
  assert.equal(t.view.phase,'reconnecting')
  t.pc.connect()
  t.trigger(4000)
  t.trigger(12000)
  assert.equal(t.view.phase,'connected')
  disconnect()
  t.trigger(4000)
  await tick()
  assert.equal(t.view.phase,'reconnecting')
  t.trigger(15000)
  assert.equal(t.view.phase,'error')
  assert.equal(t.stopped,1)
  assert.equal(t.pending,0)
})

test('incoming call ignores early signaling, recovers even when restart is lost, drops stale ICE',async()=>{
  const t=setup()
  t.listener.setKey('test')
  await t.signal('ring',Date.now()+42000)
  await t.signal('offer',{type:'offer',sdp:'premature'})
  assert.equal(t.view.phase,'incoming')
  assert.equal(t.pc,undefined)
  t.listener.answer()
  await tick()
  assert.equal(t.sent.at(-1).type,'accept')
  await t.signal('ice','old')
  await t.signal('ice','fresh','peer',1)
  await t.signal('ice','stale')
  await t.signal('offer',{type:'offer',sdp:'new'},'peer',1)
  await tick()
  assert.deepEqual(t.pc.candidates,['fresh'])
  assert.equal(t.sent.at(-1).type,'answer')
  assert.equal(t.sent.at(-1).round,1)
  const pc=t.pc
  await t.signal('restart',null,'peer',1)
  assert.equal(pc,t.pc)
  t.listener.dispose()
  assert.equal(t.pending,0)
})

test('no TURN keeps direct calls available and reports missing configuration on failure',async()=>{
  const t=setup(false)
  t.listener.setKey('key')
  t.listener.dial(false)
  await tick()
  await t.signal('accept')
  t.trigger(12000)
  assert.equal(t.pc.options.iceTransportPolicy,'all')
  t.trigger(15000)
  assert.match(t.view.reason,/TURN/)
  assert.equal(t.stopped,1)
})

test('an older client cannot reactivate the Supabase fallback',async()=>{
  const t=setup()
  t.listener.setKey('key')
  t.listener.dial(false)
  await tick()
  await t.signal('accept')
  await t.signal('relay')
  assert.match(t.view.reason,/Обновите/)
  assert.equal(t.stopped,1)
  assert.equal(t.pending,0)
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
  await tick()
  t.trigger(1600)
  await tick()
  assert.equal(t.sent.filter(m=>m.type==='offer').length,2)
  await t.signal('end',null,'old-device')
  assert.equal(t.view.phase,'connecting')
  await t.signal('end')
  assert.equal(t.view,null)
  t.trigger(12000)
  assert.equal(t.stopped,1)
  assert.equal(t.pending,0)
})

for (const relayed of [true,false]) {
  test('selected route is reported and only relayed video is capped: '+relayed,async()=>{
    const t=setup()
    t.listener.setKey('key')
    t.listener.dial(true)
    await tick()
    await t.signal('accept')
    const pc=t.pc
    pc.getStats=async()=>new Map([
      ['transport',{type:'transport',selectedCandidatePairId:'pair'}],
      ['pair',{localCandidateId:'local',remoteCandidateId:'remote'}],
      ['local',{candidateType:'host'}],
      ['remote',{candidateType:relayed?'relay':'srflx'}],
    ])
    let rate
    pc.getSenders=()=>[{track:{kind:'video'},getParameters:()=>({encodings:[{}]}),
      setParameters:params=>{rate=params.encodings[0].maxBitrate}}]
    pc.audio()
    pc.connect()
    await tick()
    assert.equal(t.view.route,relayed?'Через сервер':'Напрямую')
    assert.equal(rate,relayed?750000:undefined)
    t.listener.leave()
  })
}

test('Flip replaces only the negotiated camera and stops it on hangup',async t=>{
  const camera = mode=>({kind:'video',enabled:true,readyState:'live',
    getSettings:()=>({facingMode:mode}),stop(){this.readyState='ended'}})
  const front=camera('user'), rear=camera('environment')
  const mic={kind:'audio',enabled:false,stop(){}}
  const prev=Object.getOwnPropertyDescriptor(navigator,'mediaDevices')
  t.after(()=>{if(prev)Object.defineProperty(navigator,'mediaDevices',prev);else delete navigator.mediaDevices})
  Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{async getUserMedia(opts){
    assert.equal(opts.audio,false)
    assert.equal(opts.video.facingMode.exact,'environment')
    return {getVideoTracks:()=>[rear]}
  }}})
  const call=setup(true,[front,mic])
  call.listener.setKey('secret')
  call.listener.dial(true)
  await tick()
  await call.signal('accept')
  const pc=call.pc
  await call.listener.flip()
  assert.equal(call.pc,pc)
  assert.equal(pc.getSenders()[0].track,rear)
  assert.equal(call.view.local.getVideoTracks()[0],rear)
  assert.equal(call.view.local.getAudioTracks()[0],mic)
  assert.equal(mic.enabled,false)
  assert.equal(front.readyState,'ended')
  assert.equal(call.view.side,'environment')
  call.listener.leave()
  assert.equal(rear.readyState,'ended')
})
