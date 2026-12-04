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
  /** face: oval guide. card: square frame with a moving scan line, for the room card's QR code. */
  guide?: 'face' | 'card'
  /** 0..1 while scanning: the oval draws this much instead of filling over `seconds`. */
  progress?: number
  /** Arrows asking the person to turn their head (their own left or right). */
  direction?: 'left' | 'right' | null
}

// The SVG shares the camera's 4:3 box, so 400 × 300 units map 1:1 without distortion.
const CX = 200
const CY = 141
const RX = 76
const RY = 93

// Card frame: a square in the middle, drawn as four corner brackets.
const SQ = 170
const SX = 200 - SQ / 2
const SY = 150 - SQ / 2
const ARM = 34
const CORNERS = [
  `M${SX} ${SY + ARM} V${SY} H${SX + ARM}`,
  `M${SX + SQ - ARM} ${SY} H${SX + SQ} V${SY + ARM}`,
  `M${SX + SQ} ${SY + SQ - ARM} V${SY + SQ} H${SX + SQ - ARM}`,
  `M${SX + ARM} ${SY + SQ} H${SX} V${SY + SQ - ARM}`,
].join(' ')

/** Mirrored camera preview with an oval face guide that doubles as the scan progress. */
export default function CameraView({
  videoRef,
  active,
  error,
  state = 'idle',
  seconds = 5,
  guide = 'face',
  progress,
  direction = null,
}: Props) {
  const maskId = `oval-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  const focused = state !== 'idle'

  return (
    <div className={`camera camera--${state}`}>
      <video ref={videoRef} autoPlay playsInline muted />
      {active && guide === 'card' ? (
        <svg className="camera__overlay" viewBox="0 0 400 300" aria-hidden="true">
          {/* On a valid card the brackets snap inward once and turn green. */}
          <motion.path
            className="camera__corners"
            d={CORNERS}
            animate={state === 'passed' ? { scale: [1, 0.9, 1] } : { scale: 1 }}
            transition={{ duration: 0.45, ease: 'easeOut' }}
            style={{ originX: '200px', originY: '150px' }}
          />
          {state === 'passed' ? (
            <>
              <motion.rect
                className="camera__flash"
                x={SX}
                y={SY}
                width={SQ}
                height={SQ}
                rx="10"
                initial={{ opacity: 0.55 }}
                animate={{ opacity: 0 }}
                transition={{ duration: 0.6, ease: 'easeOut' }}
              />
              <motion.g
                initial={{ scale: 0, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ type: 'spring', stiffness: 420, damping: 18, delay: 0.1 }}
                style={{ originX: '200px', originY: '150px' }}
              >
                <circle className="camera__badge" cx="200" cy="150" r="28" />
                <motion.path
                  className="camera__mark camera__mark--large"
                  d="M187 151 l9 9 l18 -19"
                  initial={{ pathLength: 0 }}
                  animate={{ pathLength: 1 }}
                  transition={{ duration: 0.3, delay: 0.25 }}
                />
              </motion.g>
            </>
          ) : (
            <motion.line
              className="camera__scanline"
              x1={SX + 10}
              x2={SX + SQ - 10}
              initial={{ y1: SY + 12, y2: SY + 12 }}
              animate={{ y1: [SY + 12, SY + SQ - 12, SY + 12], y2: [SY + 12, SY + SQ - 12, SY + 12] }}
              transition={{ duration: 2.4, ease: 'easeInOut', repeat: Infinity }}
            />
          )}
        </svg>
      ) : active ? (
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
              animate={{
                pathLength: state === 'idle' ? 0 : state === 'scanning' && progress !== undefined ? Math.max(progress, 0.02) : 1,
                opacity: state === 'idle' ? 0 : 1,
              }}
              transition={
                state !== 'scanning'
                  ? { duration: 0.3 }
                  : progress !== undefined
                    ? { pathLength: { type: 'spring', stiffness: 120, damping: 20 } }
                    : { pathLength: { duration: seconds, ease: 'linear' } }
              }
            />
          </motion.g>

          {/* The preview is mirrored, so the person's left is on the screen's left. */}
          {direction && (
            <motion.path
              key={direction}
              className="camera__arrow"
              d={
                direction === 'left'
                  ? `M${CX - RX - 22} ${CY - 22} l-20 22 l20 22 M${CX - RX - 46} ${CY - 22} l-20 22 l20 22`
                  : `M${CX + RX + 22} ${CY - 22} l20 22 l-20 22 M${CX + RX + 46} ${CY - 22} l20 22 l-20 22`
              }
              initial={{ opacity: 0, x: 0 }}
              animate={{ opacity: 1, x: direction === 'left' ? [0, -10, 0] : [0, 10, 0] }}
              transition={{ opacity: { duration: 0.2 }, x: { duration: 0.9, repeat: Infinity, ease: 'easeInOut' } }}
            />
          )}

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
