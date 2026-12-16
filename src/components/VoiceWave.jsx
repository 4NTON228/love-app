import { useEffect, useRef } from 'react'

const bars = Array.from({length:36},(_,i) => i)

// Open the analyser with the user's gesture. Nothing is routed back to the speakers.
export function openMeter() {
  try {
    const Context = window.AudioContext || window.webkitAudioContext
    const context = new Context()
    context.resume().catch(() => {})
    return context
  } catch { return null }
}

export function LiveWave({job}) {
  const meter = useRef(null)
  useEffect(() => {
    const element = meter.current
    if (!job?.context || !job.stream || !element) return
    let mic, frame
    const ctx = job.context
    try {
      mic = ctx.createMediaStreamSource(job.stream)
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 1024
      mic.connect(analyser)
      const values = new Uint8Array(analyser.fftSize)
      const levels = bars.map(() => .08)
      let last = 0
      const draw = now => {
        frame = requestAnimationFrame(draw)
        if (now-last < 50 || ctx.state !== 'running') return
        last = now
        analyser.getByteTimeDomainData(values)
        let power = 0
        for (const value of values) power += ((value-128)/128)**2
        const level = Math.min(1,.08+5*Math.sqrt(power/values.length))
        levels.push(level)
        levels.shift()
        element.dataset.live = 'true'
        levels.forEach((v,i) => { element.children[i].style.transform = 'scaleY('+v+')' })
      }
      frame = requestAnimationFrame(draw)
    } catch { mic?.disconnect() }
    return () => { cancelAnimationFrame(frame); mic?.disconnect() }
  },[job])
  return <div ref={meter} className="live-wave" aria-hidden="true">{bars.map(i => <i key={i} style={{animationDelay:-i*.13+'s'}}/>)}</div>
}

// Keep native seeking and accessibility while filling the bars with playback progress.
export function PlaybackWave({audio,playing,length,pos}) {
  const wave = useRef(null)
  useEffect(() => {
    if (!playing) return
    let frame
    function update() {
      if (!audio.current || !wave.current) return
      const ratio = Math.min(1,audio.current.currentTime/(length || 1))
      wave.current.style.setProperty('--played',(ratio*100)+'%')
      frame = requestAnimationFrame(update)
    }
    update()
    return () => cancelAnimationFrame(frame)
  }, [audio,playing,length])
  return <div ref={wave} className={'voice-wave'+(playing?' playing':'')} style={{'--played':(pos/(length||1)*100)+'%'}}>
    <div aria-hidden="true">{bars.map(i => <i key={i} style={{
      height:Math.round(15+70*Math.abs(Math.sin(i*.68)*Math.cos(i*.39)))+'%', animationDelay:-i*.11+'s'
    }}/>)}</div>
    <input type="range" min="0" max={length || 1} step=".01" aria-label="Перемотка" value={pos}
      onChange={e => { audio.current.currentTime = Number(e.target.value) }}/>
  </div>
}
