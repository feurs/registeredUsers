import { useEffect } from 'react'
import { motion, useSpring, useTransform } from 'motion/react'
import type { VerifyFrame, VerifyStatus } from '../lib/api'
import './ScanTimeline.css'

/** A checked frame plus when it came back, in ms since the check started. */
export type TimedFrame = VerifyFrame & { t: number }

type Props = {
  /** null before the first check: the empty track stays in place so nothing shifts when a check starts. */
  status: VerifyStatus | null
  frames: TimedFrame[]
  /** Changes on every new check, restarting the playhead. */
  run: number
}

const LABEL = { running: 'Checking your face', accepted: 'Face check passed', rejected: 'Face check failed' }

/** Playhead with one tick per frame, at the moment it arrived.
 *  While running, the bar spans the time limit. When the check ends (usually well before
 *  the limit), the bar fills and the ticks spread out over the time it actually took.
 *  Green / red: straight-ahead frame that matched / did not. Brass: head turned. */
export default function ScanTimeline({ status, frames, run }: Props) {
  const state = status?.state ?? 'ready'
  const running = status?.state === 'running'
  const lastT = frames.length ? frames[frames.length - 1].t : 0
  const windowMs = running || !lastT ? (status?.seconds ?? 5) * 1000 : lastT
  const at = (t: number) => `${Math.min(t / windowMs, 1) * 100}%`
  return (
    <div className={`timeline timeline--${state}`}>
      <div className="timeline__track">
        {status && (
          <motion.div
            key={run}
            className="timeline__playhead"
            initial={{ x: '-100%' }}
            // When done, finish quickly. The target must differ from the running one ('0%'),
            // otherwise Motion keeps the slow running animation instead of starting a new one.
            animate={{ x: running ? '0%' : '-0.01%' }}
            transition={running ? { duration: status.seconds, ease: 'linear' } : { duration: 0.5, ease: 'easeOut' }}
          />
        )}
        {frames.map((f, i) => (
          <motion.span
            key={`${run}-${i}`}
            className={
              f.face && f.pose !== 'straight'
                ? 'timeline__tick timeline__tick--turn'
                : f.match
                  ? 'timeline__tick'
                  : 'timeline__tick timeline__tick--miss'
            }
            initial={{ scaleY: 0, left: at(f.t) }}
            animate={{ scaleY: 1, left: at(f.t) }}
            transition={{ scaleY: { duration: 0.18, ease: 'easeOut' }, left: { duration: 0.5, ease: 'easeOut' } }}
            title={f.face ? `${f.pose}, turn ${f.yaw}, similarity ${f.similarity}` : 'no face'}
          />
        ))}
      </div>
      <div className="timeline__labels">
        <span className="timeline__label">
          {!status ? 'Ready' : status.liveness === false ? 'Liveness check failed' : LABEL[status.state]}
        </span>
        {status && (
          <span>
            <Percent value={status.ratio * 100} /> match
            <span className="meta">, needs {Math.round(status.min_ratio * 100)}%</span>
          </span>
        )}
      </div>
    </div>
  )
}

function Percent({ value }: { value: number }) {
  const spring = useSpring(value, { stiffness: 180, damping: 26 })
  useEffect(() => spring.set(value), [spring, value])
  const text = useTransform(spring, (v) => `${Math.round(v)}%`)
  return <motion.b className="timeline__percent">{text}</motion.b>
}
