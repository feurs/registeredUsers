import { useCallback, useEffect, useRef, useState } from 'react'
import { audioContext } from '../lib/audio'
import { toWavBase64 } from '../lib/wav'
import { micMutedBySound } from '../lib/sounds'
import type { LipCheck } from './useLipMotion'

/** Loud this long = the guest started talking (the 0.4 s before it are kept too). */
const SPEECH_ON_MS = 150
const PREROLL_S = 0.4
/** Shorter than this much voice = a cough or a knock, not speech: dropped (callers can set it per step). */
const MIN_VOICED_MS = 500
/** A voice talking to the robot rises well above the speech threshold at least once; room noise that
 *  only just crosses it (chatter, a fan) does not. Peak must reach this many times the threshold. */
const PEAK_OVER_LIMIT = 1.6
/** Lip check (useLipMotion): recording starts only if the lips moved this recently (the 0.4 s before
 *  the sound are kept anyway), and a clip is kept only if the lips moved for this share of it. */
const LIP_START_MS = 600
const LIP_MIN_SHARE = 0.3
/** No pause for this long = not a guest talking but noise (music, a crowd): dropped. */
const MAX_UTTERANCE_MS = 12000
/** After the robot stops talking, ignore the microphone a little longer (echo of the room). */
const ECHO_GRACE_MS = 500
/** A live microphone always has some noise; this long of exact silence = the stream died. */
const DEAD_MS = 2500
const RESTART_GAP_MS = 5000
/** UI updates per second; the analyser itself runs every animation frame. */
const UI_FPS = 15

// v3: the default dropped from 4 to 3 (it reacted to every noise); a new key so the new default applies.
const SENSITIVITY_KEY = 'robot.mic.sensitivity.v3'
const PAUSE_KEY = 'robot.mic.pause'
const DEVICE_KEY = 'robot.mic.device'
/** Less sensitive by default: a hackathon hall (or hotel lobby) is noisy. */
export const DEFAULT_SENSITIVITY = 3
/** Silence after the guest's last word before the robot takes it as the end of the answer. */
export const DEFAULT_PAUSE_MS = 1300

export type MicDevice = { id: string; label: string }

/**
 * Sensitivity 1 (needs a loud voice) .. 10 (reacts to a whisper). Speech must be above
 * `minRms` and `overFloor` times the room's noise floor.
 */
export function thresholds(sensitivity: number) {
  const k = (Math.min(10, Math.max(1, sensitivity)) - 1) / 9
  return { minRms: 0.03 * Math.pow(0.002 / 0.03, k), overFloor: 4 - 2.4 * k }
}

/** RMS to 0..1 on a dB scale (-60 dB = 0, -10 dB = 1), for meters. */
export const toMeter = (rms: number) => Math.min(1, Math.max(0, (20 * Math.log10(Math.max(rms, 1e-6)) + 60) / 50))

function load(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function save(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    // private mode: the setting just isn't remembered
  }
}

/**
 * Always-on microphone: level meter, voice activity, and the guest's utterances.
 * An utterance starts when the voice gets loud and ends at a pause (`pauseMs`); it is handed
 * to `onUtterance` as a 16 kHz WAV (base64) for speech-to-text, held in memory only.
 *
 * - `ignore`: true while the robot is talking. The robot does not listen to itself
 *   (half duplex, like most kiosks), and the noise floor does not learn its voice.
 * - If the microphone goes silent (stream died, device unplugged), it is reopened.
 * - Microphone choice and sensitivity are remembered in this browser.
 */
type Options = {
  /** True while the robot talks or thinks: no listening, no learning its voice as noise. */
  ignore?: boolean
  /** Least loud voice (ms) in an utterance before it is handed over; shorter = noise, dropped. */
  minVoicedMs?: number
  /** Bind the sound to the face on camera: only speech while these lips move counts. Null = off. */
  lips?: LipCheck | null
  /** Longest pause this step needs (ms): a sentence repeated from memory has pauses. The longer of
   *  this and the pause set in the staff panel counts. */
  minPauseMs?: number
  onUtterance?: (wavBase64: string, ms: number) => void
}

export function useMicLevel({
  ignore = false,
  minVoicedMs = MIN_VOICED_MS,
  lips = null,
  minPauseMs = 0,
  onUtterance,
}: Options = {}) {
  const [level, setLevel] = useState(0) // 0..1 dB meter
  const [threshold, setThreshold] = useState(0) // 0..1 dB meter: speech starts above this
  const [speaking, setSpeaking] = useState(false)
  /** Why the last sound was not handed over (for the staff panel), or '' if it was. */
  const [dropped, setDropped] = useState('')
  const [active, setActive] = useState(false)
  const [needsTap, setNeedsTap] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [device, setDevice] = useState('') // name of the microphone in use
  const [deviceId, setDeviceId] = useState('')
  const [devices, setDevices] = useState<MicDevice[]>([])
  const [sensitivity, setSensitivityState] = useState(() => Number(load(SENSITIVITY_KEY)) || DEFAULT_SENSITIVITY)
  const [pauseMs, setPauseState] = useState(() => Number(load(PAUSE_KEY)) || DEFAULT_PAUSE_MS)

  const stream = useRef<MediaStream | null>(null)
  const source = useRef<MediaStreamAudioSourceNode | null>(null)
  const raf = useRef(0)
  const mounted = useRef(true)
  const ignoreUntil = useRef(0)
  const ignoring = useRef(ignore)
  const sens = useRef(sensitivity)
  const pause = useRef(pauseMs)
  const processor = useRef<ScriptProcessorNode | null>(null)
  const openTicket = useRef(0)
  const utterance = useRef(onUtterance)
  utterance.current = onUtterance
  const minVoiced = useRef(minVoicedMs)
  minVoiced.current = minVoicedMs
  const lipCheck = useRef(lips)
  lipCheck.current = lips
  const minPause = useRef(minPauseMs)
  minPause.current = minPauseMs
  const lastRestart = useRef(0)
  const restartRef = useRef<() => void>(() => {})

  useEffect(() => {
    ignoring.current = ignore
    if (!ignore) ignoreUntil.current = performance.now() + ECHO_GRACE_MS
  }, [ignore])

  const disconnect = useCallback(() => {
    cancelAnimationFrame(raf.current)
    source.current?.disconnect()
    if (processor.current) {
      processor.current.onaudioprocess = null
      processor.current.disconnect()
      processor.current = null
    }
    stream.current?.getTracks().forEach((t) => {
      t.onended = null
      t.stop()
    })
    source.current = null
    stream.current = null
  }, [])

  const stop = useCallback(() => {
    disconnect()
    setActive(false)
    setLevel(0)
    setSpeaking(false)
  }, [disconnect])

  const listDevices = useCallback(async () => {
    const inputs = (await navigator.mediaDevices.enumerateDevices()).filter(
      (d) => d.kind === 'audioinput' && d.deviceId !== 'default' && d.deviceId !== 'communications',
    )
    setDevices(inputs.map((d) => ({ id: d.deviceId, label: d.label || 'Microphone' })))
  }, [])

  const open = useCallback(
    async (preferId?: string) => {
      disconnect()
      // Only the latest call may finish: React (dev mode) mounts twice, which opened two pipelines.
      const ticket = ++openTicket.current
      try {
        const s = await openMic(preferId ?? load(DEVICE_KEY) ?? undefined)
        if (!mounted.current || ticket !== openTicket.current) return s.getTracks().forEach((t) => t.stop())
        disconnect()
        const track = s.getAudioTracks()[0]
        setDevice(track?.label ?? '')
        setDeviceId(track?.getSettings().deviceId ?? '')
        if (track) track.onended = () => restartRef.current() // unplugged or taken by the system
        listDevices().catch(() => {})

        const ac = audioContext()
        const analyser = ac.createAnalyser()
        analyser.fftSize = 1024
        const src = ac.createMediaStreamSource(s)
        src.connect(analyser)
        // Raw samples for utterances. ScriptProcessor is old but works in every browser,
        // Safari included; it must be connected to the output to run, so through a muted gain.
        const proc = ac.createScriptProcessor(4096, 1, 1)
        const mute = ac.createGain()
        mute.gain.value = 0
        src.connect(proc)
        proc.connect(mute)
        mute.connect(ac.destination)
        processor.current = proc
        const prerollChunks = Math.ceil((PREROLL_S * ac.sampleRate) / 4096)
        let preroll: Float32Array[] = []
        let recorded: Float32Array[] = []
        let capturing = false
        proc.onaudioprocess = (e) => {
          const chunk = new Float32Array(e.inputBuffer.getChannelData(0))
          if (capturing) recorded.push(chunk)
          else {
            preroll.push(chunk)
            if (preroll.length > prerollChunks) preroll = preroll.slice(-prerollChunks)
          }
        }
        stream.current = s
        source.current = src
        setActive(true)
        setError(null)
        setNeedsTap(ac.state !== 'running')
        ac.onstatechange = () => setNeedsTap(ac.state !== 'running')

        const buf = new Float32Array(analyser.fftSize)
        let floor = 0.005 // slowly follows the quiet level of the room
        let smooth = 0
        let limitNow = 0 // the current speech threshold
        let loudSince: number | null = null
        let lastLoud = 0
        let capStart = 0
        let voicedMs = 0
        let peak = 0 // loudest moment of this utterance
        let capLimit = 0 // the speech threshold when it started
        let prev = performance.now()
        const begin = (now: number) => {
          capturing = true
          recorded = [...preroll]
          capStart = lastLoud = now
          voicedMs = SPEECH_ON_MS
          peak = smooth
          capLimit = limitNow
          setSpeaking(true)
        }
        const end = (keep: boolean) => {
          capturing = false
          setSpeaking(false)
          const chunks = recorded
          recorded = []
          if (!keep) return
          if (voicedMs < minVoiced.current) return setDropped(`too short (${Math.round(voicedMs)} ms of voice)`)
          if (peak < capLimit * PEAK_OVER_LIMIT) return setDropped('too quiet (no clear voice)')
          const lc = lipCheck.current
          if (lc) {
            // The sound must come from the face on camera: lips moving for enough of the clip.
            const share = lc.share(capStart - PREROLL_S * 1000, lastLoud) ?? 0
            if (share < LIP_MIN_SHARE) return setDropped(`lips still (${Math.round(share * 100)}% of the time)`)
          }
          setDropped('')
          const total = new Float32Array(chunks.reduce((n, c) => n + c.length, 0))
          let at = 0
          for (const c of chunks) {
            total.set(c, at)
            at += c.length
          }
          utterance.current?.(toWavBase64(total, ac.sampleRate), Math.round((total.length / ac.sampleRate) * 1000))
        }
        let deadSince: number | null = null
        let lastUi = 0
        const tick = (now: number) => {
          analyser.getFloatTimeDomainData(buf)
          let sum = 0
          for (const v of buf) sum += v * v
          const rms = Math.sqrt(sum / buf.length)
          smooth = smooth * 0.7 + rms * 0.3

          // Watchdog: exact digital silence for a while means the stream is dead, not a quiet room.
          if (ac.state === 'running' && rms < 1e-7) {
            deadSince ??= now
            if (now - deadSince > DEAD_MS && now - lastRestart.current > RESTART_GAP_MS) {
              lastRestart.current = now
              restartRef.current()
              return
            }
          } else deadSince = null

          const deaf = ignoring.current || now < ignoreUntil.current || micMutedBySound()
          const { minRms, overFloor } = thresholds(sens.current)
          if (!deaf) {
            // Rise slowly, fall fast: speech pauses keep the floor low.
            floor = smooth < floor ? floor * 0.95 + smooth * 0.05 : floor * 0.999 + smooth * 0.001
          }
          const limit = Math.max(minRms, floor * overFloor)
          limitNow = limit
          const loud = !deaf && smooth > limit
          const dt = now - prev
          prev = now
          if (deaf) {
            // The robot started talking: whatever was being recorded is dropped.
            if (capturing) end(false)
            loudSince = null
          } else if (!capturing) {
            if (loud) {
              loudSince ??= now
              // With the lip check, sound alone does not start a recording: the lips must move too.
              const lipsOk = !lipCheck.current || lipCheck.current.recent(LIP_START_MS)
              if (now - loudSince > SPEECH_ON_MS && lipsOk) begin(now)
            } else loudSince = null
          } else {
            if (loud) {
              lastLoud = now
              voicedMs += dt
            }
            peak = Math.max(peak, smooth)
            // The guest paused long enough: the answer is complete.
            if (now - lastLoud > Math.max(pause.current, minPause.current)) end(true)
            else if (now - capStart > MAX_UTTERANCE_MS) end(false)
          }
          if (now - lastUi > 1000 / UI_FPS) {
            lastUi = now
            setLevel(toMeter(smooth))
            setThreshold(toMeter(limit))
          }
          raf.current = requestAnimationFrame(tick)
        }
        raf.current = requestAnimationFrame(tick)
      } catch (e) {
        setActive(false)
        setError(`Microphone not available: ${(e as Error).message}`)
      }
    },
    [disconnect, listDevices],
  )

  restartRef.current = () => {
    if (mounted.current) open(deviceId || undefined)
  }

  const start = useCallback(() => {
    if (!stream.current && openTicket.current === 0) open()
  }, [open])

  /** Use another microphone (remembered in this browser). */
  const choose = useCallback(
    (id: string) => {
      save(DEVICE_KEY, id)
      open(id)
    },
    [open],
  )

  const setSensitivity = useCallback((value: number) => {
    sens.current = value
    setSensitivityState(value)
    save(SENSITIVITY_KEY, String(value))
  }, [])

  /** Silence (ms) after the last word before the answer counts as complete. */
  const setPauseMs = useCallback((value: number) => {
    pause.current = value
    setPauseState(value)
    save(PAUSE_KEY, String(value))
  }, [])

  // A microphone plugged in or out: refresh the list.
  useEffect(() => {
    const onChange = () => listDevices().catch(() => {})
    navigator.mediaDevices?.addEventListener('devicechange', onChange)
    return () => navigator.mediaDevices?.removeEventListener('devicechange', onChange)
  }, [listDevices])

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      stop()
    }
  }, [stop])

  return {
    start,
    stop,
    active,
    level,
    threshold,
    speaking,
    dropped,
    needsTap,
    error,
    device,
    deviceId,
    devices,
    choose,
    sensitivity,
    setSensitivity,
    pauseMs,
    setPauseMs,
  }
}

// Echo cancellation off: with it on, the robot's own voice made some browsers turn the input
// down and keep it down. The robot does not listen while it talks (see `ignore`) instead.
const AUDIO = { echoCancellation: false, noiseSuppression: true, autoGainControl: true }
const BUILT_IN = /built-?in|internal|macbook|integriert|встроен/i
/** Never picked automatically: a nearby iPhone (Continuity) or a virtual device from a meeting app. */
const PHONE = /iphone|ipad|continuity/i
const VIRTUAL = /virtual|zoom|teams|blackhole|soundflower|loopback|aggregate|krisp|camo/i

/**
 * Which microphone the robot listens with:
 * 1. `?mic=<part of the name>` in the URL, e.g. `/?mic=rode`;
 * 2. a plugged-in microphone (USB, headset), because someone connected it on purpose;
 * 3. the laptop's built-in microphone.
 */
function chooseMic(inputs: MediaDeviceInfo[]): MediaDeviceInfo | undefined {
  // Chrome lists "default" and "communications" as aliases of real devices: skip them.
  const real = inputs.filter((d) => d.deviceId !== 'default' && d.deviceId !== 'communications')
  const asked = new URLSearchParams(window.location.search).get('mic')?.trim().toLowerCase()
  if (asked) {
    const match = real.find((d) => d.label.toLowerCase().includes(asked))
    if (match) return match
  }
  const usable = real.filter((d) => !PHONE.test(d.label) && !VIRTUAL.test(d.label))
  return usable.find((d) => !BUILT_IN.test(d.label)) ?? usable.find((d) => BUILT_IN.test(d.label))
}

/**
 * Opens the chosen microphone (from the settings panel), else the one `chooseMic` prefers.
 * Device names are only visible after the first permission, so: open the default microphone,
 * list the devices, and switch if another one is preferred.
 */
async function openMic(preferId?: string): Promise<MediaStream> {
  const asked = new URLSearchParams(window.location.search).has('mic')
  if (preferId && !asked) {
    try {
      return await navigator.mediaDevices.getUserMedia({ audio: { ...AUDIO, deviceId: { exact: preferId } } })
    } catch {
      // That microphone is gone: fall back to the automatic choice.
    }
  }
  const first = await navigator.mediaDevices.getUserMedia({ audio: AUDIO, video: false })
  const inputs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput')
  const wanted = chooseMic(inputs)
  if (!wanted || wanted.deviceId === first.getAudioTracks()[0]?.getSettings().deviceId) return first
  first.getTracks().forEach((t) => t.stop())
  return navigator.mediaDevices.getUserMedia({
    audio: { ...AUDIO, deviceId: { exact: wanted.deviceId } },
    video: false,
  })
}
