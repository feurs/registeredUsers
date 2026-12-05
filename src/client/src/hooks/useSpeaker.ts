import { useCallback, useEffect, useRef, useState } from 'react'
import type { Lang } from '../lib/api'
import { audioContext, unlockAudio } from '../lib/audio'

/** Same limit as the backend (TTS_MAX_CHARS). */
const MAX_CHARS = 400
const CACHE_SIZE = 40

type Options = {
  /** Wait for the current line to finish instead of cutting it off. */ queue?: boolean
  /** Piper speed: 1 normal, below 1 slower (0.5-2, as the backend allows). */ speed?: number
}

/** Long text is cut at the last sentence end that fits. */
function clip(text: string) {
  if (text.length <= MAX_CHARS) return text
  const cut = text.slice(0, MAX_CHARS)
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '))
  return end > 80 ? cut.slice(0, end + 1) : cut
}

/**
 * The robot's voice: text -> local Piper TTS on the backend (/api/tts) -> Web Audio.
 * Synthesis starts as soon as a line is said, in parallel with the previous line playing.
 * Browsers only play sound after a tap on the page, so call `unlock()` from a tap.
 * If the voice is missing or fails, the robot just stays silent; the text is always on screen.
 */
/** The one sound that may play on this page. Anything new stops it first: never two voices at once. */
let playing: AudioBufferSourceNode | null = null

function silence() {
  try {
    playing?.stop()
  } catch {
    // already stopped
  }
  playing = null
}

export function useSpeaker() {
  const [enabled, setEnabled] = useState(true)
  const [speaking, setSpeaking] = useState(false)
  // Lines said but not finished (still being synthesised, or waiting in the queue).
  const [pending, setPending] = useState(0)
  const on = useRef(true)
  const current = useRef<AudioBufferSourceNode | null>(null)
  const chain = useRef<Promise<void>>(Promise.resolve())
  const generation = useRef(0) // bumps on every interrupt; stale lines are dropped
  const cache = useRef(new Map<string, AudioBuffer>())

  const audio = audioContext // shared with the microphone meter, see lib/audio.ts

  const unlock = useCallback(() => unlockAudio(), [])

  const stop = useCallback(() => {
    generation.current++
    chain.current = Promise.resolve()
    if (playing === current.current) silence()
    try {
      current.current?.stop()
    } catch {
      // already stopped
    }
    current.current = null
    setSpeaking(false)
    setPending(0)
  }, [])

  const load = useCallback(async (text: string, lang: Lang, speed = 1): Promise<AudioBuffer | null> => {
    const key = `${lang}|${speed}|${text}`
    const hit = cache.current.get(key)
    if (hit) return hit
    try {
      const res = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, lang, speed }),
      })
      if (!res.ok) return null
      const buffer = await audio().decodeAudioData(await res.arrayBuffer())
      cache.current.set(key, buffer)
      if (cache.current.size > CACHE_SIZE) cache.current.delete(cache.current.keys().next().value!)
      return buffer
    } catch {
      return null
    }
  }, [])

  const play = useCallback(
    (buffer: AudioBuffer, gen: number) =>
      new Promise<void>((resolve) => {
        const ac = audio()
        // Not unlocked yet (no tap): a suspended context would never finish playing.
        if (gen !== generation.current || ac.state !== 'running') return resolve()
        const source = ac.createBufferSource()
        source.buffer = buffer
        source.connect(ac.destination)
        source.onended = () => {
          if (current.current === source) {
            current.current = null
            setSpeaking(false)
          }
          if (playing === source) playing = null
          resolve()
        }
        silence()
        playing = source
        current.current = source
        setSpeaking(true)
        source.start()
      }),
    [],
  )

  /** Say a line. By default it interrupts whatever the robot is saying. */
  const speak = useCallback(
    (text: string, lang: Lang, { queue = false, speed = 1 }: Options = {}) => {
      if (!on.current || !text.trim()) return
      if (!queue) stop()
      const gen = generation.current
      const buffer = load(clip(text), lang, speed) // starts synthesis now
      setPending((n) => n + 1)
      chain.current = chain.current.then(async () => {
        const b = await buffer
        if (b && gen === generation.current) await play(b, gen)
        if (gen === generation.current) setPending((n) => Math.max(0, n - 1))
      })
    },
    [load, play, stop],
  )

  /** Synthesise ahead of time (e.g. the greeting), so the first line plays without delay. */
  const prefetch = useCallback((text: string, lang: Lang) => void load(clip(text), lang), [load])

  const toggle = useCallback(() => {
    on.current = !on.current
    setEnabled(on.current)
    if (!on.current) stop()
  }, [stop])

  useEffect(() => () => stop(), [stop]) // the shared AudioContext stays open

  /** Resolves when everything said so far has been spoken (or cut off). */
  const whenQuiet = useCallback(() => chain.current, [])

  /** True from the moment a line is said until the last queued line has finished. */
  const busy = speaking || pending > 0

  return { speak, stop, unlock, prefetch, whenQuiet, speaking, busy, enabled, toggle }
}
