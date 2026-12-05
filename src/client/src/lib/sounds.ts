import { audioContext } from './audio'

/**
 * The robot's sounds:
 *   listen  finish_speech.mp3 (1.5 s): the robot has finished talking, the guest may speak now
 *   turn    turning_head.mp3 (2 s): during each head turn of the liveness check
 *   error   error.mp3 (1.5 s): verification failed, card not valid, booking not found, technical error
 *   qr      synthesised in the browser (~0.8 s, synthwave arpeggio over a slap bass): room card read
 * Files are in public/sounds/ and decoded once (preloadSounds). While a sound plays, the
 * microphone ignores everything (`micMutedBySound`), so the robot never takes it for the guest.
 */
export type Cue = 'listen' | 'turn' | 'error' | 'qr'

const FILES: Record<'listen' | 'turn' | 'error', string> = {
  listen: '/sounds/finish_speech.mp3',
  turn: '/sounds/turning_head.mp3',
  error: '/sounds/error.mp3',
}
const buffers: Partial<Record<keyof typeof FILES, AudioBuffer>> = {}
let loading: Promise<void> | null = null

/** Fetch and decode the sound files once (call early, e.g. when the robot screen opens). */
export function preloadSounds(): Promise<void> {
  loading ??= Promise.all(
    (Object.keys(FILES) as (keyof typeof FILES)[]).map(async (k) => {
      try {
        const res = await fetch(FILES[k])
        buffers[k] = await audioContext().decodeAudioData(await res.arrayBuffer())
      } catch {
        // missing or undecodable: that cue stays silent
      }
    }),
  ).then(() => undefined)
  return loading
}

let muteUntil = 0
export const micMutedBySound = () => performance.now() < muteUntil

const midi = (n: number) => 440 * Math.pow(2, (n - 69) / 12)

function tapeCurve(drive = 2.2) {
  const n = 2048
  const curve = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1
    curve[i] = Math.tanh(drive * x) / Math.tanh(drive)
  }
  return curve
}

/** Bus: soft tape saturation -> warm low-pass -> glue compressor -> speakers. */
function bus(ac: AudioContext, level = 0.5) {
  const input = ac.createGain()
  const shaper = ac.createWaveShaper()
  shaper.curve = tapeCurve()
  shaper.oversample = '2x'
  const warm = ac.createBiquadFilter()
  warm.type = 'lowpass'
  warm.frequency.value = 7000
  const glue = ac.createDynamicsCompressor()
  glue.threshold.value = -14
  glue.ratio.value = 3
  const out = ac.createGain()
  out.gain.value = level
  input.connect(shaper).connect(warm).connect(glue).connect(out).connect(ac.destination)
  return input
}

type SynthOpts = { type?: OscillatorType; detune?: number; cutoff?: number; q?: number; gain?: number }

/** Two detuned oscillators through a resonant low-pass with an opening envelope. */
function synth(ac: AudioContext, dest: AudioNode, t: number, note: number, dur: number, o: SynthOpts = {}) {
  const { type = 'sawtooth', detune = 9, cutoff = 2600, q = 7, gain = 0.16 } = o
  const filter = ac.createBiquadFilter()
  filter.type = 'lowpass'
  filter.Q.value = q
  filter.frequency.setValueAtTime(cutoff * 0.35, t)
  filter.frequency.exponentialRampToValueAtTime(cutoff * 1.8, t + 0.03)
  filter.frequency.exponentialRampToValueAtTime(cutoff * 0.5, t + dur)
  const amp = ac.createGain()
  amp.gain.setValueAtTime(0.0001, t)
  amp.gain.exponentialRampToValueAtTime(gain, t + 0.008)
  amp.gain.exponentialRampToValueAtTime(0.0001, t + dur)
  filter.connect(amp).connect(dest)
  for (const d of [-detune, detune]) {
    const osc = ac.createOscillator()
    osc.type = type
    osc.frequency.value = midi(note)
    osc.detune.value = d
    osc.connect(filter)
    osc.start(t)
    osc.stop(t + dur + 0.05)
  }
}

/** Slap bass: a square + sine sub with a snappy filter pluck and a thumb click. */
function slap(ac: AudioContext, dest: AudioNode, t: number, note: number, dur = 0.2, gain = 0.32) {
  const filter = ac.createBiquadFilter()
  filter.type = 'lowpass'
  filter.Q.value = 9
  filter.frequency.setValueAtTime(3200, t)
  filter.frequency.exponentialRampToValueAtTime(260, t + 0.13)
  const amp = ac.createGain()
  amp.gain.setValueAtTime(gain, t)
  amp.gain.exponentialRampToValueAtTime(0.0001, t + dur)
  filter.connect(amp).connect(dest)
  for (const [type, mult, g] of [
    ['square', 1, 0.6],
    ['sine', 0.5, 1],
  ] as const) {
    const osc = ac.createOscillator()
    osc.type = type
    osc.frequency.value = midi(note) * mult
    const og = ac.createGain()
    og.gain.value = g
    osc.connect(og).connect(filter)
    osc.start(t)
    osc.stop(t + dur + 0.05)
  }
  noise(ac, dest, t, 0.012, 2500, 0.25) // the thumb hitting the string
}

function noise(ac: AudioContext, dest: AudioNode, t: number, dur: number, highpass: number, gain: number) {
  const len = Math.ceil(ac.sampleRate * dur)
  const buf = ac.createBuffer(1, len, ac.sampleRate)
  const data = buf.getChannelData(0)
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1
  const src = ac.createBufferSource()
  src.buffer = buf
  const hp = ac.createBiquadFilter()
  hp.type = 'highpass'
  hp.frequency.value = highpass
  const amp = ac.createGain()
  amp.gain.setValueAtTime(gain, t)
  amp.gain.exponentialRampToValueAtTime(0.0001, t + dur)
  src.connect(hp).connect(amp).connect(dest)
  src.start(t)
}

/** Plays a cue; returns its length in ms. Silent (0) when audio is not unlocked or the file is not loaded. */
export function playCue(cue: Cue): number {
  const ac = audioContext()
  if (ac.state !== 'running') return 0
  const t = ac.currentTime + 0.02
  let length: number
  if (cue === 'qr') {
    // Room card read: A minor add9 arpeggio over a slap, a hat tick on each note.
    const out = bus(ac, 0.45)
    slap(ac, out, t, 33, 0.25)
    ;[69, 72, 76, 81, 83].forEach((n, i) => {
      synth(ac, out, t + i * 0.085, n, 0.22, { cutoff: 2800 + i * 300 })
      noise(ac, out, t + i * 0.085, 0.03, 7500, 0.05)
    })
    length = 0.8
  } else {
    const buffer = buffers[cue]
    if (!buffer) {
      preloadSounds()
      return 0
    }
    const src = ac.createBufferSource()
    src.buffer = buffer
    const gain = ac.createGain()
    gain.gain.value = 0.8
    src.connect(gain).connect(ac.destination)
    src.start(t)
    length = buffer.duration
  }
  muteUntil = Math.max(muteUntil, performance.now() + length * 1000 + 150) // never shorten a longer cue's mute
  return Math.round(length * 1000)
}
