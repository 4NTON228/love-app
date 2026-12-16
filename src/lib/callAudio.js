// Create and resume under the actual dial/accept gesture, before permission prompts.
export function openSound() {
  try {
    const Context = window.AudioContext || window.webkitAudioContext
    const ctx = new Context({latencyHint:'interactive'})
    ctx.resume().catch(()=>{})
    return ctx
  } catch { return null }
}

export function ringback(ctx) {
  if (!ctx) return
  const volume = ctx.createGain()
  volume.connect(ctx.destination)
  function pulse() {
    if (ctx.state!=='running') return
    const osc=ctx.createOscillator(), envelope=ctx.createGain(), now=ctx.currentTime
    osc.frequency.value=425
    envelope.gain.setValueAtTime(0,now)
    envelope.gain.linearRampToValueAtTime(.085,now+.03)
    envelope.gain.setValueAtTime(.085,now+.93)
    envelope.gain.linearRampToValueAtTime(0,now+1)
    osc.connect(envelope).connect(volume)
    osc.start(now)
    osc.stop(now+1)
  }
  pulse()
  const timer=setInterval(pulse,4000)
  return ()=>{clearInterval(timer);volume.disconnect()}
}
