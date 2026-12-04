import { useCallback, useEffect, useRef, useState } from 'react'

/** Speech needs to stay this far above the room's noise floor (RMS ratio). */
const SPEECH_OVER_FLOOR = 3
const MIN_SPEECH_RMS = 0.012
/** Voice must last this long to count as speech, and stay quiet this long to end it. */
const SPEECH_ON_MS = 150
const SPEECH_OFF_MS = 500
/** UI updates per second; the analyser itself runs every animation frame. */
const UI_FPS = 15

/**
 * Always-on microphone level and a simple voice-activity flag.
 * Audio stays in the browser: nothing is recorded, stored or sent. Speech-to-text comes later.
 *
 * Browsers start audio only after a tap on the page, so `needsTap` asks the page to show a
 * "tap to start" screen and call `resume()` from the tap.
 */
export function useMicLevel() {
  const [level, setLevel] = useState(0) // 0..1, for the robot's "ears"
  const [speaking, setSpeaking] = useState(false)
  const [active, setActive] = useState(false)
  const [needsTap, setNeedsTap] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [device, setDevice] = useState('') // microphone name, for the debug view
  const ctx = useRef<AudioContext | null>(null)
  const stream = useRef<MediaStream | null>(null)
  const raf = useRef(0)
  const mounted = useRef(true)

  const stop = useCallback(() => {
    cancelAnimationFrame(raf.current)
    stream.current?.getTracks().forEach((t) => t.stop())
    ctx.current?.close().catch(() => {})
    stream.current = null
    ctx.current = null
    setActive(false)
    setLevel(0)
    setSpeaking(false)
  }, [])

  const start = useCallback(async () => {
    if (ctx.current) return
    try {
      const s = await openLaptopMic()
      if (!mounted.current) return s.getTracks().forEach((t) => t.stop())
      setDevice(s.getAudioTracks()[0]?.label ?? '')
      const ac = new AudioContext()
      const analyser = ac.createAnalyser()
      analyser.fftSize = 1024
      ac.createMediaStreamSource(s).connect(analyser)
      stream.current = s
      ctx.current = ac
      setActive(true)
      setError(null)
      setNeedsTap(ac.state !== 'running')
      ac.onstatechange = () => setNeedsTap(ac.state !== 'running')

      const buf = new Float32Array(analyser.fftSize)
      let floor = 0.01 // slowly follows the quiet level of the room
      let smooth = 0
      let voiced = false
      let changedAt = performance.now()
      let lastUi = 0
      const tick = (now: number) => {
        analyser.getFloatTimeDomainData(buf)
        let sum = 0
        for (const v of buf) sum += v * v
        const rms = Math.sqrt(sum / buf.length)
        smooth = smooth * 0.7 + rms * 0.3
        // Rise slowly, fall fast: speech pauses keep the floor low.
        floor = smooth < floor ? floor * 0.95 + smooth * 0.05 : floor * 0.999 + smooth * 0.001
        const loud = smooth > Math.max(MIN_SPEECH_RMS, floor * SPEECH_OVER_FLOOR)
        if (loud === voiced) changedAt = now
        else if (now - changedAt > (loud ? SPEECH_ON_MS : SPEECH_OFF_MS)) {
          voiced = loud
          changedAt = now
          setSpeaking(loud)
        }
        if (now - lastUi > 1000 / UI_FPS) {
          lastUi = now
          setLevel(Math.min(1, smooth * 12))
        }
        raf.current = requestAnimationFrame(tick)
      }
      raf.current = requestAnimationFrame(tick)
    } catch (e) {
      setError(`Microphone not available: ${(e as Error).message}`)
    }
  }, [])

  /** Call from a tap: browsers keep audio suspended until the user touches the page. */
  const resume = useCallback(() => ctx.current?.resume().catch(() => {}), [])

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      stop()
    }
  }, [stop])

  return { start, stop, resume, active, level, speaking, needsTap, error, device }
}

const AUDIO = { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
/** The robot stands where the laptop is, so use the laptop's own microphone, not a nearby iPhone (Continuity). */
const BUILT_IN = /built-?in|internal|macbook|integriert|встроен/i
const PHONE = /iphone|ipad|continuity/i

/**
 * Opens the built-in microphone when there is one. Device names are only visible after the
 * first permission, so: open the default, look for a built-in one, switch if the default is another.
 */
async function openLaptopMic(): Promise<MediaStream> {
  const first = await navigator.mediaDevices.getUserMedia({ audio: AUDIO, video: false })
  const current = first.getAudioTracks()[0]?.label ?? ''
  if (BUILT_IN.test(current) && !PHONE.test(current)) return first
  const inputs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput')
  const laptop = inputs.find((d) => BUILT_IN.test(d.label) && !PHONE.test(d.label))
  if (!laptop) return first
  first.getTracks().forEach((t) => t.stop())
  return navigator.mediaDevices.getUserMedia({
    audio: { ...AUDIO, deviceId: { exact: laptop.deviceId } },
    video: false,
  })
}
