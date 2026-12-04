import { motion } from 'motion/react'
import type { Text } from '../../lib/robotText'

type Props = { t: Text; onCheckIn: () => void; onAsk: () => void }

const card = {
  hidden: { opacity: 0, y: 28, scale: 0.96 },
  show: (i: number) => ({
    opacity: 1,
    y: 0,
    scale: 1,
    transition: { delay: 0.15 + i * 0.12, type: 'spring' as const, stiffness: 260, damping: 22 },
  }),
}

/** The two things a guest can do: check in with the robot, or ask a question. */
export default function ChoiceCards({ t, onCheckIn, onAsk }: Props) {
  return (
    <div className="choices">
      <motion.button
        type="button"
        className="choice choice--primary"
        variants={card}
        initial="hidden"
        animate="show"
        custom={0}
        whileHover={{ y: -4 }}
        whileTap={{ scale: 0.97 }}
        onClick={onCheckIn}
      >
        <span className="choice__icon">
          <CheckInIcon />
        </span>
        <span className="choice__label">{t.choiceCheckIn}</span>
        <span className="choice__hint">{t.choiceCheckInHint}</span>
      </motion.button>
      <motion.button
        type="button"
        className="choice"
        variants={card}
        initial="hidden"
        animate="show"
        custom={1}
        whileHover={{ y: -4 }}
        whileTap={{ scale: 0.97 }}
        onClick={onAsk}
      >
        <span className="choice__icon">
          <AskIcon />
        </span>
        <span className="choice__label">{t.choiceAsk}</span>
        <span className="choice__hint">{t.choiceAskHint}</span>
      </motion.button>
    </div>
  )
}

function CheckInIcon() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true">
      <rect x="6" y="10" width="36" height="28" rx="5" />
      <circle cx="18" cy="22" r="5" />
      <path d="M11 33c1.5-4 4-6 7-6s5.5 2 7 6M29 19h8M29 25h8M29 31h5" />
    </svg>
  )
}

function AskIcon() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true">
      <path d="M8 12a5 5 0 0 1 5-5h22a5 5 0 0 1 5 5v15a5 5 0 0 1-5 5H21l-8 7v-7a5 5 0 0 1-5-5z" />
      <path d="M20 15a4 4 0 1 1 5.5 3.7c-1 .5-1.5 1.2-1.5 2.3v1M24 26.5v.5" />
    </svg>
  )
}
