/* global sampleRate */
// 160 ms of mono speech per packet, independent of the microphone sample rate.
// Average native samples into each output sample to avoid simple decimation.
class SpeechPackets extends AudioWorkletProcessor {
  constructor() {
    super()
    this.block = new Int16Array(1920)
    this.index = this.clock = this.sum = this.count = 0
  }
  process(inputs) {
    const samples = inputs[0]?.[0]
    if (!samples) return true
    for (const sample of samples) {
      this.sum += sample
      this.count++
      this.clock += 12000
      if (this.clock < sampleRate) continue
      this.clock -= sampleRate
      this.block[this.index++] = Math.round(32767*Math.max(-1,Math.min(1,this.sum/this.count)))
      this.sum = this.count = 0
      if (this.index === this.block.length) {
        this.port.postMessage(this.block.buffer,[this.block.buffer])
        this.block = new Int16Array(1920)
        this.index = 0
      }
    }
    return true // outputs stay silent, so the caller never hears their own microphone
  }
}
registerProcessor('love-speech',SpeechPackets)
