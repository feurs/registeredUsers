import { useEffect, useRef, useState } from 'react'
import type { Lang } from '../lib/api'
import './OnScreenKeyboard.css'

const LAYOUTS: Record<Lang, string[]> = {
  en: ['1234567890', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm,.?'],
  de: ['1234567890', 'qwertzuiopü', 'asdfghjklöä', 'yxcvbnmß,.?'],
}

const LABELS = {
  en: {
    placeholder: 'Type your message…',
    send: 'Send',
    space: 'space',
    close: 'Hide keyboard',
    shift: 'Capital letter',
    del: 'Delete',
  },
  de: {
    placeholder: 'Nachricht eingeben…',
    send: 'Senden',
    space: 'Leertaste',
    close: 'Tastatur ausblenden',
    shift: 'Großbuchstabe',
    del: 'Löschen',
  },
}

type Props = {
  lang: Lang
  onSend: (text: string) => void
  onClose: () => void
  /** Any key press: the robot stays awake while someone types. */
  onActivity?: () => void
  disabled?: boolean
  /** Hide what is typed (secret word): people nearby can see the screen. */
  secret?: boolean
  placeholder?: string
  maxLength?: number
}

/**
 * Touch keyboard for guests who cannot speak (or prefer not to). The robot's screen has no
 * physical keyboard; a real one still works when plugged in.
 */
export default function OnScreenKeyboard({
  lang,
  onSend,
  onClose,
  onActivity,
  disabled,
  secret,
  placeholder,
  maxLength = 500,
}: Props) {
  const [text, setText] = useState('')
  const [shift, setShift] = useState(true) // capital letter at the start
  const input = useRef<HTMLInputElement>(null)
  const t = LABELS[lang]

  useEffect(() => input.current?.focus(), [])

  const type = (ch: string) => {
    onActivity?.()
    setText((v) => (v + (shift ? ch.toUpperCase() : ch)).slice(0, maxLength))
    setShift(false)
  }
  const del = () => {
    onActivity?.()
    setText((v) => v.slice(0, -1))
  }
  const send = () => {
    const msg = text.trim()
    if (!msg || disabled) return
    onSend(msg)
    setText('')
    setShift(true)
  }

  return (
    <div className="osk" role="group" aria-label={lang === 'de' ? 'Bildschirmtastatur' : 'On-screen keyboard'}>
      <form
        className="osk__bar"
        onSubmit={(e) => {
          e.preventDefault()
          send()
        }}
      >
        <input
          ref={input}
          className="osk__input"
          value={text}
          // inputMode none: no second (system) keyboard on touch screens; a real keyboard still types.
          inputMode="none"
          type={secret ? 'password' : 'text'}
          autoComplete="off"
          maxLength={maxLength}
          placeholder={placeholder ?? t.placeholder}
          onChange={(e) => {
            onActivity?.()
            setText(e.target.value)
          }}
        />
        <button type="submit" className="btn btn--primary osk__send" disabled={!text.trim() || disabled}>
          {t.send}
        </button>
        <button type="button" className="osk__close" onClick={onClose} aria-label={t.close}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6 9l6 6 6-6" />
          </svg>
        </button>
      </form>

      <div className="osk__keys">
        {LAYOUTS[lang].map((row) => (
          <div key={row} className="osk__row">
            {[...row].map((ch) => (
              <button
                key={ch}
                type="button"
                className="osk__key"
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => type(ch)}
              >
                {shift ? ch.toUpperCase() : ch}
              </button>
            ))}
          </div>
        ))}
        <div className="osk__row">
          <button
            type="button"
            className={`osk__key osk__key--wide${shift ? ' osk__key--on' : ''}`}
            aria-label={t.shift}
            aria-pressed={shift}
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => setShift((s) => !s)}
          >
            ⇧
          </button>
          <button
            type="button"
            className="osk__key osk__key--space"
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => type(' ')}
          >
            {t.space}
          </button>
          <button
            type="button"
            className="osk__key osk__key--wide"
            aria-label={t.del}
            onPointerDown={(e) => e.preventDefault()}
            onClick={del}
          >
            ⌫
          </button>
        </div>
      </div>
    </div>
  )
}
