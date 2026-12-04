import { useEffect, useRef } from 'react'
import { AnimatePresence, motion } from 'motion/react'

type Props = {
  stream: MediaStream | null
  mode: 'card' | 'face'
  /** Face: 0..1 while the face holds still; at 1 the robot takes the template. */
  progress?: number
  /** Short hint under the frame ("A little closer, please"). */
  hint?: string
  /** Success: green frame and a check mark. */
  passed?: boolean
  /** Brief white flash when the face is taken. */
  flash?: number
}

const RING = 2 * Math.PI * 47 // circumference of the progress ring (r = 47 in a 100x100 box)

/**
 * The camera, shown to the guest only while the robot needs it (card, then face).
 * The picture is mirrored like a mirror; frames are read from a separate hidden video.
 */
export default function Viewfinder({ stream, mode, progress = 0, hint, passed = false, flash = 0 }: Props) {
  const video = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    if (video.current) video.current.srcObject = stream
  }, [stream])

  return (
    <motion.figure
      className={`finder finder--${mode}${passed ? ' finder--passed' : ''}`}
      initial={{ opacity: 0, scale: 0.9 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.94 }}
      transition={{ type: 'spring', stiffness: 220, damping: 24 }}
    >
      <div className="finder__frame">
        <video ref={video} autoPlay playsInline muted />

        {mode === 'card' && !passed && <span className="finder__scanline" aria-hidden="true" />}

        <svg className="finder__overlay" viewBox="0 0 100 100" aria-hidden="true">
          {mode === 'card' ? (
            <motion.path
              className="finder__corners"
              d="M10 28V14a4 4 0 0 1 4-4h14M72 10h14a4 4 0 0 1 4 4v14M90 72v14a4 4 0 0 1-4 4H72M28 90H14a4 4 0 0 1-4-4V72"
              animate={passed ? { scale: 0.9 } : { scale: [1, 0.96, 1] }}
              transition={passed ? { type: 'spring', stiffness: 300 } : { duration: 1.8, repeat: Infinity }}
              style={{ transformOrigin: '50px 50px' }}
            />
          ) : (
            <>
              <circle className="finder__track" cx="50" cy="50" r="47" />
              <motion.circle
                className="finder__ring"
                cx="50"
                cy="50"
                r="47"
                strokeDasharray={RING}
                initial={false}
                animate={{ strokeDashoffset: RING * (1 - (passed ? 1 : progress)) }}
                transition={{ type: 'spring', stiffness: 90, damping: 18 }}
                transform="rotate(-90 50 50)"
              />
            </>
          )}
        </svg>

        <AnimatePresence>
          {flash > 0 && (
            <motion.span
              key={flash}
              className="finder__flash"
              initial={{ opacity: 0.9 }}
              animate={{ opacity: 0 }}
              transition={{ duration: 0.6 }}
            />
          )}
        </AnimatePresence>

        <AnimatePresence>
          {passed && (
            <motion.span
              className="finder__check"
              initial={{ scale: 0.4, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ type: 'spring', stiffness: 320, damping: 18 }}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <motion.path
                  d="M5 12.5l4.5 4.5L19 7.5"
                  initial={{ pathLength: 0 }}
                  animate={{ pathLength: 1 }}
                  transition={{ delay: 0.1, duration: 0.4 }}
                />
              </svg>
            </motion.span>
          )}
        </AnimatePresence>
      </div>
      <AnimatePresence mode="wait">
        {hint && (
          <motion.figcaption
            key={hint}
            className="finder__hint"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.18 }}
          >
            {hint}
          </motion.figcaption>
        )}
      </AnimatePresence>
    </motion.figure>
  )
}
