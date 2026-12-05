import { useEffect, useRef } from 'react'
import { createFaceEngine, type FaceEngine, type FaceState, type Turn } from '../lib/faceEngine'
import './RobotFace.css'

export type { FaceState, Turn }

type Props = {
  state: FaceState
  /** Liveness check: the eyes show which way to turn the head. */
  turn?: Turn
  /** Microphone level 0..1 while the guest speaks. */
  level?: number
  /** Nobody in front of the robot: the eyes close and the face dims. */
  asleep?: boolean
  /** Changes on every success: a happy squint and a smile. */
  joy?: number
  /** Where to look and stay (e.g. down at the camera frame), or null. */
  focus?: { x: number; y: number } | null
}

/**
 * The concierge robot's face (design: robot-face.html from the team's designer).
 * Purple eyes in a glowing frame. The animation runs in `lib/faceEngine.ts`.
 */
export default function RobotFace({ state, turn = 'none', level = 0, asleep = false, joy = 0, focus = null }: Props) {
  const svg = useRef<SVGSVGElement>(null)
  const engine = useRef<FaceEngine | null>(null)

  useEffect(() => {
    if (!svg.current) return
    const e = createFaceEngine(svg.current)
    engine.current = e
    return () => {
      e.destroy()
      engine.current = null
    }
  }, [])

  useEffect(() => engine.current?.setState(state), [state])
  useEffect(() => engine.current?.setTurn(turn), [turn])
  useEffect(() => engine.current?.setLevel(level), [level])
  useEffect(() => engine.current?.setAsleep(asleep), [asleep])
  useEffect(() => {
    if (joy) engine.current?.happy()
  }, [joy])
  const fx = focus?.x
  const fy = focus?.y
  useEffect(() => engine.current?.setFocus(fx === undefined || fy === undefined ? null : { x: fx, y: fy }), [fx, fy])

  return (
    <svg
      ref={svg}
      className={`face${asleep ? ' face--asleep' : ''}`}
      viewBox="0 0 820 558"
      role="img"
      aria-label={asleep ? 'Concierge robot, sleeping' : 'Concierge robot with purple eyes'}
    >
      <defs>
        <filter id="rim-glow" x="-15%" y="-20%" width="130%" height="140%">
          <feGaussianBlur in="SourceGraphic" stdDeviation="6" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        <filter id="motion-blur" x="-100%" y="-100%" width="300%" height="300%">
          <feGaussianBlur stdDeviation="7" />
        </filter>
        <mask id="loader-mask" maskUnits="userSpaceOnUse" x="-20" y="-10" width="860" height="590">
          <path id="loader-contour" fill="white" fillRule="evenodd" />
        </mask>
        <linearGradient id="energy-color" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="820" y2="558">
          <stop stopColor="#8955f5" />
          <stop offset=".4" stopColor="#c6a1ff" />
          <stop offset=".65" stopColor="#9257ff" />
          <stop offset="1" stopColor="#7940d3" />
        </linearGradient>
        <linearGradient id="mouth-color" x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="#a16aff" />
          <stop offset="1" stopColor="#9257ff" />
        </linearGradient>
        <filter id="loader-glow" x="-15%" y="-20%" width="130%" height="140%" colorInterpolationFilters="sRGB">
          <feGaussianBlur in="SourceGraphic" stdDeviation="9" result="halo" />
          <feGaussianBlur in="SourceGraphic" stdDeviation=".65" result="soft-edge" />
          <feMerge>
            <feMergeNode in="halo" />
            <feMergeNode in="soft-edge" />
          </feMerge>
        </filter>
        <filter id="mouth-soft" x="-40%" y="-100%" width="180%" height="300%" colorInterpolationFilters="sRGB">
          <feGaussianBlur in="SourceGraphic" stdDeviation="5" result="glow" />
          <feGaussianBlur in="SourceGraphic" stdDeviation="1.2" result="soft" />
          <feMerge>
            <feMergeNode in="glow" />
            <feMergeNode in="soft" />
          </feMerge>
        </filter>
      </defs>
      <rect className="rim" x="10" y="24" width="790" height="500" rx="80" />
      <path className="frame-energy" id="frame-energy" opacity="0" />
      <g className="frame-loader" id="frame-loader" opacity="0">
        <foreignObject x="-20" y="-10" width="860" height="590" mask="url(#loader-mask)">
          <div className="loader-field">
            <div className="loader-color" />
          </div>
        </foreignObject>
      </g>
      <g className="robot-mouth" id="robot-mouth" opacity="0">
        <path id="mouth-ribbon" />
      </g>
      <g id="gaze">
        <g id="eye-shapes">
          <g className="trail eye-shape" id="trail" opacity="0">
            <image className="progressive-eye" data-side="left" />
            <image className="progressive-eye" data-side="right" />
          </g>
          <g className="eye-core">
            <image className="progressive-eye" data-side="left" />
            <image className="progressive-eye" data-side="right" />
          </g>
        </g>
      </g>
    </svg>
  )
}
