import { useId, type RefObject } from 'react'
import { motion } from 'motion/react'
import './CameraView.css'

export type ScanState = 'idle' | 'scanning' | 'passed' | 'failed'

type Props = {
  videoRef: RefObject<HTMLVideoElement | null>
  active: boolean
  error: string | null
  /** idle: dashed guide. scanning: the oval draws itself over `seconds`. passed / failed: result. */
  state?: ScanState
  seconds?: number
}

// The SVG shares the camera's 4:3 box, so 400 × 300 units map 1:1 without distortion.
const CX = 200
const CY = 141
const RX = 76
const RY = 93

/** Mirrored camera preview with an oval face guide that doubles as the scan progress. */
export default function CameraView({ videoRef, active, error, state = 'idle', seconds = 5 }: Props) {
  const maskId = `oval-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  const focused = state !== 'idle'

  return (
    <div className={`camera camera--${state}`}>
      <video ref={videoRef} autoPlay playsInline muted />
      {active ? (
        <svg className="camera__overlay" viewBox="0 0 400 300" aria-hidden="true">
          <defs>
            <mask id={maskId}>
              <rect width="400" height="300" fill="white" />
              <ellipse cx={CX} cy={CY} rx={RX} ry={RY} fill="black" />
            </mask>
          </defs>

          {/* Dim everything outside the oval while checking. */}
          <motion.rect
            width="400"
            height="300"
            mask={`url(#${maskId})`}
            className="camera__dim"
            animate={{ opacity: focused ? 0.5 : 0 }}
            transition={{ duration: 0.4 }}
          />

          <motion.g
            animate={state === 'passed' ? { scale: [1, 1.05, 1] } : state === 'failed' ? { x: [0, -10, 10, -6, 6, 0] } : { scale: 1, x: 0 }}
            transition={{ duration: 0.5, ease: 'easeOut' }}
            style={{ originX: `${CX}px`, originY: `${CY}px` }}
          >
            <ellipse className="camera__guide" cx={CX} cy={CY} rx={RX} ry={RY} />
            {/* Drawn as rx/ry swapped and rotated -90° so the stroke starts at the top. */}
            <motion.ellipse
              className="camera__progress"
              cx={CX}
              cy={CY}
              rx={RY}
              ry={RX}
              transform={`rotate(-90 ${CX} ${CY})`}
              initial={{ pathLength: 0 }}
              animate={{ pathLength: state === 'idle' ? 0 : 1, opacity: state === 'idle' ? 0 : 1 }}
              transition={state === 'scanning' ? { pathLength: { duration: seconds, ease: 'linear' } } : { duration: 0.3 }}
            />
          </motion.g>

          {(state === 'passed' || state === 'failed') && (
            <motion.g
              key={state}
              initial={{ scale: 0, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ type: 'spring', stiffness: 420, damping: 18, delay: 0.15 }}
              style={{ originX: `${CX}px`, originY: `${CY + RY}px` }}
            >
              <circle className="camera__badge" cx={CX} cy={CY + RY} r="17" />
              <motion.path
                className="camera__mark"
                d={state === 'passed' ? `M${CX - 8} ${CY + RY} l6 6 l11 -12` : `M${CX - 6} ${CY + RY - 6} l12 12 M${CX + 6} ${CY + RY - 6} l-12 12`}
                initial={{ pathLength: 0 }}
                animate={{ pathLength: 1 }}
                transition={{ duration: 0.3, delay: 0.3 }}
              />
            </motion.g>
          )}
        </svg>
      ) : (
        <p className={error ? 'camera__message err' : 'camera__message'}>{error ?? 'Starting camera…'}</p>
      )}
    </div>
  )
}
