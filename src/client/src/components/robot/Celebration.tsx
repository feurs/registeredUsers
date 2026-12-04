import { motion } from 'motion/react'

type Item = { text: string; state: 'done' | 'off' | 'later' }
type Props = { title: string; items: Item[]; note: string }

// Fixed burst pattern so the animation looks the same every time (no Math.random in render).
const SPARKS = Array.from({ length: 18 }, (_, i) => {
  const angle = (i / 18) * Math.PI * 2 + (i % 2) * 0.17
  const dist = 90 + (i % 3) * 26
  return { x: Math.cos(angle) * dist, y: Math.sin(angle) * dist, size: 6 + (i % 4) * 2, hue: i % 3 }
})

/** End of the robot check-in: a big tick, a burst of sparks and what the robot now keeps. */
export default function Celebration({ title, items, note }: Props) {
  return (
    <section className="celebrate">
      <div className="celebrate__badge">
        {SPARKS.map((s, i) => (
          <motion.span
            key={i}
            className={`spark spark--${s.hue}`}
            style={{ width: s.size, height: s.size }}
            initial={{ x: 0, y: 0, opacity: 0, scale: 0.4 }}
            animate={{ x: s.x, y: s.y, opacity: [0, 1, 0], scale: [0.4, 1, 0.6] }}
            transition={{ delay: 0.25, duration: 1.1, ease: 'easeOut' }}
          />
        ))}
        <motion.span
          className="celebrate__circle"
          initial={{ scale: 0 }}
          animate={{ scale: 1 }}
          transition={{ type: 'spring', stiffness: 260, damping: 14 }}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <motion.path
              d="M5 12.5l4.5 4.5L19 7.5"
              initial={{ pathLength: 0 }}
              animate={{ pathLength: 1 }}
              transition={{ delay: 0.3, duration: 0.45 }}
            />
          </svg>
        </motion.span>
      </div>

      <motion.h2
        className="celebrate__title"
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.4 }}
      >
        {title}
      </motion.h2>

      <ul className="celebrate__list">
        {items.map((item, i) => (
          <motion.li
            key={item.text}
            className={`celebrate__item celebrate__item--${item.state}`}
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: 0.55 + i * 0.12 }}
          >
            <span className="celebrate__mark" aria-hidden="true">
              {item.state === 'done' ? '✓' : item.state === 'later' ? '…' : '–'}
            </span>
            {item.text}
          </motion.li>
        ))}
      </ul>
      <motion.p
        className="celebrate__note"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.6 + items.length * 0.12 }}
      >
        {note}
      </motion.p>
    </section>
  )
}
