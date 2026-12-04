import { useCallback, useEffect, useRef, useState } from 'react'
import PageHeader from '../components/PageHeader'
import CaptureLog, { type Capture } from '../components/CaptureLog'
import { useCamera } from '../hooks/useCamera'
import { api, type Health } from '../lib/api'
import './Verify.css'

const DEFAULT_PROMPT = 'Describe what you see in one or two sentences.'
const MODELS = [
  { id: 'apertus-v1-5-8b', label: 'Apertus v1.5 8B (fast)' },
  { id: 'apertus-v1-5-70b', label: 'Apertus v1.5 70B (slow)' },
]
const INTERVALS = [
  { ms: 0, label: 'As fast as possible' },
  { ms: 2000, label: 'Every 2 s' },
  { ms: 5000, label: 'Every 5 s' },
]
const MAX_CAPTURES = 30

type HealthState = { state: 'checking' } | { state: 'ready'; info: Health } | { state: 'error'; message: string }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export default function Verify() {
  const camera = useCamera()
  const [health, setHealth] = useState<HealthState>({ state: 'checking' })
  const [prompt, setPrompt] = useState(DEFAULT_PROMPT)
  const [sendApertus, setSendApertus] = useState(true)
  const [compare, setCompare] = useState(true)
  const [model, setModel] = useState(MODELS[0].id)
  const [intervalMs, setIntervalMs] = useState(2000)
  const [live, setLive] = useState(false)
  const [busy, setBusy] = useState(false)
  const [captures, setCaptures] = useState<Capture[]>([])

  // Refs let the live loop read the latest values without restarting.
  const settings = useRef({ prompt, sendApertus, compare, model, intervalMs })
  useEffect(() => {
    settings.current = { prompt, sendApertus, compare, model, intervalMs }
  })
  const faceReady = useRef(false)
  const busyRef = useRef(false)
  const lastFeature = useRef<number[] | null | undefined>(undefined) // undefined until the first capture
  const nextId = useRef(0)

  const checkHealth = useCallback(async () => {
    try {
      const info = await api.health()
      faceReady.current = true
      setHealth({ state: 'ready', info })
    } catch (e) {
      faceReady.current = false
      setHealth({ state: 'error', message: (e as Error).message })
    }
  }, [])

  useEffect(() => {
    checkHealth()
  }, [checkHealth])

  const capture = useCallback(async () => {
    if (busyRef.current) return
    const image = camera.grab()
    if (!image) return
    busyRef.current = true
    setBusy(true)
    const s = settings.current
    try {
      if (!faceReady.current) await checkHealth()
      const failed = (e: Error) => ({ error: e.message })
      const [description, face] = await Promise.all([
        s.sendApertus ? api.describe(image, s.prompt, s.model).catch(failed) : null,
        faceReady.current ? api.embed(image).catch(failed) : null,
      ])
      const entry: Capture = {
        id: nextId.current++,
        time: new Date().toLocaleTimeString(),
        image,
        description,
        face,
        previousFeature: s.compare ? lastFeature.current : undefined,
      }
      lastFeature.current = face && 'feature' in face ? face.feature : null
      setCaptures((list) => [entry, ...list].slice(0, MAX_CAPTURES))
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }, [camera.grab, checkHealth])

  useEffect(() => {
    if (!live) return
    let cancelled = false
    ;(async () => {
      while (!cancelled) {
        const started = Date.now()
        await capture()
        await sleep(Math.max(0, settings.current.intervalMs - (Date.now() - started)))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [live, capture])

  const toggleCamera = () => {
    if (camera.active) {
      setLive(false)
      camera.stop()
    } else camera.start()
  }

  const badge = !camera.active
    ? 'Camera off'
    : live
      ? sendApertus
        ? 'Live: sending frames to Apertus'
        : 'Live: local only'
      : 'Camera on, nothing sent'

  return (
    <>
      <PageHeader title="Verify" />
      <main className="verify">
        <section>
          <p className="verify__status">
            {health.state === 'checking' && 'Face service: checking…'}
            {health.state === 'ready' && (
              <>
                Face service: <b className="ok">ready</b> ({health.info.face.recognizer}, OpenCV {health.info.face.opencv})
                {!health.info.apertus && <span className="err">. Apertus is not configured.</span>}
              </>
            )}
            {health.state === 'error' && (
              <>
                Face service: <span className="err">{health.message}</span>
              </>
            )}
          </p>

          <div className="verify__frame">
            <video ref={camera.videoRef} autoPlay playsInline muted />
            <span className={live ? 'verify__badge verify__badge--live' : 'verify__badge'}>{badge}</span>
          </div>
          {camera.error && <p className="err">{camera.error}</p>}

          <div className="verify__controls">
            <label className="field">
              Prompt
              <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} disabled={!sendApertus} rows={2} />
            </label>
            <div className="verify__row">
              <label className="check">
                <input type="checkbox" checked={sendApertus} onChange={(e) => setSendApertus(e.target.checked)} />
                Send frames to Apertus
              </label>
              <label className="check">
                <input type="checkbox" checked={compare} onChange={(e) => setCompare(e.target.checked)} />
                Compare with previous frame
              </label>
            </div>
            <div className="verify__row">
              <label className="field">
                Model
                <select value={model} onChange={(e) => setModel(e.target.value)} disabled={!sendApertus}>
                  {MODELS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                Live interval
                <select value={intervalMs} onChange={(e) => setIntervalMs(Number(e.target.value))}>
                  {INTERVALS.map((i) => (
                    <option key={i.ms} value={i.ms}>
                      {i.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="verify__row">
              <button type="button" className="btn" onClick={toggleCamera}>
                {camera.active ? 'Stop camera' : 'Start camera'}
              </button>
              <button type="button" className="btn btn--primary" onClick={capture} disabled={!camera.active || live || busy}>
                Capture frame
              </button>
              <button type="button" className="btn" onClick={() => setLive(!live)} disabled={!camera.active} aria-pressed={live}>
                {live ? 'Stop live' : 'Start live'}
              </button>
            </div>
          </div>
        </section>

        <section aria-label="Captured frames">
          <CaptureLog captures={captures} />
        </section>
      </main>
    </>
  )
}
