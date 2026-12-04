import { AnimatePresence, motion } from 'motion/react'

type Props = {
  index: number
  total: number
  label: string
  text: string
  note: string
  status: 'idle' | 'checking' | 'ok' | 'retry'
  /** Bumps on each failed try so the card shakes again. */
  tries: number
}

/** One check-in question. Slides in, shakes on a bad answer, ticks on a good one. */
export default function QuestionCard({ index, total, label, text, note, status, tries }: Props) {
  return (
    <motion.section
      className={`qcard qcard--${status}`}
      initial={{ opacity: 0, x: 60 }}
      animate={status === 'retry' ? { opacity: 1, x: [0, -12, 10, -6, 4, 0] } : { opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: -60 }}
      transition={status === 'retry' ? { duration: 0.45 } : { type: 'spring', stiffness: 240, damping: 26 }}
      data-tries={tries}
    >
      <header className="qcard__head">
        <span className="qcard__count">{label}</span>
        <span className="qcard__dots" aria-hidden="true">
          {Array.from({ length: total }, (_, i) => (
            <span key={i} className={i < index ? 'on' : i === index ? 'now' : undefined} />
          ))}
        </span>
      </header>
      <p className="qcard__text">{text}</p>
      <footer className="qcard__foot">
        <span className="qcard__note">{note}</span>
        <AnimatePresence mode="wait">
          {status === 'checking' && (
            <motion.span
              key="checking"
              className="qcard__state"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
            >
              <span className="spinner" />
            </motion.span>
          )}
          {status === 'ok' && (
            <motion.span
              key="ok"
              className="qcard__state qcard__state--ok"
              initial={{ scale: 0 }}
              animate={{ scale: 1 }}
              transition={{ type: 'spring', stiffness: 400, damping: 15 }}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <motion.path d="M5 12.5l4.5 4.5L19 7.5" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} />
              </svg>
            </motion.span>
          )}
        </AnimatePresence>
      </footer>
    </motion.section>
  )
}
