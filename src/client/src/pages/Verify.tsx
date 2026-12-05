import { useEffect, useRef, useState } from 'react'
import { motion } from 'motion/react'
import { Link } from 'react-router'
import PageHeader from '../components/PageHeader'
import CameraView, { type ScanState } from '../components/CameraView'
import ScanTimeline, { type TimedFrame } from '../components/ScanTimeline'
import { useCamera } from '../hooks/useCamera'
import { api, type Pose, type VerifyStatus } from '../lib/api'
import './Station.css'

/** Pause between card scans (~4 per second) and between face frames (~5 per second). */
const CARD_GAP_MS = 250
const FRAME_GAP_MS = 150
/** How long the "card accepted" animation shows before the face step. */
const CARD_OK_MS = 1300

type Phase =
  | { kind: 'card' } // step 1: looking for a room card
  | { kind: 'cardOk'; room: string; then: Phase } // brief success animation, then `then`
  | { kind: 'enroll'; room: string; session: string; busy: boolean; error?: string } // first visit
  | { kind: 'ready'; room: string; session: string; status: VerifyStatus } // card accepted, face check next
  | { kind: 'running'; room: string; status: VerifyStatus }
  | { kind: 'done'; room: string; status: VerifyStatus }
  | { kind: 'enrolled'; room: string }
  | { kind: 'error'; message: string }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const percent = (r: number) => `${Math.round(r * 100)}%`

function scanState(phase: Phase): ScanState {
  if (phase.kind === 'running') return 'scanning'
  if (phase.kind === 'enrolled' || phase.kind === 'cardOk') return 'passed'
  if (phase.kind === 'done') return phase.status.state === 'accepted' ? 'passed' : 'failed'
  return 'idle'
}

export default function Verify() {
  const camera = useCamera({ autoStart: true })
  const [phase, setPhase] = useState<Phase>({ kind: 'card' })
  const [cardNotice, setCardNotice] = useState<string | null>(null)
  const [frames, setFrames] = useState<TimedFrame[]>([])
  const [run, setRun] = useState(0) // restarts the timeline's playhead
  const left = useRef(false) // stops loops when the page is left

  useEffect(() => {
    left.current = false
    return () => {
      left.current = true
    }
  }, [])

  // Step 1: scan frames for a room card until a valid one shows up.
  const { grab } = camera
  useEffect(() => {
    if (phase.kind !== 'card' || !camera.active) return
    let cancelled = false
    ;(async () => {
      while (!cancelled) {
        const started = performance.now()
        const image = grab()
        if (image) {
          try {
            const r = await api.scanCard(image)
            if (cancelled) return
            if (r.found && r.valid && (r.next === 'no_face' || r.next === 'registered')) {
              setCardNotice('No consent for face registration on this card. Please see reception.')
            } else if (r.found && r.valid && r.next === 'locked') {
              setCardNotice('Too many failed checks for this guest. Please see reception.')
            } else if (r.found && r.valid) {
              setCardNotice(null)
              setFrames([])
              const then: Phase =
                r.next === 'enroll'
                  ? { kind: 'enroll', room: r.room, session: r.session, busy: false }
                  : { kind: 'ready', room: r.room, session: r.session, status: r.status }
              setPhase({ kind: 'cardOk', room: r.room, then })
              return
            }
            if (r.found && !r.valid) setCardNotice(r.reason)
          } catch (e) {
            setCardNotice((e as Error).message)
          }
        }
        await sleep(Math.max(0, CARD_GAP_MS - (performance.now() - started)))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [phase.kind, camera.active, grab])

  // Hold the success animation for a moment, then move on to the face step.
  useEffect(() => {
    if (phase.kind !== 'cardOk') return
    const id = setTimeout(() => setPhase(phase.then), CARD_OK_MS)
    return () => clearTimeout(id)
  }, [phase])

  const restart = () => {
    setCardNotice(null)
    setFrames([])
    setPhase({ kind: 'card' })
  }

  // Step 2a, first visit: save the face.
  const enroll = async () => {
    if (phase.kind !== 'enroll') return
    const image = grab()
    if (!image) return
    setPhase({ ...phase, busy: true, error: undefined })
    try {
      const r = await api.enroll(phase.session, image)
      setPhase({ kind: 'enrolled', room: r.room })
    } catch (e) {
      setPhase({ ...phase, busy: false, error: (e as Error).message })
    }
  }

  // Step 2b: 5 s face check against the saved template.
  const startFaceCheck = async () => {
    if (phase.kind !== 'ready') return
    const { room, session, status } = phase
    setFrames([])
    setRun((n) => n + 1)
    setPhase({ kind: 'running', room, status })
    const startedAt = performance.now()
    const giveUp = startedAt + (status.seconds + 3) * 1000
    try {
      while (!left.current) {
        const sent = performance.now()
        if (sent > giveUp) throw new Error('The camera stopped sending frames. Try again.')
        const image = grab()
        if (image) {
          const r = await api.verifyFrame(session, image)
          if (r.frame) {
            const t = performance.now() - startedAt
            setFrames((list) => [...list, { ...r.frame!, t }])
          }
          if (r.status.state !== 'running') return setPhase({ kind: 'done', room, status: r.status })
          setPhase({ kind: 'running', room, status: r.status })
        }
        await sleep(Math.max(0, FRAME_GAP_MS - (performance.now() - sent)))
      }
    } catch (e) {
      setPhase({ kind: 'error', message: (e as Error).message })
    }
  }

  const status = phase.kind === 'ready' || phase.kind === 'running' || phase.kind === 'done' ? phase.status : null
  const showTimeline = phase.kind === 'ready' || phase.kind === 'running' || phase.kind === 'done'

  return (
    <>
      <PageHeader title="Verify" />
      <main className="station">
        <div>
          <CameraView
            videoRef={camera.videoRef}
            active={camera.active}
            error={camera.error}
            guide={phase.kind === 'card' || phase.kind === 'cardOk' ? 'card' : 'face'}
            state={scanState(phase)}
            seconds={status?.seconds}
            progress={phase.kind === 'running' ? phase.status.step / phase.status.steps.length : undefined}
            direction={phase.kind === 'running' ? turnOf(phase.status) : null}
          />
          {showTimeline && <ScanTimeline status={phase.kind === 'ready' ? null : status} frames={frames} run={run} />}
        </div>

        <section className="station__panel">
          <Steps phase={phase} />

          {phase.kind === 'card' && (
            <div className="station__form" role="status">
              <p className="station__lead">Hold your room card up to the camera.</p>
              <p className="meta">Put the QR code inside the frame. You get the card at reception.</p>
              {cardNotice && (
                <div className="outcome outcome--err" role="alert">
                  <p>{cardNotice}</p>
                </div>
              )}
            </div>
          )}

          {phase.kind === 'cardOk' && (
            <div className="station__form" role="status">
              <p className="station__lead">
                <span className="ok">Card accepted.</span> Room {phase.room}.
              </p>
            </div>
          )}

          {phase.kind === 'enroll' && (
            <div className="outcome">
              <h2 className="outcome__title">Welcome, room {phase.room}</h2>
              <p>
                This is your first visit. I'll save your face so that next time your card and your face open the door.
                Only a template of 128 numbers is kept, in memory, and it is deleted at checkout.
              </p>
              {phase.error && <p className="err">{phase.error}</p>}
              <div className="station__actions">
                <button type="button" className="btn btn--primary btn--large" onClick={enroll} disabled={phase.busy || !camera.active}>
                  {phase.busy ? 'Saving…' : 'Save my face'}
                </button>
                <button type="button" className="btn btn--large" onClick={restart} disabled={phase.busy}>
                  Cancel
                </button>
              </div>
            </div>
          )}

          {phase.kind === 'ready' && (
            <div className="station__form">
              <p className="station__lead">Card for room {phase.room} accepted. Lower the card and look at the camera.</p>
              <p className="meta">
                I'll ask you to turn your head once each way. A photo or a screen can't do that, so it shows you're
                really here.
              </p>
              <div className="station__actions">
                <button type="button" className="btn btn--primary btn--large" onClick={startFaceCheck} disabled={!camera.active}>
                  Start face check
                </button>
              </div>
            </div>
          )}

          {phase.kind === 'running' && <Challenge status={phase.status} latest={frames[frames.length - 1]} />}

          {phase.kind === 'done' && <Result room={phase.room} status={phase.status} onRetry={restart} />}

          {phase.kind === 'enrolled' && (
            <div className="outcome outcome--ok" role="status">
              <h2 className="outcome__title">Room {phase.room} is unlocked</h2>
              <p>Your face is saved. Next time, show your card and look at the camera.</p>
              <div className="station__actions">
                <Link to="/" className="btn btn--primary btn--large link-btn">
                  Done
                </Link>
              </div>
            </div>
          )}

          {phase.kind === 'error' && (
            <div className="outcome outcome--err" role="alert">
              <p>{phase.message}</p>
              <div className="station__actions">
                <button type="button" className="btn btn--primary btn--large" onClick={restart}>
                  Start again
                </button>
              </div>
            </div>
          )}
        </section>
      </main>
    </>
  )
}

/** Two-step progress: the card, then the face. */
function Steps({ phase }: { phase: Phase }) {
  const cardDone = phase.kind !== 'card'
  const faceDone = phase.kind === 'enrolled' || (phase.kind === 'done' && phase.status.state === 'accepted')
  const faceFailed = phase.kind === 'done' && phase.status.state === 'rejected'
  const step = (label: string, n: number, done: boolean, current: boolean, failed = false) => (
    <li className={`steps__item${done ? ' steps__item--done' : ''}${current ? ' steps__item--current' : ''}${failed ? ' steps__item--failed' : ''}`}>
      <span className="steps__n">{done ? '✓' : failed ? '✕' : n}</span>
      {label}
    </li>
  )
  return (
    <ol className="steps" aria-label="Steps">
      {step('Room card', 1, cardDone, !cardDone)}
      {step('Face', 2, faceDone, cardDone && !faceDone && !faceFailed, faceFailed)}
    </ol>
  )
}

function Result({ room, status, onRetry }: { room: string; status: VerifyStatus; onRetry: () => void }) {
  const passed = status.state === 'accepted'
  return (
    <div className={passed ? 'outcome outcome--ok' : 'outcome outcome--err'} role="status">
      <h2 className="outcome__title">
        {passed ? `Room ${room} is unlocked` : status.liveness === false ? 'Liveness check failed' : 'Face check failed'}
      </h2>
      <p>
        {status.liveness ? 'Head turns done. ' : ''}
        {status.matches} of {status.frames} straight-ahead frames matched your face ({percent(status.ratio)}).
        {!passed && status.reason && ` ${status.reason}`}
      </p>
      <div className="station__actions">
        {passed ? (
          <Link to="/" className="btn btn--primary btn--large link-btn">
            Done
          </Link>
        ) : (
          <button type="button" className="btn btn--primary btn--large" onClick={onRetry}>
            Scan card again
          </button>
        )}
      </div>
    </div>
  )
}

const STEP_LABEL: Record<Pose, string> = { straight: 'Straight', left: 'Left', right: 'Right', between: '', none: '' }

function turnOf(status: VerifyStatus): 'left' | 'right' | null {
  const pose = status.steps[status.step]
  return pose === 'left' || pose === 'right' ? pose : null
}

function instruction(status: VerifyStatus): string {
  const pose = status.steps[status.step]
  if (pose === 'left' || pose === 'right') return `Slowly turn your head to your ${pose}`
  return status.step === 0 ? 'Look straight at the camera' : 'Now look straight at the camera again'
}

/** Current liveness instruction plus the whole challenge as a row of steps. */
function Challenge({ status, latest }: { status: VerifyStatus; latest?: TimedFrame }) {
  return (
    <div className="station__form" role="status" aria-live="polite">
      <p className="station__lead challenge__now">{instruction(status)}</p>
      <ol className="challenge" aria-label="Liveness steps">
        {status.steps.map((pose, i) => (
          <li
            key={i}
            className={i < status.step ? 'challenge__step challenge__step--done' : i === status.step ? 'challenge__step challenge__step--current' : 'challenge__step'}
          >
            {i < status.step ? '✓ ' : ''}
            {STEP_LABEL[pose]}
          </li>
        ))}
      </ol>
      <TurnMeter status={status} latest={latest} />
      <p className="meta">
        The order of left and right is random each time. Time limit {status.seconds} seconds.
      </p>
    </div>
  )
}

const METER_RANGE = 0.6 // head turn shown from -0.6 to +0.6

/** Live head turn relative to the guest's own straight-ahead position. Mirrored like the
 *  camera preview: turning to your left moves the dot left. The target zone lights up. */
function TurnMeter({ status, latest }: { status: VerifyStatus; latest?: TimedFrame }) {
  const expected = status.steps[status.step]
  const turn = latest?.yaw == null ? null : latest.yaw - (status.baseline ?? 0)
  const clamp = (v: number) => Math.max(-METER_RANGE, Math.min(METER_RANGE, v))
  const pct = (v: number) => 50 - (clamp(v) / METER_RANGE) * 50
  const zone = 50 - (status.turn_needed / METER_RANGE) * 50 // width of each outer zone, in %
  const zoneClass = (side: 'left' | 'right') =>
    [
      'meter__zone',
      `meter__zone--${side}`,
      expected === side && 'meter__zone--target',
      expected === side && latest?.pose === side && 'meter__zone--reached',
    ]
      .filter(Boolean)
      .join(' ')
  return (
    <div className="meter" aria-hidden="true">
      <div className="meter__track">
        <div className={zoneClass('left')} style={{ width: `${zone}%` }} />
        <div className={zoneClass('right')} style={{ width: `${zone}%` }} />
        <div className="meter__center" />
        <motion.div
          className="meter__dot"
          animate={{ left: `${pct(turn ?? 0)}%`, opacity: turn === null ? 0.3 : 1 }}
          transition={{ type: 'spring', stiffness: 300, damping: 30 }}
        />
      </div>
      <div className="meter__labels">
        <span>Your left</span>
        <span>Your right</span>
      </div>
    </div>
  )
}
