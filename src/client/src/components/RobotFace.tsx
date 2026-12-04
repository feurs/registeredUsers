import { useEffect, useState } from 'react'
import { motion, AnimatePresence } from 'motion/react'
import './RobotFace.css'

export type Mood = 'sleep' | 'awake' | 'thinking' | 'talking' | 'happy'

type Props = {
  mood: Mood
  /** Where the person stands, -1 (robot's left) .. 1 (robot's right); the eyes follow. */
  look?: number
  /** Microphone level 0..1: the ears light up with sound. */
  level?: number
  /** Voice detected: sound waves next to the ears. */
  hearing?: boolean
  /** The robot's turn is over and it waits for the guest: the ears glow steadily. */
  listening?: boolean
}

const EYES = [155, 245] as const
const EYE_Y = 172

/** The concierge robot's avatar. Placeholder art: one SVG, animated with motion. */
export default function RobotFace({ mood, look = 0, level = 0, hearing = false, listening = false }: Props) {
  const blink = useBlink(mood !== 'sleep' && mood !== 'happy')
  const asleep = mood === 'sleep'
  const dx = mood === 'thinking' ? 8 : Math.max(-1, Math.min(1, look)) * 9
  const dy = mood === 'thinking' ? -10 : 2
  const ear = asleep ? 0.15 : hearing ? 0.6 + Math.min(1, level) * 0.4 : listening ? 0.55 : 0.25

  return (
    <motion.svg
      className={`robot robot--${mood}`}
      viewBox="0 0 400 440"
      role="img"
      aria-label={asleep ? 'Concierge robot, sleeping' : 'Concierge robot'}
      animate={asleep ? { y: [0, 6, 0] } : { y: 0 }}
      transition={asleep ? { duration: 4, repeat: Infinity, ease: 'easeInOut' } : { duration: 0.4 }}
    >
      {/* Antenna: pulses while the robot thinks. */}
      <line className="robot__line" x1="200" y1="72" x2="200" y2="34" />
      <motion.circle
        className="robot__bulb"
        cx="200"
        cy="26"
        r="11"
        animate={mood === 'thinking' ? { opacity: [1, 0.3, 1] } : { opacity: asleep ? 0.35 : 1 }}
        transition={mood === 'thinking' ? { duration: 0.8, repeat: Infinity } : { duration: 0.3 }}
      />

      {/* Ears = microphones. Brighter when there is sound. */}
      {[44, 356].map((cx) => (
        <rect
          key={cx}
          className="robot__ear"
          x={cx - 16}
          y="145"
          width="32"
          height="76"
          rx="14"
          style={{ opacity: ear }}
        />
      ))}
      <AnimatePresence>
        {hearing && !asleep && (
          <motion.g key="waves" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            {[0, 1].map((i) => (
              <g key={i}>
                <path
                  className="robot__wave"
                  d={`M${18 - i * 12} ${158 - i * 8} q-${12 + i * 6} 25 0 ${50 + i * 16}`}
                />
                <path
                  className="robot__wave"
                  d={`M${382 + i * 12} ${158 - i * 8} q${12 + i * 6} 25 0 ${50 + i * 16}`}
                />
              </g>
            ))}
          </motion.g>
        )}
      </AnimatePresence>

      {/* Head and face screen. */}
      <rect className="robot__head" x="60" y="72" width="280" height="230" rx="72" />
      <rect className="robot__screen" x="92" y="106" width="216" height="162" rx="52" />

      {/* Eyes. */}
      {EYES.map((cx) =>
        asleep ? (
          <path key={cx} className="robot__lid" d={`M${cx - 20} ${EYE_Y} q20 14 40 0`} />
        ) : mood === 'happy' ? (
          <path key={cx} className="robot__lid" d={`M${cx - 20} ${EYE_Y + 6} q20 -24 40 0`} />
        ) : (
          <motion.g
            key={cx}
            style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
            animate={{ scaleY: blink ? 0.08 : 1 }}
            transition={{ duration: 0.07 }}
          >
            <rect className="robot__eye" x={cx - 22} y={EYE_Y - 30} width="44" height="60" rx="22" />
            <motion.circle
              className="robot__pupil"
              r="11"
              cx={cx}
              cy={EYE_Y}
              animate={{ cx: cx + dx, cy: EYE_Y + dy }}
            />
          </motion.g>
        ),
      )}

      <circle className="robot__cheek" cx="122" cy="222" r="11" />
      <circle className="robot__cheek" cx="278" cy="222" r="11" />

      {/* Mouth. */}
      {mood === 'talking' ? (
        <motion.ellipse
          className="robot__mouth-open"
          cx="200"
          cy="234"
          rx="18"
          animate={{ ry: [3, 10, 5, 11, 4] }}
          transition={{ duration: 0.6, repeat: Infinity }}
        />
      ) : asleep ? (
        <path className="robot__mouth" d="M188 236 h24" />
      ) : (
        <path className="robot__mouth" d={mood === 'happy' ? 'M174 226 q26 26 52 0' : 'M180 228 q20 14 40 0'} />
      )}

      {/* Neck and body with a chest light. */}
      <rect className="robot__neck" x="176" y="300" width="48" height="22" rx="6" />
      <path className="robot__body" d="M110 438 q0 -110 90 -116 q90 6 90 116 z" />
      <circle className="robot__chest" cx="200" cy="378" r="14" />

      <AnimatePresence>
        {asleep && (
          <motion.text
            key="z"
            className="robot__z"
            x="300"
            y="70"
            initial={{ opacity: 0, y: 70 }}
            animate={{ opacity: [0, 1, 0], y: [70, 40, 16] }}
            exit={{ opacity: 0, transition: { duration: 0.2 } }}
            transition={{ duration: 3, repeat: Infinity }}
          >
            z
          </motion.text>
        )}
      </AnimatePresence>
    </motion.svg>
  )
}

/** Blinks every 2.5-6 s while awake. */
function useBlink(enabled: boolean) {
  const [closed, setClosed] = useState(false)
  useEffect(() => {
    if (!enabled) return
    let timer: ReturnType<typeof setTimeout>
    const next = () => {
      timer = setTimeout(
        () => {
          setClosed(true)
          timer = setTimeout(() => {
            setClosed(false)
            next()
          }, 140)
        },
        2500 + Math.random() * 3500,
      )
    }
    next()
    return () => clearTimeout(timer)
  }, [enabled])
  return closed
}
