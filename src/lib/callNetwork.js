import { supabase } from './supabase'
import { openSound } from './callAudio'

export async function callNetwork() {
  const iceServers=[{urls:['stun:stun.l.google.com:19302','stun:stun.cloudflare.com:3478']}]
  try {
    const {data:{session}}=await supabase.auth.getSession()
    const result=await fetch('/api/call-ice',{method:'POST',cache:'no-store',
      headers:{Authorization:'Bearer '+session.access_token},signal:AbortSignal.timeout(8000)})
    const data=await result.json()
    if (result.ok) {
      for (const entry of data.iceServers) {
        if (entry.username && entry.credential && [].concat(entry.urls).some(u=>/^turns?:/.test(u))) iceServers.push(entry)
      }
    }
    return {iceServers,turn:iceServers.length>1,code:data.code}
  } catch { return {iceServers,turn:false,code:'unavailable'} }
}

export function networkProblem(code) {
  if (code==='pair_required') return 'Проверьте вход в аккаунт и подключение пары.'
  if (code==='provider_failed') return 'Сервис TURN не выдал временный доступ.'
  if (code==='unavailable') return 'Не удалось получить настройки сервера звонков.'
  return 'Сервер TURN не настроен. Доступны только прямые звонки.'
}

// Send a synthetic tone through two relay-only peers on this device. The
// oscillator never feeds the speaker directly. Require decoded, non-silent
// samples at the other end before reporting success.
export async function testCallRoute(signal) {
  const ctx=openSound()
  const peers=[]
  let timer,abort,monitor,tone,source,playback
  try {
    const config=await callNetwork()
    if (signal.aborted) return
    if (!config.turn) return networkProblem(config.code)
    if (ctx?.state!=='running') return 'Не удалось включить звук. Откройте приложение и повторите проверку.'
    return await new Promise((resolve,reject)=>{
      abort=()=>resolve()
      signal.addEventListener('abort',abort,{once:true})
      timer=setTimeout(()=>reject(new Error('timeout')),15000)
      const make=()=>{
        const pc=new RTCPeerConnection({iceServers:config.iceServers.slice(1),iceTransportPolicy:'relay'})
        peers.push(pc)
        return pc
      }
      const a=make(), b=make()
      const queue=new Map([[a,[]],[b,[]]])
      for (const [from,to] of [[a,b],[b,a]]) {
        from.onicecandidate=({candidate})=>{
          if (!candidate) return
          if (!to.remoteDescription) queue.get(to).push(candidate)
          else to.addIceCandidate(candidate).catch(()=>{})
        }
      }
      const apply=async(from,to)=>{
        await to.setRemoteDescription(from.localDescription)
        for (const candidate of queue.get(to).splice(0)) await to.addIceCandidate(candidate).catch(()=>{})
      }
      source=ctx.createMediaStreamDestination()
      tone=ctx.createOscillator()
      tone.frequency.value=440
      const gain=ctx.createGain()
      gain.gain.value=.1
      tone.connect(gain).connect(source)
      tone.start()
      a.addTrack(source.stream.getAudioTracks()[0],source.stream)
      b.ontrack=({track})=>{
        if (signal.aborted || track.kind!=='audio') return
        const input=ctx.createMediaStreamSource(new MediaStream([track]))
        const analyser=ctx.createAnalyser()
        const volume=ctx.createGain()
        volume.gain.value=0
        input.connect(analyser).connect(volume).connect(ctx.destination)
        const samples=new Float32Array(analyser.fftSize)
        monitor=setInterval(()=>{
          analyser.getFloatTimeDomainData(samples)
          if (!samples.some(x=>Math.abs(x)>.01)) return
          clearInterval(monitor)
          clearTimeout(timer)
          volume.gain.linearRampToValueAtTime(1,ctx.currentTime+.04)
          volume.gain.setValueAtTime(1,ctx.currentTime+.45)
          volume.gain.linearRampToValueAtTime(0,ctx.currentTime+.52)
          playback=setTimeout(()=>resolve('Звук прошёл через TURN. Если гудка не было, проверьте громкость и наушники.'),620)
        },80)
      }
      async function link() {
        await a.setLocalDescription(await a.createOffer())
        await apply(a,b)
        await b.setLocalDescription(await b.createAnswer())
        await apply(b,a)
      }
      link().catch(reject)
    })
  } catch {
    return 'Не удалось получить звук через TURN. Проверьте сервер или смените сеть.'
  } finally {
    clearTimeout(timer)
    clearTimeout(playback)
    clearInterval(monitor)
    if (abort) signal.removeEventListener('abort',abort)
    peers.forEach(pc=>{pc.ontrack=null;pc.close()})
    tone?.stop()
    source?.stream.getTracks().forEach(t=>t.stop())
    ctx?.close().catch(()=>{})
  }
}
