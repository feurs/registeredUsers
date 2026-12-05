import { useEffect, useRef } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import './CameraFrame.css'

export type CamMode = 'card' | 'face'

type Props = {
  /** The laptop camera's stream (the same one the robot reads cards and faces from). */
  stream: MediaStream | null
  /** What the camera is for right now; null hides it. */
  mode: CamMode | null
  /** The card was read, or the face saved / checked: a check mark, then the frame flies up and fades. */
  success: boolean
  label: string
  /** Face: 0..1, drawn as a ring around the picture (saving the face, or the steps of the head-turn check). */
  progress?: number
  /** Face check: the way the guest should turn now (an arrow next to the label). */
  turn?: 'left' | 'right' | 'none'
}

const RING = 2 * Math.PI * 48 // circumference of the progress ring (r = 48 in a 100x100 box)

/**
 * Live camera view while the robot needs the camera: a square box for the room card's QR code,
 * a round one with a progress ring for the face. Mirrored like a selfie (the robot still reads the
 * raw frames). Nothing is recorded.
 */
export default function CameraFrame({ stream, mode, success, label, progress = 0, turn = 'none' }: Props) {
  return (
    <div className="camframe-wrap">
      <AnimatePresence mode="wait">
        {mode && (
          <motion.div
            key={mode}
            className={`camframe camframe--${mode}${success ? ' camframe--ok' : ''}`}
            initial={{ opacity: 0, y: 80, scale: 0.82, filter: 'blur(14px)' }}
            animate={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }}
            exit={{
              opacity: 0,
              y: -90,
              scale: 0.6,
              filter: 'blur(16px)',
              transition: { duration: 0.42, ease: [0.4, 0, 1, 1] },
            }}
            transition={{ type: 'spring', stiffness: 170, damping: 20, mass: 0.9 }}
            aria-hidden="true"
          >
            <div className="camframe__ring" />
            <div className="camframe__inner">
              <Video stream={stream} />
              {mode === 'card' && (
                <>
                  <div className="camframe__scan" />
                  {['tl', 'tr', 'bl', 'br'].map((c) => (
                    <span key={c} className={`camframe__corner camframe__corner--${c}`} />
                  ))}
                </>
              )}
              <AnimatePresence>
                {success && (
                  <motion.div
                    className="camframe__ok"
                    initial={{ opacity: 0, scale: 0.6 }}
                    animate={{ opacity: 1, scale: 1 }}
                    transition={{ type: 'spring', stiffness: 260, damping: 18 }}
                  >
                    <svg viewBox="0 0 52 52">
                      <motion.path
                        d="M14 27l8 8 16-17"
                        initial={{ pathLength: 0 }}
                        animate={{ pathLength: 1 }}
                        transition={{ duration: 0.35, delay: 0.1, ease: 'easeOut' }}
                      />
                    </svg>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
            {mode === 'face' && (
              <svg className="camframe__progress" viewBox="0 0 100 100">
                <circle className="camframe__track" cx="50" cy="50" r="48" />
                <motion.circle
                  className="camframe__arc"
                  cx="50"
                  cy="50"
                  r="48"
                  strokeDasharray={RING}
                  initial={false}
                  animate={{ strokeDashoffset: RING * (1 - (success ? 1 : Math.max(0, Math.min(1, progress)))) }}
                  transition={{ type: 'spring', stiffness: 90, damping: 18 }}
                  transform="rotate(-90 50 50)"
                />
              </svg>
            )}
            <motion.p
              key={label}
              className="camframe__label"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: success && mode === 'card' ? 0 : 1, y: 0 }}
              transition={{ delay: 0.1 }}
            >
              {mode === 'card' ? (
                <QrIcon />
              ) : turn !== 'none' ? (
                <ArrowIcon left={turn === 'left'} />
              ) : null}{' '}
              {label}
            </motion.p>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

function Video({ stream }: { stream: MediaStream | null }) {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const video = ref.current
    if (!video || !stream) return
    video.srcObject = stream
    video.play().catch(() => {})
    return () => {
      video.srcObject = null
    }
  }, [stream])
  return <video ref={ref} className="camframe__video" autoPlay playsInline muted />
}

function QrIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 14h2v2h-2zM14 18h2v2h-2zM18 18h2v2h-2zM16 16h2v2h-2z" />
    </svg>
  )
}

function ArrowIcon({ left }: { left: boolean }) {
  return (
    <svg
      className={`camframe__arrow${left ? ' camframe__arrow--left' : ''}`}
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M4 12h15m-6-6 6 6-6 6" />
    </svg>
  )
}
