import { useEffect, useRef, useState } from 'react'

/** Timing from the prototype (robot-face.html): first word, next words, how long the text stays. */
const FIRST_WORD_MS = 120
const WORD_MS = 210
const EXPIRE_MS = 4000

/**
 * What the robot heard, in a speech bubble: the words appear one by one, then the bubble fades.
 * `id` changes for every new transcript (the same text twice still shows again).
 */
export default function SpeechBubble({ text, id, hidden }: { text: string; id: number; hidden?: boolean }) {
  const [count, setCount] = useState(0)
  const [visible, setVisible] = useState(false)
  const words = useRef<string[]>([])

  useEffect(() => {
    words.current = text.match(/\S+\s*/gu) ?? []
    setCount(0)
    if (!id || !words.current.length) {
      setVisible(false)
      return
    }
    const timers: ReturnType<typeof setTimeout>[] = []
    const total = words.current.length
    for (let i = 1; i <= total; i++) {
      timers.push(
        setTimeout(() => {
          setCount(i)
          setVisible(true)
        }, FIRST_WORD_MS + (i - 1) * WORD_MS),
      )
    }
    timers.push(setTimeout(() => setVisible(false), FIRST_WORD_MS + (total - 1) * WORD_MS + EXPIRE_MS))
    return () => timers.forEach(clearTimeout)
  }, [text, id])

  return (
    <div className={`speech${visible ? ' is-visible' : ''}`} aria-hidden={!visible} hidden={hidden}>
      <div className="speech-text" role="log" aria-label="Transcript" aria-live="polite">
        {words.current.slice(0, count).map((word, i) => (
          <span key={`${id}-${i}`} className="recognized-word">
            {word}
          </span>
        ))}
      </div>
    </div>
  )
}
