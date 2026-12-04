/** Mono float samples -> 16 kHz 16-bit WAV, base64. Small enough to send, standard for speech models. */
export function toWavBase64(samples: Float32Array, rate: number, target = 16000): string {
  const ratio = rate / target
  const length = Math.floor(samples.length / ratio)
  const pcm = new Int16Array(length)
  for (let i = 0; i < length; i++) {
    // Average the source samples that fall into this output sample (simple low-pass + resample).
    const from = Math.floor(i * ratio)
    const to = Math.min(samples.length, Math.floor((i + 1) * ratio))
    let sum = 0
    for (let j = from; j < to; j++) sum += samples[j]
    const v = Math.max(-1, Math.min(1, sum / Math.max(1, to - from)))
    pcm[i] = v < 0 ? v * 0x8000 : v * 0x7fff
  }
  const buf = new ArrayBuffer(44 + pcm.byteLength)
  const view = new DataView(buf)
  const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)))
  text(0, 'RIFF')
  view.setUint32(4, 36 + pcm.byteLength, true)
  text(8, 'WAVE')
  text(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, target, true)
  view.setUint32(28, target * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  text(36, 'data')
  view.setUint32(40, pcm.byteLength, true)
  new Int16Array(buf, 44).set(pcm)
  const bytes = new Uint8Array(buf)
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}
