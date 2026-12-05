import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Lang } from '../lib/api'
import './OnScreenKeyboard.css'

// Design from robot-face.html. Added: a digit row (room numbers) and the German layout.
const LAYOUTS: Record<Lang, string[]> = {
  en: ['1234567890', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm'],
  de: ['1234567890', 'qwertzuiopü', 'asdfghjklöä', 'yxcvbnmß'],
}

const LABELS = {
  en: {
    placeholder: 'Talk to me…',
    send: 'Send message',
    space: 'Space',
    close: 'Close keyboard',
    del: 'Delete character',
    comma: 'Comma',
    question: 'Question mark',
    group: 'Keyboard',
  },
  de: {
    placeholder: 'Schreib mir…',
    send: 'Nachricht senden',
    space: 'Leertaste',
    close: 'Tastatur schließen',
    del: 'Zeichen löschen',
    comma: 'Komma',
    question: 'Fragezeichen',
    group: 'Tastatur',
  },
}

type Props = {
  open: boolean
  lang: Lang
  onSend: (text: string) => void
  onClose: () => void
  /** Any key press: the robot stays awake while someone types. */
  onActivity?: () => void
  /** Each new value clears the text (a new question). */
  resetKey?: string
  disabled?: boolean
  /** Hide what is typed (secret word): people nearby can see the screen. */
  secret?: boolean
  maxLength?: number
}

/**
 * Touch keyboard for guests who cannot speak (or prefer not to). The robot's screen has no
 * physical keyboard; a real one still works. Always mounted, so it can slide in and out.
 */
export default function OnScreenKeyboard({
  open,
  lang,
  onSend,
  onClose,
  onActivity,
  resetKey,
  disabled,
  secret,
  maxLength = 500,
}: Props) {
  const [text, setText] = useState('')
  const entry = useRef<HTMLInputElement>(null)
  const t = LABELS[lang]

  useEffect(() => setText(''), [resetKey])
  useEffect(() => {
    if (open) entry.current?.focus({ preventScroll: true })
  }, [open])

  const change = (value: string) => {
    onActivity?.()
    setText(value.slice(0, maxLength))
  }

  /** Type at the cursor, like the prototype (setRangeText keeps the caret where it was). */
  const type = (chars: string, erase = false) => {
    const el = entry.current
    if (!el) return
    let start = el.selectionStart ?? el.value.length
    const end = el.selectionEnd ?? el.value.length
    if (erase && start === end && start > 0) {
      const previous = Array.from(el.value.slice(0, start)).at(-1) ?? ''
      start -= previous.length
    }
    el.setRangeText(erase ? '' : chars, start, end, 'end')
    change(el.value)
    el.focus({ preventScroll: true })
  }

  const send = () => {
    const msg = text.trim()
    if (!msg || disabled) return
    onSend(msg)
    setText('')
  }

  const rows = LAYOUTS[lang]
  const key = (label: string, onClick: () => void, className = '', aria = label, content?: ReactNode) => (
    <button
      key={aria}
      type="button"
      className={`keyboard-key ${className}`}
      aria-label={aria}
      onPointerDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      {content ?? label}
    </button>
  )

  return (
    <section
      className={`keyboard${open ? ' is-open' : ''}`}
      aria-label={t.group}
      aria-hidden={!open}
      inert={!open}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="keyboard-header">
        <input
          ref={entry}
          className="keyboard-entry"
          value={text}
          placeholder={t.placeholder}
          aria-label={t.placeholder}
          // inputMode none: no second (system) keyboard on touch screens; a real keyboard still types.
          inputMode="none"
          type={secret ? 'password' : 'text'}
          autoComplete="off"
          spellCheck={false}
          maxLength={maxLength}
          onChange={(e) => change(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault()
              onClose()
            } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault()
              send()
            }
          }}
        />
        <button type="button" className="keyboard-close" aria-label={t.close} title={t.close} onClick={onClose}>
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="m5 9 7 7 7-7" />
          </svg>
        </button>
      </div>
      <div className="keyboard-deck">
        <div className={`keyboard-rows keyboard-rows--${lang}`}>
          {rows.map((chars, index) => (
            <div key={chars} className="keyboard-row">
              {[...chars].map((ch) => key(ch, () => type(ch), '', ch))}
              {index === rows.length - 1 &&
                key('⌫', () => type('', true), 'utility', t.del, <BackspaceIcon />)}
            </div>
          ))}
          <div className="keyboard-row">
            {key(',', () => type(','), '', t.comma)}
            {key('?', () => type('?'), '', t.question)}
            {key(t.space, () => type(' '), 'spacebar', t.space, <SpaceIcon />)}
            {key('.', () => type('.'), '', '.')}
            {key(t.send, send, 'enter', t.send, <EnterIcon />)}
          </div>
        </div>
      </div>
    </section>
  )
}

function EnterIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M20 5v7a3 3 0 0 1-3 3H4m5-5-5 5 5 5" />
    </svg>
  )
}

function SpaceIcon() {
  return (
    <svg
      viewBox="0 0 40 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.3"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M7 8v8h26V8" />
    </svg>
  )
}

function BackspaceIcon() {
  return (
    <svg
      viewBox="0 0 32 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.3"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 4h14a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H12a3 3 0 0 1-2.1-.9L3.5 13a1.4 1.4 0 0 1 0-2l6.4-6.1A3 3 0 0 1 12 4Z" />
      <path d="m15 8 8 8m0-8-8 8" />
    </svg>
  )
}
