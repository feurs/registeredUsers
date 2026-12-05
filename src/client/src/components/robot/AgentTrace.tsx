import { AnimatePresence, motion } from 'motion/react'
import type { AgentTrace as Trace } from '../../lib/api'

export type TraceEntry = { id: number; what: string; trace: Trace[] }

const FLAGGED = new Set([
  'injection',
  'social_engineering',
  'data_fishing',
  'unclear',
  'too_easy',
  'too_short',
  'too_long',
  'empty',
])

/**
 * "Under the hood" drawer: which Apertus agent (or code rule) looked at each step, what it
 * said and how long it took. Agents only label; the code decides. For demos and the jury.
 */
export default function AgentTrace({
  entries,
  title,
  onClose,
}: {
  entries: TraceEntry[]
  title: string
  onClose: () => void
}) {
  return (
    <motion.aside
      className="agents"
      initial={{ x: '100%' }}
      animate={{ x: 0 }}
      exit={{ x: '100%' }}
      transition={{ type: 'spring', stiffness: 260, damping: 30 }}
      onClick={(e) => e.stopPropagation()}
    >
      <header className="agents__head">
        <h2>{title}</h2>
        <button type="button" className="agents__close" onClick={onClose} aria-label="Close">
          ×
        </button>
      </header>
      <p className="meta">Each agent is a separate Apertus v1.5 call with one job. Agents label; code decides.</p>
      <ol className="agents__list">
        <AnimatePresence initial={false}>
          {[...entries].reverse().map((e) => (
            <motion.li key={e.id} layout initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }}>
              <span className="agents__what">{e.what}</span>
              <span className="agents__chips">
                {e.trace.map((t, i) => (
                  <span
                    key={i}
                    className={`chip-agent${FLAGGED.has(t.result) ? ' chip-agent--flag' : ''}${t.fallback ? ' chip-agent--fallback' : ''}`}
                    title={t.fallback ? 'Apertus failed or answered off-format; code used a safe default' : undefined}
                  >
                    <b>{t.agent}</b> {t.result.replace(/_/g, ' ')} <i>{t.ms} ms</i>
                  </span>
                ))}
              </span>
            </motion.li>
          ))}
        </AnimatePresence>
      </ol>
    </motion.aside>
  )
}
