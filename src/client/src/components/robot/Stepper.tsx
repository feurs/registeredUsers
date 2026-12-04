import { motion } from 'motion/react'

type Props = {
  labels: string[]
  /** Index of the current step; steps before it are done. */
  current: number
  /** Steps that do not apply (e.g. face without consent): shown crossed out. */
  skipped?: number[]
}

/** Progress of the robot check-in: card, face, questions, done. */
export default function Stepper({ labels, current, skipped = [] }: Props) {
  const fill = labels.length > 1 ? current / (labels.length - 1) : 1
  return (
    <ol className="stepper" aria-label="Progress">
      <span className="stepper__track" aria-hidden="true">
        <motion.span
          className="stepper__fill"
          initial={false}
          animate={{ scaleX: fill }}
          transition={{ type: 'spring', stiffness: 120, damping: 20 }}
        />
      </span>
      {labels.map((label, i) => {
        const state = skipped.includes(i) ? 'skipped' : i < current ? 'done' : i === current ? 'current' : 'next'
        return (
          <li
            key={label}
            className={`stepper__step stepper__step--${state}`}
            aria-current={i === current ? 'step' : undefined}
          >
            <motion.span
              className="stepper__dot"
              initial={false}
              animate={state === 'current' ? { scale: [1, 1.15, 1] } : { scale: 1 }}
              transition={state === 'current' ? { duration: 1.6, repeat: Infinity } : { duration: 0.2 }}
            >
              {state === 'done' ? (
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <motion.path
                    d="M5 12.5l4.5 4.5L19 7.5"
                    initial={{ pathLength: 0 }}
                    animate={{ pathLength: 1 }}
                    transition={{ duration: 0.35 }}
                  />
                </svg>
              ) : state === 'skipped' ? (
                '–'
              ) : (
                i + 1
              )}
            </motion.span>
            <span className="stepper__label">{label}</span>
          </li>
        )
      })}
    </ol>
  )
}
