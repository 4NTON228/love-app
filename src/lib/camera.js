export const facing = track => track?.getSettings?.().facingMode
export const circleSize = {width:480,height:480,frameRate:{ideal:24}}
export const callSize = {width:{ideal:640},height:{ideal:480}}

// Leave the microphone alone. Prefer a verified in-place switch where
// available, otherwise replace just the camera and retire the previous track.
export async function flipCamera({track,side,size,live,replace}) {
  const target = side === 'environment' ? 'user' : 'environment'
  const constraints = mode => ({...size,facingMode:{exact:mode}})
  if (facing(track) && track.applyConstraints && track.readyState !== 'ended') {
    try {
      await track.applyConstraints(constraints(target))
      if (facing(track) === target) return target
    } catch { /* Many phones bind the track to a single physical camera. */ }
  }
  if (!live() || !replace) throw new Error('Camera unavailable')
  async function open(mode) {
    const stream = await navigator.mediaDevices.getUserMedia({video:constraints(mode),audio:false})
    const next = stream.getVideoTracks()[0]
    if (!next || !live() || (facing(next) && facing(next)!==mode)) {
      stream.getTracks().forEach(t=>t.stop())
      throw new Error('Camera unavailable')
    }
    try {
      next.enabled=track.enabled
      await replace(next)
    } catch (error) {
      next.stop()
      throw error
    }
    track.stop()
    return mode
  }
  try { return await open(target) }
  catch (error) {
    // Some mobile devices require releasing the first lens before opening the second.
    if (!live()) throw error
    if (['NotReadableError','AbortError'].includes(error.name) && track.readyState!=='ended') {
      track.stop()
      try { return await open(target) } catch { /* recover the original lens below */ }
    }
    if (live() && (track.readyState==='ended' || track.muted)) await open(side)
    throw error
  }
}

// Keep the MediaRecorder track set constant, including across camera changes.
export function circleOutput(stream,preview) {
  const canvas=document.createElement('canvas')
  canvas.width=canvas.height=480
  const ctx=canvas.getContext('2d',{alpha:false})
  if (!ctx || !canvas.captureStream) return null
  let output
  try {
    output=canvas.captureStream(24)
    if (!output.getVideoTracks().length) return null
    const recording=new MediaStream([...output.getVideoTracks(),...stream.getAudioTracks()])
    let hasFrame=false
    const draw=()=>{
      const el=preview.current
      if (!el || el.readyState<2 || el.paused) return
      const w=el.videoWidth,h=el.videoHeight,s=Math.min(w,h)
      if (s) {
        ctx.drawImage(el,(w-s)/2,(h-s)/2,s,s,0,0,480,480)
        hasFrame=true
      }
    }
    const timer=setInterval(draw,1000/24)
    return {recording,get hasFrame(){return hasFrame},close(){
      clearInterval(timer)
      output.getTracks().forEach(t=>t.stop())
    }}
  } catch {
    output?.getTracks().forEach(t=>t.stop())
    return null
  }
}

export function dragPosition(start,x,y) {
  const clamp=n=>Math.max(0,Math.min(1,n))
  return {x:clamp((start.left+x-start.x)/Math.max(1,start.width)),
    y:clamp((start.top+y-start.y)/Math.max(1,start.height))}
}
