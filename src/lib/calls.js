import { flipCamera, facing, callSize } from './camera'
import { openSound, ringback } from './callAudio'
import { callNetwork, networkProblem } from './callNetwork'
import { supabase } from './supabase'
import { encryptMessage, decryptMessage } from './crypto'
import { sendPushNotification } from './push'
import { closeAlert, takeAction } from './callAlerts'

const ringMs = 45000
const stop = stream => stream?.getTracks().forEach(t=>t.stop())

export function callSession(uid,pid,recording,render) {
  const channel = supabase.channel('calls-'+[uid,pid].sort().join('-'),{config:{broadcast:{ack:true}}})
  const device = crypto.randomUUID()
  const ended = new Set()
  let current, key, disposed = false
  function display(c,phase) {
    if (c !== current || disposed) return
    c.phase = phase
    const {id,video,connected,local,audio,remote,route}=c
    render({id,phase,video,connected,local,audio,remote,route,side:c.side,switching:c.switching,cameraError:c.cameraError})
  }
  async function send(c,type,detail) {
    const message = {app:'love-call-1',id:c.id,from:uid,to:pid,device,target:c.remoteDevice,
      at:Date.now(),video:c.video,round:c.round||0,type,detail}
    try {
      const payload = {box:await encryptMessage(JSON.stringify(message),c.key || key)}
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
    c.silence?.()
    c.sound?.close().catch(()=>{})
    c.pc?.close()
    stop(c.local)
    stop(c.audio)
    stop(c.remote)
    if (!disposed) render(reason ? {phase:'error',reason,video:c.video} : null)
  }
  function timeout(c,ms,reason,expire=()=>finish(c,reason)) {
    clearTimeout(c.timeout)
    c.timeout = setTimeout(expire,ms)
  }
  // One new ICE generation per call. Messages from the old PC can arrive
  // after restart, so both signaling and all async callbacks check generation.
  function retry(c) {
    if (current!==c || !c.accepted || !c.remoteDevice) return
    if (c.round) {
      return finish(c,c.network.turn ? 'Звук не поступает. Проверьте связь в профиле или смените сеть.' :
        'Не удалось соединиться напрямую. '+networkProblem(c.network.code))
    }
    c.round=1
    clearTimeout(c.disconnect)
    clearInterval(c.sync)
    const previous=c.pc
    c.pc=null
    previous?.close()
    stop(c.audio)
    stop(c.remote)
    c.route=c.audio=c.remote=null
    c.ice=[]
    c.setting=false
    send(c,'restart')
    negotiate(c)
  }
  function negotiate(c) {
    c.accepted=true
    display(c,c.round ? 'reconnecting' : 'connecting')
    let pc
    try {
      pc=new RTCPeerConnection({
        iceServers:c.network.iceServers, bundlePolicy:'max-bundle',
        iceTransportPolicy:c.round && c.network.turn ? 'relay' : 'all',
      })
      c.pc=pc
      c.local.getTracks().forEach(t=>pc.addTrack(t,c.local))
    } catch {
      return finish(c,'Не удалось запустить WebRTC. Проверьте настройки звонков и браузер.')
    }
    const live=()=>c===current && pc===c.pc
    const recover=()=>{ if (live()) retry(c) }
    timeout(c,c.round ? 15000 : 12000,null,recover)
    const repeat=()=>{
      if (!live()) return
      const local=pc.localDescription
      if (local) send(c,local.type,{type:local.type,sdp:local.sdp})
      else if (!c.outbound) send(c,'accept')
    }
    c.sync=setInterval(repeat,1600)
    pc.onicecandidate=e=>{
      if (e.candidate && live()) send(c,'ice',e.candidate.toJSON())
    }
    const checkRoute=async()=>{
      let relay=c.round && c.network.turn
      try {
        if (!relay) {
          const stats=await pc.getStats()
          const transport=Array.from(stats.values()).find(row=>row.type==='transport' && row.selectedCandidatePairId)
          const pair=stats.get(transport?.selectedCandidatePairId)
          const local=stats.get(pair?.localCandidateId), remote=stats.get(pair?.remoteCandidateId)
          if (!local?.candidateType || !remote?.candidateType) return
          relay=local.candidateType==='relay' || remote.candidateType==='relay'
        }
        if (!live() || c.phase!=='connected') return
        c.route=relay ? 'Через сервер' : 'Напрямую'
        display(c,c.phase)
        if (!relay || !c.video) return
        const video=pc.getSenders().find(s=>s.track?.kind==='video')
        const params=video?.getParameters()
        if (!params?.encodings?.length) return
        // Bound video traffic on a metered relay, leaving audio independent.
        for (const layer of params.encodings) layer.maxBitrate=Math.min(layer.maxBitrate ?? Infinity,750000)
        await video.setParameters(params)
      } catch { /* Stats and bitrate control are optional on older browsers. */ }
    }
    const check=()=>{
      if (!live()) return
      const state=pc.connectionState, ice=pc.iceConnectionState
      if (state==='failed' || ice==='failed') return recover()
      const linked=state==='connected' || (!state && ['connected','completed'].includes(ice))
      const track=c.audio?.getAudioTracks()[0]
      // SDP, ICE and an empty remote stream aren't proof of incoming audio.
      if (linked && ice!=='disconnected' && track && !track.muted && track.readyState==='live') {
        clearTimeout(c.timeout)
        clearTimeout(c.disconnect)
        clearInterval(c.sync)
        c.connected ||= Date.now()
        if (c.phase!=='connected') {
          display(c,'connected')
          checkRoute()
        }
      } else if (c.phase==='connected') {
        display(c,'reconnecting')
        c.disconnect=setTimeout(recover,4000)
      }
    }
    pc.ontrack=({track})=>{
      if (!live()) return
      if (track.kind==='audio') {
        c.audio=new MediaStream([track])
        track.onunmute=track.onmute=check
        track.onended=recover
      } else if (c.video) c.remote=new MediaStream([track])
      display(c,c.phase)
      check()
    }
    pc.onconnectionstatechange=check
    pc.oniceconnectionstatechange=check
    if (!c.outbound) return repeat()
    async function offer() {
      const description=await pc.createOffer()
      if (!live()) return
      await pc.setLocalDescription(description)
      repeat()
    }
    offer().catch(recover)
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
      const servers = callNetwork()
      const stream = await media
      if (current!==c) return stop(stream)
      c.local = stream
      c.side = stream.getVideoTracks?.()[0]?.getSettings?.().facingMode || 'user'
      stream.getTracks().forEach(t=>t.onended=event=>{
        if (event?.target?.kind==='video' && c.switching) return
        finish(c,'Камера или микрофон отключены.')
      })
      display(c,'preparing')
      c.network = await servers
      if (current!==c) return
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
  async function flip() {
    const c=current
    const old=c?.local?.getVideoTracks()[0]
    if (!old?.enabled || c.switching || !c.video) return
    c.switching=true
    c.cameraError=null
    display(c,c.phase)
    const live=()=>current===c && !disposed
    try {
      c.side=await flipCamera({track:old,side:c.side,size:callSize,live,replace:async next=>{
        // Recovery can replace the peer connection while the camera opens.
        let pc
        do {
          pc=c.pc
          if (pc) {
            const sender=pc.getSenders().find(s=>s.track===old)
            if (!sender) throw new Error('No video sender')
            await sender.replaceTrack(next)
          }
          if (!live()) throw new Error('Ended')
        } while (pc!==c.pc)
        next.onended=old.onended
        old.onended=null
        c.local=new MediaStream([...c.local.getAudioTracks(),next])
      }})
    } catch {
      c.side=facing(c.local.getVideoTracks()[0]) || c.side
      c.cameraError='Не удалось переключить камеру'
    } finally {
      c.switching=false
      display(c,c.phase)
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
    if (m.type==='accept' && c.phase==='ringing' && (!m.round || m.round===1)) {
      c.round=m.round||0
      c.remoteDevice=m.device
      clearInterval(c.ringing)
      c.silence?.()
      c.silence=null
      return negotiate(c)
    }
    if (!c.accepted || !c.remoteDevice) return
    if (m.type==='relay') return finish(c,'Обновите Love App на обоих устройствах и позвоните снова.')
    if (!['accept','restart','offer','answer','ice'].includes(m.type)) return
    if (m.round===1 && !c.round) retry(c)
    if (current!==c || (m.round||0)!==(c.round||0)) return
    const pc=c.pc
    const live=()=>c===current && c.pc===pc
    try {
      if (m.type==='ice') {
        if (!pc.remoteDescription) {
          if (c.ice.length<128) c.ice.push(m.detail)
        } else await pc.addIceCandidate(m.detail).catch(()=>{})
      } else if (m.type===(c.outbound?'answer':'offer') && m.detail?.type===m.type) {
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
        if (!live()) return
        for (const candidate of c.ice.splice(0)) await pc.addIceCandidate(candidate).catch(()=>{})
        if (!c.outbound && live()) {
          await pc.setLocalDescription(await pc.createAnswer())
          if (live()) send(c,'answer',{type:'answer',sdp:pc.localDescription.sdp})
        }
        if (live()) c.setting=false
      }
    } catch { if (live()) retry(c) }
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
    answer, leave, flip,
    dispose() {
      disposed=true
      leave()
      window.removeEventListener('love:call-action',action)
      window.removeEventListener('pagehide',leave)
      supabase.removeChannel(channel)
    },
  }
}
