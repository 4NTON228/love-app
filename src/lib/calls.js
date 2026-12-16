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

export function callSession(uid,pid,key,recording,render) {
  const channel = supabase.channel('calls-'+[uid,pid].sort().join('-'),{config:{broadcast:{ack:true}}})
  const device = crypto.randomUUID()
  const ended = new Set()
  let current, disposed = false
  function display(c,phase) {
    if (c !== current || disposed) return
    c.phase = phase
    render({...c})
  }
  async function send(c,type,detail) {
    const message = {app:'love-call-1',id:c.id,from:uid,to:pid,device,target:c.remoteDevice,
      at:Date.now(),video:c.video,type,detail}
    try {
      const payload = {box:await encryptMessage(JSON.stringify(message),key)}
      return await channel.send({type:'broadcast',event:'signal',payload}) === 'ok'
    } catch { return false }
  }
  function finish(c,reason,notify=true) {
    if (!c || current!==c) return
    current = null
    if (notify) send(c,'end')
    ended.add(c.id)
    if (ended.size>100) ended.delete(ended.values().next().value)
    closeAlert(c.id)
    clearTimeout(c.timeout)
    clearTimeout(c.disconnect)
    clearInterval(c.ringing)
    c.pc?.close()
    stop(c.local)
    stop(c.remote)
    if (!disposed) render(reason ? {phase:'error',reason} : null)
  }
  function timeout(c,ms,reason) {
    clearTimeout(c.timeout)
    c.timeout = setTimeout(()=>finish(c,reason),ms)
  }
  function peer(c,servers) {
    const pc = new RTCPeerConnection({iceServers:servers})
    c.pc = pc
    c.local.getTracks().forEach(t=>pc.addTrack(t,c.local))
    pc.onicecandidate = e => {
      if (e.candidate && c===current) send(c,'ice',e.candidate.toJSON())
    }
    pc.ontrack = e => {
      if (c!==current) return
      c.remote ||= new MediaStream()
      c.remote.addTrack(e.track)
      display(c,c.phase)
    }
    pc.onconnectionstatechange = () => {
      if (c!==current) return
      if (pc.connectionState==='connected') {
        clearTimeout(c.timeout)
        clearTimeout(c.disconnect)
        c.connected ||= Date.now()
        display(c,'connected')
      } else if (pc.connectionState==='failed') {
        finish(c,'Не удалось соединиться. Попробуйте другую сеть.')
      } else if (pc.connectionState==='disconnected') {
        display(c,'reconnecting')
        clearTimeout(c.disconnect)
        c.disconnect=setTimeout(()=>finish(c,'Соединение прервано.'),12000)
      }
    }
  }
  async function prepare(c) {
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
      peer(c,ice)
      if (c.outbound) {
        display(c,'ringing')
        timeout(c,ringMs,'Нет ответа')
        const expires = Date.now()+ringMs
        const ring = () => send(c,'ring',expires)
        ring()
        c.ringing = setInterval(ring,1800)
        sendPushNotification('Love App · Звонок',{kind:'call',id:c.id,video:c.video,expires},pid)
      } else {
        display(c,'connecting')
        timeout(c,30000,'Не удалось соединиться.')
        if (!await send(c,'accept')) finish(c,'Нет связи с партнёром.')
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
    if (!payload?.box || disposed) return
    let m
    try { m=JSON.parse(await decryptMessage(payload.box,key)) } catch { return }
    if (disposed || m?.app!=='love-call-1' || m.from!==pid || m.to!==uid ||
      !Number.isFinite(m.at) || Math.abs(Date.now()-m.at)>60000 || ended.has(m.id) ||
      (m.target && m.target!==device)) return
    if (m.type==='ring') {
      if (!Number.isFinite(m.detail) || Date.now() >= m.detail || m.detail > Date.now()+60000) return
      if (current?.id===m.id) return
      const next = {id:m.id,video:m.video,remoteDevice:m.device,ice:[]}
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
    if (m.type==='end' || m.type==='busy') return finish(c,m.type==='busy'?'Партнёр занят':null,false)
    const pc=c.pc
    if (!pc || (c.outbound && !c.remoteDevice && m.type==='ice')) return
    try {
      if (m.type==='ice') {
        if (!pc.remoteDescription) c.ice.push(m.detail)
        else await pc.addIceCandidate(m.detail).catch(()=>{})
      } else if (m.type==='accept' && c.phase==='ringing') {
        c.remoteDevice=m.device
        clearInterval(c.ringing)
        display(c,'connecting')
        timeout(c,30000,'Не удалось соединиться.')
        await pc.setLocalDescription(await pc.createOffer())
        if (!await send(c,'offer',pc.localDescription.toJSON())) finish(c,'Нет связи с партнёром.')
      } else if (c.phase==='connecting' && m.type===(c.outbound?'answer':'offer')) {
        await pc.setRemoteDescription(m.detail)
        for (const candidate of c.ice.splice(0)) await pc.addIceCandidate(candidate).catch(()=>{})
        if (!c.outbound) {
          await pc.setLocalDescription(await pc.createAnswer())
          if (!await send(c,'answer',pc.localDescription.toJSON())) finish(c,'Нет связи с партнёром.')
        }
      }
    } catch { finish(c,'Не удалось установить соединение.') }
  }
  channel.on('broadcast',{event:'signal'},receive).subscribe()
  const leave=()=>finish(current)
  window.addEventListener('pagehide',leave)
  window.addEventListener('love:call-action',action)
  return {
    dial(video) {
      if (current || recording.current) return
      current={id:crypto.randomUUID(),video,outbound:true,ice:[]}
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
