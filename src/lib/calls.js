import { openSound, ringback } from './callAudio'
import { createRelay } from './callRelay'
import { supabase } from './supabase'
import { encryptMessage, decryptMessage } from './crypto'
import { sendPushNotification } from './push'
import { closeAlert, takeAction } from './callAlerts'

const ringMs = 45000
const stop = stream => stream?.getTracks().forEach(t=>t.stop())

async function iceServers() {
  const servers = [{urls:['stun:stun.l.google.com:19302','stun:stun.cloudflare.com:3478']}]
  try {
    const {data:{session}} = await supabase.auth.getSession()
    const result = await fetch('/api/call-ice',{method:'POST',
      headers:{Authorization:'Bearer '+session.access_token},signal:AbortSignal.timeout(3500)})
    if (result.ok) servers.push(...(await result.json()).iceServers)
  } catch { /* Direct connections are still available without a relay. */ }
  return servers
}

export function callSession(uid,pid,recording,render) {
  const channel = supabase.channel('calls-'+[uid,pid].sort().join('-'),{config:{broadcast:{ack:true}}})
  const device = crypto.randomUUID()
  const ended = new Set()
  let current, key, disposed = false
  function display(c,phase) {
    if (c !== current || disposed) return
    c.phase = phase
    render({...c})
  }
  async function send(c,type,detail) {
    if (type==='media' && (current!==c || channel.state!=='joined')) return false
    const message = {app:'love-call-1',id:c.id,from:uid,to:pid,device,target:c.remoteDevice,
      at:Date.now(),video:c.video,type,detail}
    try {
      const payload = {box:await encryptMessage(JSON.stringify(message),c.key || key)}
      if (type==='media' && (current!==c || channel.state!=='joined')) return false
      return await channel.send({type:'broadcast',event:'signal',payload}) === 'ok'
    } catch { return false }
  }
  function finish(c,reason,notify=true) {
    if (!c || current!==c) return
    current = null
    if (notify && c.key) send(c,'end',reason ? 'failed' : null)
    ended.add(c.id)
    if (ended.size>100) ended.delete(ended.values().next().value)
    closeAlert(c.id)
    clearTimeout(c.timeout)
    clearTimeout(c.disconnect)
    clearInterval(c.ringing)
    clearInterval(c.sync)
    clearInterval(c.watch)
    c.silence?.()
    c.relay?.close()
    c.sound?.close().catch(()=>{})
    c.pc?.close()
    stop(c.local)
    stop(c.remote)
    if (!disposed) render(reason ? {phase:'error',reason,video:c.video} : null)
  }
  function timeout(c,ms,reason,expire=()=>finish(c,reason)) {
    clearTimeout(c.timeout)
    c.timeout = setTimeout(expire,ms)
  }
  function connected(c) {
    clearTimeout(c.timeout)
    clearTimeout(c.disconnect)
    clearInterval(c.sync)
    c.connected ||= Date.now()
    display(c,'connected')
  }

  // Never send media just because a notification or an offer arrived.
  // Both local consent and an accepted, device-bound call are required.
  async function fallback(c) {
    if (current!==c || !c.accepted || !c.remoteDevice || !c.local || c.switching) return
    c.switching=true
    clearTimeout(c.disconnect)
    clearInterval(c.sync)
    c.pc?.close()
    c.pc=null
    stop(c.remote)
    c.remote=null
    display(c,'fallback')
    timeout(c,16000,'Запасная связь недоступна. Проверьте интернет и повторите звонок.')
    const request=()=>send(c,'relay')
    request()
    c.sync=setInterval(request,1800)
    try {
      const relay=await createRelay(c.sound,c.local,async packet=>c.peerReady && send(c,'media',packet),()=>c===current)
      if (c!==current) return relay?.close()
      c.relay=relay
      display(c,'fallback')
      c.watch=setInterval(()=>{
        if (!c.lastPacket) return
        const lag=performance.now()-c.lastPacket
        if (lag>16000) finish(c,'Связь потеряна. Попробуйте позвонить снова.')
        else if (lag>3000 && c.phase==='connected') display(c,'reconnecting')
      },1000)
    } catch (error) {
      console.warn('Call audio unavailable',error.name)
      finish(c,'Не удалось включить запасной аудиоканал.')
    }
  }

  function negotiate(c) {
    c.accepted=true
    display(c,'connecting')
    timeout(c,8500, null,()=>fallback(c))
    const repeat=()=>{
      if (c!==current || c.switching) return
      const local=c.pc?.localDescription
      if (local) send(c,local.type,{type:local.type,sdp:local.sdp})
      else if (!c.outbound) send(c,'accept')
    }
    c.sync=setInterval(repeat,1600)
    if (!c.outbound) repeat()
  }
  function peer(c,servers) {
    const pc=new RTCPeerConnection({iceServers:servers})
    c.pc=pc
    const live=()=>c===current && pc===c.pc
    c.local.getTracks().forEach(t=>pc.addTrack(t,c.local))
    pc.onicecandidate=e=>{
      if (e.candidate && live()) send(c,'ice',e.candidate.toJSON())
    }
    pc.ontrack=e=>{
      if (!live()) return
      c.remote ||= new MediaStream()
      c.remote.addTrack(e.track)
      display(c,c.phase)
    }
    const check=()=>{
      if (!live()) return
      const state=pc.connectionState, ice=pc.iceConnectionState
      if (state==='failed' || ice==='failed') return fallback(c)
      if (state==='disconnected' || ice==='disconnected') {
        if (c.phase==='reconnecting') return
        display(c,'reconnecting')
        c.disconnect=setTimeout(()=>fallback(c),4000)
      } else if (state==='connected' || (!state && ['connected','completed'].includes(ice))) {
        connected(c)
      }
    }
    pc.onconnectionstatechange=check
    pc.oniceconnectionstatechange=check
  }
  async function prepare(c) {
    c.sound ||= openSound()
    if (!c.key) {
      display(c,'keys')
      timeout(c,14000,'Нет ключа чата. Проверьте подключение и ключи обоих участников.')
      return
    }
    display(c,'preparing')
    closeAlert(c.id)
    timeout(c,45000,'Не удалось начать звонок. Проверьте разрешения.')
    try {
      const media = navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true},
        video:c.video ? {facingMode:'user',width:{ideal:640},height:{ideal:480}} : false})
      const servers = iceServers()
      const stream = await media
      if (current!==c) return stop(stream)
      c.local = stream
      stream.getTracks().forEach(t=>t.onended=()=>finish(c,'Камера или микрофон отключены.'))
      display(c,'preparing')
      const ice = await servers
      if (current!==c) return
      try { peer(c,ice) } catch { c.pc?.close(); c.pc=null }
      if (c.outbound) {
        c.silence=ringback(c.sound)
        display(c,'ringing')
        timeout(c,ringMs,'Нет ответа')
        const expires = Date.now()+ringMs
        const ring = () => send(c,'ring',expires)
        ring()
        c.ringing = setInterval(ring,1800)
        sendPushNotification('Love App · Звонок',{kind:'call',id:c.id,video:c.video,expires},pid)
      } else {
        negotiate(c)
      }
    } catch (e) {
      finish(c,e.name==='NotAllowedError' ? 'Разрешите доступ к микрофону'+(c.video?' и камере':'')+' в настройках браузера.' :
        'Не удалось включить '+(c.video?'камеру или микрофон.':'микрофон.'))
    }
  }
  function answer() {
    if (current?.phase==='incoming') prepare(current)
  }
  function action() {
    if (current?.phase!=='incoming') return
    const choice=takeAction(current.id,current.video)
    if (choice==='answer') answer()
    if (choice==='decline') finish(current)
  }
  async function receive({payload}) {
    if (!payload?.box || disposed || (!key && !current)) return
    let m
    try { m=JSON.parse(await decryptMessage(payload.box,current?.key || key)) } catch { return }
    if (disposed || m?.app!=='love-call-1' || m.from!==pid || m.to!==uid ||
      !Number.isFinite(m.at) || Math.abs(Date.now()-m.at)>60000 || ended.has(m.id) ||
      (m.target && m.target!==device)) return
    if (m.type==='ring') {
      if (!Number.isFinite(m.detail) || Date.now() >= m.detail || m.detail > Date.now()+60000) return
      if (current?.id===m.id) return
      const next = {key,id:m.id,video:m.video,remoteDevice:m.device,ice:[]}
      if (recording.current || current) {
        if (current?.phase==='ringing' && current.id>m.id) finish(current)
        else { send(next,'busy'); return }
      }
      current=next
      display(next,'incoming')
      timeout(next,m.detail-Date.now(),'Пропущенный звонок')
      action()
      return
    }
    const c=current
    if (!c || c.id!==m.id) {
      if (m.type==='end') closeAlert(m.id)
      return
    }
    if (c.remoteDevice && c.remoteDevice!==m.device) {
      if (m.type==='accept') send({...c,remoteDevice:m.device},'end')
      return
    }
    if (m.type==='end' || m.type==='busy') {
      const reason=m.type==='busy' ? 'Партнёр занят' : m.detail==='failed' ? 'Партнёру не удалось подключиться.' : null
      return finish(c,reason,false)
    }
    if (m.type==='relay' || m.type==='relay-ready' || m.type==='media') {
      if (!c.accepted || !c.remoteDevice || m.device!==c.remoteDevice) return
      c.peerReady=true
      if (!c.switching) return fallback(c)
      if (m.type==='relay' && c.lastPacket) send(c,'relay-ready')
      if (m.type==='media' && c.relay && Math.abs(Date.now()-m.at)<5000) {
        try {
          if (c.relay.receive(m.detail)) {
            c.lastPacket=performance.now()
            if (c.phase!=='connected') connected(c)
          }
        } catch { /* Discard malformed packets, keep the call open. */ }
      }
      return
    }
    if (c.switching) return
    const pc=c.pc
    if (!pc && m.type!=='accept') return
    if (c.outbound && !c.remoteDevice && m.type==='ice') return
    try {
      if (m.type==='ice') {
        if (!pc.remoteDescription) c.ice.push(m.detail)
        else await pc.addIceCandidate(m.detail).catch(()=>{})
      } else if (m.type==='accept' && c.phase==='ringing') {
        c.remoteDevice=m.device
        clearInterval(c.ringing)
        c.silence?.()
        c.silence=null
        negotiate(c)
        if (!pc) return fallback(c)
        await pc.setLocalDescription(await pc.createOffer())
        if (c===current && c.pc===pc) send(c,'offer',{type:'offer',sdp:pc.localDescription.sdp})
      } else if (c.accepted && m.type===(c.outbound?'answer':'offer')) {
        // Repeated SDP doubles as a repair for lost trickle ICE messages.
        if (c.setting) return
        if (pc.remoteDescription) {
          if (c.phase==='connected') return
          for (const line of m.detail.sdp.split(/\r?\n/)) {
            if (line.startsWith('a=candidate:')) await pc.addIceCandidate({candidate:line.slice(2),sdpMLineIndex:0}).catch(()=>{})
          }
          return
        }
        c.setting=true
        await pc.setRemoteDescription(m.detail)
        for (const candidate of c.ice.splice(0)) await pc.addIceCandidate(candidate).catch(()=>{})
        if (!c.outbound) {
          await pc.setLocalDescription(await pc.createAnswer())
          if (c===current && c.pc===pc) send(c,'answer',{type:'answer',sdp:pc.localDescription.sdp})
        }
        c.setting=false
      }
    } catch { fallback(c) }
  }
  channel.on('broadcast',{event:'signal'},receive).subscribe()
  const leave=()=>finish(current)
  window.addEventListener('pagehide',leave)
  window.addEventListener('love:call-action',action)
  return {
    setKey(value) {
      key=value
      if (key && current?.phase==='keys') {
        current.key=key
        prepare(current)
      }
    },
    dial(video) {
      if (current || recording.current) return
      current={key,id:crypto.randomUUID(),video,outbound:true,ice:[]}
      prepare(current)
    },
    answer, leave,
    dispose() {
      disposed=true
      leave()
      window.removeEventListener('love:call-action',action)
      window.removeEventListener('pagehide',leave)
      supabase.removeChannel(channel)
    },
  }
}
