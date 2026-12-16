import worklet from './speech.worklet.js?raw'

// Fallback for an accepted call only. The transport encrypts the whole packet
// with the pinned pair key. No files, database rows or offline message queue.
export async function createRelay(ctx,stream,send,alive) {
  if (!ctx?.audioWorklet) throw new Error('AudioWorklet unavailable')
  const url=URL.createObjectURL(new Blob([worklet],{type:'text/javascript'}))
  try { await ctx.audioWorklet.addModule(url) }
  finally { URL.revokeObjectURL(url) }
  if (!alive()) return
  const mic = stream.getAudioTracks()[0]
  const camera = stream.getVideoTracks()[0]
  const source = ctx.createMediaStreamSource(stream)
  const processor = new AudioWorkletNode(ctx,'love-speech')
  const output = ctx.createGain()
  output.connect(ctx.destination)
  const video = document.createElement('video')
  const canvas = document.createElement('canvas')
  const painter = canvas.getContext('2d',{alpha:false})
  if (camera) {
    video.muted = video.playsInline = true
    video.srcObject = stream
    video.play().catch(()=>{})
  }
  let seq=0, inflight=0, lastFrame=0, received=0, next=0, lastSent=0
  let image, frame, closed=false
  function picture() {
    if (!camera?.enabled) return null
    // Prefer the visible preview: mobile Safari may suspend an offscreen video.
    const preview=document.querySelector('.call-screen .self-view')
    const source=preview?.srcObject===stream && preview.readyState>=2 ? preview : video
    if (!source.videoWidth || !source.videoHeight || source.readyState<2 || !painter) return
    const now = performance.now()
    if (now-lastFrame<290) return
    lastFrame = now
    const scale = Math.min(1,256/Math.max(source.videoWidth,source.videoHeight))
    canvas.width = Math.round(source.videoWidth*scale)
    canvas.height = Math.round(source.videoHeight*scale)
    painter.drawImage(source,0,0,canvas.width,canvas.height)
    const jpeg = canvas.toDataURL('image/jpeg',.45)
    if (jpeg.length<24000) return jpeg
  }
  function transmit(buffer) {
    if (closed || !alive() || inflight>=4) return
    const audio = buffer && mic.enabled ? btoa(String.fromCharCode(...new Uint8Array(buffer))) : null
    let jpeg
    try { jpeg = picture() } catch { /* continue with speech */ }
    lastSent = performance.now()
    inflight++
    send({seq:++seq,audio,jpeg}).finally(()=>inflight--)
  }
  processor.port.onmessage = e => transmit(e.data)
  source.connect(processor)
  processor.connect(ctx.destination)
  // Some devices stop delivering microphone callbacks while muted.
  const muted = setInterval(()=>{
    if (!mic.enabled && performance.now()-lastSent>200) transmit(null)
  },250)
  return {
    attach(el) {
      image=el
      if (image && frame) image.src=frame
    },
    receive(packet) {
      if (closed || !Number.isSafeInteger(packet?.seq) || packet.seq<=received) return false
      received=packet.seq
      if (packet.jpeg===null) {
        frame=null
        image?.removeAttribute('src')
      } else if (typeof packet.jpeg==='string' && packet.jpeg.length<24000 && packet.jpeg.startsWith('data:image/jpeg;base64,')) {
        frame=packet.jpeg
        if (image) image.src=frame
      }
      if (!packet.audio) return true
      if (typeof packet.audio!=='string' || packet.audio.length!==5120) return false
      const samples=new Int16Array(Uint8Array.from(atob(packet.audio),c=>c.charCodeAt(0)).buffer)
      const buffer=ctx.createBuffer(1,samples.length,12000)
      const channel=buffer.getChannelData(0)
      for (let i=0;i<samples.length;i++) channel[i]=samples[i]/32768
      if (next-ctx.currentTime>.45) return true
      const player=ctx.createBufferSource()
      player.buffer=buffer
      player.connect(output)
      if (next<ctx.currentTime+.005) next=ctx.currentTime+.085
      player.start(next)
      next+=buffer.duration
      return true
    },
    close() {
      closed=true
      clearInterval(muted)
      processor.port.close()
      source.disconnect()
      processor.disconnect()
      output.disconnect()
      video.srcObject=null
      image=null
      frame=null
    },
  }
}
