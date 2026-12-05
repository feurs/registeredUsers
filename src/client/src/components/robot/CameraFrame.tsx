import { useEffect, useRef } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import './CameraFrame.css'

type Props = {
  /** The laptop camera's stream (the same one the robot reads cards from). */
  stream: MediaStream | null
  show: boolean
  /** The card was read: a check mark, then the frame flies up to the face and fades. */
  success: boolean
  label: string
}

/**
 * Live camera view while the robot asks for the room card: the guest sees where to hold the
 * QR code. Mirrored like a selfie (the robot still reads the raw frames). Nothing is recorded.
 */
export default function CameraFrame({ stream, show, success, label }: Props) {
  return (
    <div className="camframe-wrap">
    <AnimatePresence>
      {show && (
        <motion.div
          key="camframe"
          className={`camframe${success ? ' camframe--ok' : ''}`}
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
            <div className="camframe__scan" />
            {['tl', 'tr', 'bl', 'br'].map((c) => (
              <span key={c} className={`camframe__corner camframe__corner--${c}`} />
            ))}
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
          <motion.p
            className="camframe__label"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: success ? 0 : 1, y: 0 }}
            transition={{ delay: 0.25 }}
          >
            <QrIcon /> {label}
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
