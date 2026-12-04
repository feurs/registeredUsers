import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import PageHeader from '../components/PageHeader'
import CameraView, { type ScanState } from '../components/CameraView'
import RoomField from '../components/RoomField'
import ScanTimeline, { type TimedFrame } from '../components/ScanTimeline'
import { useCamera } from '../hooks/useCamera'
import { api, type VerifyStatus } from '../lib/api'
import './Station.css'

/** Pause between frames: about 5 per second, enough for the server's minimum. */
const FRAME_GAP_MS = 150

type Phase =
  | { kind: 'idle' }
  | { kind: 'starting' }
  | { kind: 'running'; status: VerifyStatus }
  | { kind: 'done'; status: VerifyStatus }
  | { kind: 'error'; message: string }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const percent = (r: number) => `${Math.round(r * 100)}%`

function scanState(phase: Phase): ScanState {
  if (phase.kind === 'running') return 'scanning'
  if (phase.kind === 'done') return phase.status.state === 'accepted' ? 'passed' : 'failed'
  return 'idle'
}

export default function Verify() {
  const camera = useCamera({ autoStart: true })
  const [params] = useSearchParams()
  const [room, setRoom] = useState(params.get('room') ?? '')
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  const [frames, setFrames] = useState<TimedFrame[]>([])
  const [run, setRun] = useState(0) // restarts the timeline's playhead
  const left = useRef(false) // stops the frame loop when the page is left

  useEffect(() => {
    left.current = false
    return () => {
      left.current = true
    }
  }, [])

  const start = async (e?: FormEvent) => {
    e?.preventDefault()
    setPhase({ kind: 'starting' })
    setFrames([])
    try {
      const { session, status } = await api.startVerify(room)
      const startedAt = performance.now()
      setRun((n) => n + 1)
      setPhase({ kind: 'running', status })
      const giveUp = startedAt + (status.seconds + 3) * 1000
      while (!left.current) {
        const sent = performance.now()
        if (sent > giveUp) throw new Error('The camera stopped sending frames. Try again.')
        const image = camera.grab()
        if (image) {
          const r = await api.verifyFrame(session, image)
          if (r.frame) {
            const t = performance.now() - startedAt
            setFrames((list) => [...list, { ...r.frame!, t }])
          }
          if (r.status.state !== 'running') return setPhase({ kind: 'done', status: r.status })
          setPhase({ kind: 'running', status: r.status })
        }
        await sleep(Math.max(0, FRAME_GAP_MS - (performance.now() - sent)))
      }
    } catch (err) {
      setPhase({ kind: 'error', message: (err as Error).message })
    }
  }

  const busy = phase.kind === 'running' || phase.kind === 'starting'
  const status = phase.kind === 'running' || phase.kind === 'done' ? phase.status : null

  return (
    <>
      <PageHeader title="Verify" />
      <main className="station">
        <div>
          <CameraView
            videoRef={camera.videoRef}
            active={camera.active}
            error={camera.error}
            state={scanState(phase)}
            seconds={status?.seconds}
          />
          <ScanTimeline status={status} frames={frames} run={run} />
        </div>

        <section className="station__panel">
          {phase.kind === 'running' && (
            <div className="station__form" role="status">
              <p className="station__lead">Keep looking at the camera…</p>
              <p className="meta">
                Hold still for {phase.status.seconds} seconds. Each mark under the camera is one checked frame.
              </p>
            </div>
          )}

          {phase.kind === 'done' && <Result status={phase.status} room={room} onRetry={() => start()} />}

          {(phase.kind === 'idle' || phase.kind === 'starting' || phase.kind === 'error') && (
            <form className="station__form" onSubmit={start}>
              <p className="station__lead">Enter your room number, then look at the camera for a few seconds.</p>
              <RoomField value={room} onChange={setRoom} disabled={busy} />
              <div className="station__actions">
                <button type="submit" className="btn btn--primary btn--large" disabled={!camera.active || !room || busy}>
                  {phase.kind === 'starting' ? 'Starting…' : 'Start face check'}
                </button>
              </div>
              {phase.kind === 'error' && (
                <div className="outcome outcome--err" role="alert">
                  <p>{phase.message}</p>
                </div>
              )}
            </form>
          )}
        </section>
      </main>
    </>
  )
}

function Result({ status, room, onRetry }: { status: VerifyStatus; room: string; onRetry: () => void }) {
  const passed = status.state === 'accepted'
  return (
    <div className={passed ? 'outcome outcome--ok' : 'outcome outcome--err'} role="status">
      <h2 className="outcome__title">{passed ? 'Face check passed' : 'Face check failed'}</h2>
      <p>
        Room {room}: {status.matches} of {status.frames} frames matched ({percent(status.ratio)}).
        {!passed && status.reason && ` ${status.reason}`}
      </p>
      <div className="station__actions">
        {passed ? (
          <Link to="/" className="btn btn--primary btn--large link-btn">
            Done
          </Link>
        ) : (
          <button type="button" className="btn btn--primary btn--large" onClick={onRetry}>
            Try again
          </button>
        )}
        {passed && (
          <button type="button" className="btn btn--large" onClick={onRetry}>
            Check again
          </button>
        )}
      </div>
    </div>
  )
}
