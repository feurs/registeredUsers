import { AnimatePresence, motion } from 'motion/react'

// Fixed burst pattern so it looks the same every time (no Math.random in render).
const SPARKS = Array.from({ length: 22 }, (_, i) => {
  const angle = (i / 22) * Math.PI * 2 + (i % 2) * 0.14
  const dist = 150 + (i % 4) * 34
  return { x: Math.cos(angle) * dist, y: Math.sin(angle) * dist, size: 8 + (i % 4) * 3, hue: i % 3 }
})

/**
 * A burst of sparks and a soft glow around the robot: the guest's visual "yes, that worked"
 * (card read, face saved, answer accepted, check-in done) on a screen without text.
 * `burst` changes on every success; `big` for the end of the check-in.
 */
export default function Sparkles({ burst, big = false }: { burst: number; big?: boolean }) {
  return (
    <AnimatePresence>
      {burst > 0 && (
        <motion.div key={burst} className="sparkles" aria-hidden="true" initial={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <motion.span
            className="sparkles__glow"
            initial={{ scale: 0.6, opacity: 0.9 }}
            animate={{ scale: big ? 1.6 : 1.25, opacity: 0 }}
            transition={{ duration: big ? 1.4 : 0.9, ease: 'easeOut' }}
          />
          {SPARKS.slice(0, big ? 22 : 14).map((s, i) => (
            <motion.span
              key={i}
              className={`spark spark--${s.hue}`}
              style={{ width: s.size, height: s.size }}
              initial={{ x: 0, y: 0, opacity: 0, scale: 0.4 }}
              animate={{
                x: s.x * (big ? 1.25 : 1),
                y: s.y * (big ? 1.25 : 1),
                opacity: [0, 1, 0],
                scale: [0.4, 1, 0.5],
              }}
              transition={{ duration: big ? 1.6 : 1.1, ease: 'easeOut', delay: (i % 3) * 0.05 }}
            />
          ))}
        </motion.div>
      )}
    </AnimatePresence>
  )
}
