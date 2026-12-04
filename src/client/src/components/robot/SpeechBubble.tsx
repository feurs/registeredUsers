import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'

type Props = {
  /** Changes whenever the robot says something new (even the same words twice). */
  id: number
  text: string
  /** True while letters are still appearing: the robot's mouth moves. */
  onTyping?: (typing: boolean) => void
}

const MS_PER_CHAR = 22

/** What the robot is saying, typed out letter by letter in a bubble that points at the robot. */
export default function SpeechBubble({ id, text, onTyping }: Props) {
  const [shown, setShown] = useState(0)

  useEffect(() => {
    setShown(0)
    onTyping?.(true)
    const timer = setInterval(() => {
      setShown((n) => {
        if (n >= text.length) {
          clearInterval(timer)
          onTyping?.(false)
          return n
        }
        return n + 1
      })
    }, MS_PER_CHAR)
    return () => {
      clearInterval(timer)
      onTyping?.(false)
    }
    // A new id starts a new line. onTyping should be a state setter (stable).
  }, [id, text])

  return (
    <div className="bubble-wrap" aria-live="polite">
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.p
          key={id}
          className="bubble"
          initial={{ opacity: 0, scale: 0.92, x: -16 }}
          animate={{ opacity: 1, scale: 1, x: 0 }}
          exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.15 } }}
          transition={{ type: 'spring', stiffness: 380, damping: 28 }}
        >
          {/* Full text for screen readers and layout; the visible part grows. */}
          <span className="bubble__ghost" aria-hidden="true">
            {text}
          </span>
          <span className="bubble__text">
            {text.slice(0, shown)}
            {shown < text.length && <span className="bubble__caret" />}
          </span>
          <span className="sr-only">{text}</span>
        </motion.p>
      </AnimatePresence>
    </div>
  )
}
