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

/** Playhead over the check window with one tick per frame, at the moment it arrived. */
export default function ScanTimeline({ status, frames, run }: Props) {
  const state = status?.state ?? 'ready'
  const windowMs = (status?.seconds ?? 5) * 1000
  return (
    <div className={`timeline timeline--${state}`}>
      <div className="timeline__track">
        {status && (
          <motion.div
            key={run}
            className="timeline__playhead"
            initial={{ x: '-100%' }}
            animate={{ x: '0%' }}
            transition={{ duration: status.seconds, ease: 'linear' }}
          />
        )}
        {frames.map((f, i) => (
          <motion.span
            key={`${run}-${i}`}
            className={f.match ? 'timeline__tick' : 'timeline__tick timeline__tick--miss'}
            style={{ left: `${Math.min(f.t / windowMs, 1) * 100}%` }}
            initial={{ scaleY: 0 }}
            animate={{ scaleY: 1 }}
            transition={{ duration: 0.18, ease: 'easeOut' }}
            title={f.face ? `similarity ${f.similarity}` : 'no face'}
          />
        ))}
      </div>
      <div className="timeline__labels">
        <span className="timeline__label">{status ? LABEL[status.state] : 'Ready'}</span>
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
