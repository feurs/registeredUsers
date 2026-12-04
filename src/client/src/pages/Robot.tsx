import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { AnimatePresence, motion } from 'motion/react'
import RobotFace, { type Mood } from '../components/RobotFace'
import OnScreenKeyboard from '../components/OnScreenKeyboard'
import SpeechBubble from '../components/robot/SpeechBubble'
import ChoiceCards from '../components/robot/ChoiceCards'
import Stepper from '../components/robot/Stepper'
import Viewfinder from '../components/robot/Viewfinder'
import QuestionCard from '../components/robot/QuestionCard'
import Celebration from '../components/robot/Celebration'
import AgentTrace, { type TraceEntry } from '../components/robot/AgentTrace'
import { useCamera } from '../hooks/useCamera'
import { useClock } from '../hooks/useClock'
import { useMicLevel } from '../hooks/useMicLevel'
import { usePresence } from '../hooks/usePresence'
import { api, type AgentTrace as Trace, type ChatTurn, type Consent, type Lang, type Question } from '../lib/api'
import { TEXT } from '../lib/robotText'
import '../components/robot/robot.css'
import './Robot.css'

/** Nobody close for this long = the person has left: the robot forgets everything and sleeps. */
const AWAY_MS = { default: 12_000, card: 25_000, typing: 40_000 }
const CARD_GAP_MS = 300
/** Face check-in: a face this big (share of frame width), this close to the middle, held for 4 checks (~1.2 s). */
const FACE_MIN_SIZE = 0.13
const FACE_MAX_OFFSET = 0.18
const FACE_STEP = 0.25

/**
 * Scenes of the robot screen. First scenario: a guest who has just checked in at reception
 * (and given consent there) comes to the robot, which offers two things: check in with the
 * robot, or ask a question. Robot check-in = room card -> face (with consent) -> two questions.
 * Apertus agents understand and phrase; the backend's code decides every step.
 */
type Scene =
  | { kind: 'menu' }
  | { kind: 'chat' }
  | { kind: 'card' }
  | { kind: 'face'; room: string; session: string; consent: Consent }
  | { kind: 'questions'; room: string; session: string; consent: Consent; face: boolean }
  | { kind: 'done'; room: string; consent: Consent; face: boolean; answers: number }
  | { kind: 'registered'; room: string }

const CHECKIN_STEP: Partial<Record<Scene['kind'], number>> = { card: 0, face: 1, questions: 2, done: 3 }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const short = (s: string) => (s.length > 40 ? `${s.slice(0, 38)}…` : s)

export default function Robot() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const debug = params.has('debug')
  const time = useClock()
  const camera = useCamera({ autoStart: true })
  const mic = useMicLevel()
  const presence = usePresence(camera.grab, camera.active)

  const [lang, setLang] = useState<Lang>('en')
  const t = TEXT[lang]
  const [awake, setAwake] = useState(false)
  const [scene, setScene] = useState<Scene>({ kind: 'menu' })
  const [line, setLine] = useState({ id: 0, text: '' })
  const [typing, setTyping] = useState(false) // robot's line still appearing
  const [busy, setBusy] = useState(false) // waiting for Apertus / the backend
  const [guestLine, setGuestLine] = useState<string | null>(null)
  const [chat, setChat] = useState<ChatTurn[]>([])
  const [keyboard, setKeyboard] = useState(false)
  const [traces, setTraces] = useState<TraceEntry[]>([])
  const [showAgents, setShowAgents] = useState(false)
  const [glad, setGlad] = useState(false) // short happy face after a success
  // card + face
  const [cardPassed, setCardPassed] = useState(false)
  const [faceProgress, setFaceProgress] = useState(0)
  const [faceHint, setFaceHint] = useState<string>('')
  const [facePassed, setFacePassed] = useState(false)
  const [flash, setFlash] = useState(0)
  // questions
  const [questions, setQuestions] = useState<Question[] | null>(null)
  const [qIndex, setQIndex] = useState(0)
  const [qStatus, setQStatus] = useState<'idle' | 'checking' | 'ok' | 'retry'>('idle')
  const [tries, setTries] = useState(0)

  const lastSeen = useRef(0)
  const lineId = useRef(0)
  const traceId = useRef(0)
  const waitForLeave = useRef(false) // after "Finish", wake again only once the person has stepped away
  const capturing = useRef(false)
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])

  const later = useCallback((ms: number, fn: () => void) => {
    timers.current.push(setTimeout(fn, ms))
  }, [])

  const say = useCallback((text: string) => setLine({ id: ++lineId.current, text }), [])
  const addTrace = useCallback((what: string, trace: Trace[]) => {
    setTraces((all) => [...all.slice(-30), { id: ++traceId.current, what, trace }])
  }, [])
  const cheer = useCallback(() => {
    setGlad(true)
    later(1400, () => setGlad(false))
  }, [later])

  const resetFlow = useCallback(() => {
    timers.current.forEach(clearTimeout)
    timers.current = []
    setBusy(false)
    setGuestLine(null)
    setChat([])
    setCardPassed(false)
    setFaceProgress(0)
    setFaceHint('')
    setFacePassed(false)
    setQuestions(null)
    setQIndex(0)
    setQStatus('idle')
    setTries(0)
    setGlad(false)
  }, [])

  const toMenu = useCallback(() => {
    resetFlow()
    setKeyboard(false)
    setScene({ kind: 'menu' })
    say(TEXT[lang].hello)
  }, [resetFlow, say, lang])

  const wake = useCallback(() => {
    lastSeen.current = Date.now()
    if (awake) return
    setAwake(true)
    setTraces([])
    toMenu()
  }, [awake, toMenu])

  const goToSleep = useCallback(() => {
    // Privacy: the conversation and everything typed is forgotten as soon as the guest leaves.
    resetFlow()
    setAwake(false)
    setKeyboard(false)
    setShowAgents(false)
    setScene({ kind: 'menu' })
    setLine({ id: ++lineId.current, text: '' })
  }, [resetFlow])

  const { start: startMic } = mic
  useEffect(() => {
    startMic()
  }, [startMic])

  // ---------- presence: wake up, stay awake, sleep ----------

  useEffect(() => {
    if (!presence.near) {
      waitForLeave.current = false
      return
    }
    if (awake) lastSeen.current = Date.now()
    else if (!waitForLeave.current) wake()
  }, [presence.near, presence.last, awake, wake])

  useEffect(() => {
    if (!awake) return
    const limit = keyboard ? AWAY_MS.typing : scene.kind === 'card' ? AWAY_MS.card : AWAY_MS.default
    const id = setInterval(() => {
      if (Date.now() - lastSeen.current > limit) goToSleep()
    }, 1000)
    return () => clearInterval(id)
  }, [awake, keyboard, scene.kind, goToSleep])

  // ---------- menu and chat: what the guest types ----------

  const startCheckin = useCallback(() => {
    resetFlow()
    setKeyboard(false)
    setScene({ kind: 'card' })
    say(TEXT[lang].cardPrompt)
  }, [resetFlow, say, lang])

  const startChat = useCallback(() => {
    resetFlow()
    setScene({ kind: 'chat' })
    setKeyboard(true)
    say(TEXT[lang].askPrompt)
  }, [resetFlow, say, lang])

  const sendText = async (text: string) => {
    lastSeen.current = Date.now()
    setGuestLine(text)
    setBusy(true)
    const mode = scene.kind === 'chat' ? 'chat' : 'menu'
    try {
      const r = await api.robotMessage(text, chat.slice(-10), lang, mode)
      addTrace(`“${short(text)}”`, r.trace)
      if (r.action === 'refuse') say(t.refuse[r.flag])
      else if (r.action === 'call_staff') say(t.staff)
      else if (r.action === 'start_checkin') startCheckin()
      else if (r.action === 'answer') {
        setScene({ kind: 'chat' })
        say(r.reply)
        setChat((c) => [...c, { role: 'guest', text }, { role: 'robot', text: r.reply }])
      } else say(t.clarify)
    } catch {
      say(t.error)
    } finally {
      setBusy(false)
    }
  }

  const callStaff = () => {
    // Mock: the real robot would page the night staff through the hotel's API.
    lastSeen.current = Date.now()
    say(t.staff)
  }

  // ---------- check-in step 1: room card ----------

  const { grab } = camera
  useEffect(() => {
    if (!awake || scene.kind !== 'card' || cardPassed || !camera.active) return
    let cancelled = false
    let lastBad = ''
    ;(async () => {
      while (!cancelled) {
        const started = performance.now()
        const image = grab()
        if (image) {
          try {
            const r = await api.scanCard(image)
            if (cancelled) return
            if (r.found && !r.valid && r.reason !== lastBad) {
              lastBad = r.reason
              say(TEXT[lang].cardBad)
            }
            if (r.found && r.valid) {
              lastSeen.current = Date.now()
              setCardPassed(true)
              cheer()
              say(TEXT[lang].cardOk(r.room))
              later(1300, () => {
                setCardPassed(false)
                if (r.registered || r.next === 'verify') {
                  setScene({ kind: 'registered', room: r.room })
                  say(TEXT[lang].registered)
                } else if (r.next === 'enroll') {
                  setScene({ kind: 'face', room: r.room, session: r.session, consent: r.consent })
                  say(TEXT[lang].faceIntro)
                } else {
                  setScene({ kind: 'questions', room: r.room, session: r.session, consent: r.consent, face: false })
                  say(TEXT[lang].noFace)
                }
              })
              return
            }
          } catch {
            // Backend hiccup: keep scanning.
          }
        }
        await sleep(Math.max(0, CARD_GAP_MS - (performance.now() - started)))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [awake, scene.kind, cardPassed, camera.active, grab, lang, say, cheer, later])

  // ---------- check-in step 2: face, taken automatically once it holds still ----------

  useEffect(() => {
    if (scene.kind !== 'face' || facePassed || capturing.current) return
    const p = presence.last
    if (!p) return
    let hint = t.faceHold
    if (p.faces === 0) hint = t.faceNone
    else if (p.faces > 1) hint = t.faceMany
    else if (p.size < FACE_MIN_SIZE) hint = t.faceFar
    else if (Math.abs(p.x - 0.5) > FACE_MAX_OFFSET) hint = t.faceCenter
    const good = hint === t.faceHold
    setFaceHint(hint)
    const next = good ? Math.min(1, faceProgress + FACE_STEP) : Math.max(0, faceProgress - FACE_STEP)
    setFaceProgress(next)
    if (next < 1) return

    capturing.current = true
    const image = grab()
    const current = scene
    ;(async () => {
      try {
        if (!image) throw new Error('no frame')
        await api.enroll(current.session, image)
        setFlash((f) => f + 1)
        setFacePassed(true)
        cheer()
        say(TEXT[lang].faceSaved)
        later(1600, () => {
          setFacePassed(false)
          setScene({
            kind: 'questions',
            room: current.room,
            session: current.session,
            consent: current.consent,
            face: true,
          })
          say(TEXT[lang].questionsIntro)
        })
      } catch (e) {
        if (/expired|checked out|consent/i.test((e as Error).message)) {
          say(TEXT[lang].cardBad)
          setScene({ kind: 'card' })
        } else {
          say(TEXT[lang].faceRetry)
          setFaceProgress(0)
        }
      } finally {
        capturing.current = false
      }
    })()
    // Runs once per presence reading (about 3 times a second), not on every state change.
  }, [presence.last]) // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- check-in step 3: two questions (code picks, Apertus phrases and checks) ----------

  useEffect(() => {
    if (scene.kind !== 'questions' || questions) return
    let cancelled = false
    setBusy(true)
    api
      .enrollQuestions(scene.session, lang)
      .then((r) => {
        if (cancelled) return
        addTrace('Check-in questions', r.trace)
        setQuestions(r.questions)
        setQIndex(0)
        setQStatus('idle')
        setKeyboard(true)
      })
      .catch(() => !cancelled && say(TEXT[lang].error))
      .finally(() => !cancelled && setBusy(false))
    return () => {
      cancelled = true
    }
  }, [scene, questions, lang, addTrace, say])

  const submitAnswer = async (answer: string) => {
    if (scene.kind !== 'questions' || !questions) return
    lastSeen.current = Date.now()
    const q = questions[qIndex]
    setQStatus('checking')
    setBusy(true)
    try {
      const r = await api.enrollAnswer(scene.session, q.id, answer, lang)
      // The answer itself never goes into the trace: it may be the secret word.
      addTrace(`Answer ${qIndex + 1}`, r.trace)
      if (r.status === 'ok') {
        setQStatus('ok')
        cheer()
        say(t.thanks[qIndex % t.thanks.length])
        const done = qIndex + 1 >= questions.length
        later(1000, () => {
          if (!done) {
            setQIndex((i) => i + 1)
            setQStatus('idle')
            return
          }
          setKeyboard(false)
          setScene({
            kind: 'done',
            room: scene.room,
            consent: scene.consent,
            face: scene.face,
            answers: questions.length,
          })
          say(TEXT[lang].done)
        })
      } else {
        setQStatus('retry')
        setTries((n) => n + 1)
        const reason = r.reason ?? 'unclear'
        say(reason in t.refuse ? t.refuse[reason as keyof typeof t.refuse] : (t.retry[reason] ?? t.retry.unclear))
      }
    } catch (e) {
      if (/expired|checked out/i.test((e as Error).message)) {
        say(t.cardBad)
        setScene({ kind: 'card' })
      } else {
        setQStatus('idle')
        say(t.error)
      }
    } finally {
      setBusy(false)
    }
  }

  // ---------- look and feel ----------

  const mood: Mood = !awake
    ? 'sleep'
    : busy
      ? 'thinking'
      : typing
        ? 'talking'
        : glad || scene.kind === 'done'
          ? 'happy'
          : 'awake'
  // Raw camera image: the person on the image's left stands on the robot's left, which is
  // the viewer's right, so the eyes move the other way.
  const look = presence.last?.faces ? (0.5 - presence.last.x) * 2.4 : 0
  const step = CHECKIN_STEP[scene.kind]
  const skipped = (scene.kind === 'questions' || scene.kind === 'done') && !scene.face ? [1] : []
  const question = scene.kind === 'questions' && questions ? questions[qIndex] : null
  const keyboardOn = awake && keyboard && (scene.kind === 'menu' || scene.kind === 'chat' || !!question)

  return (
    <main
      className={`robotpage ${awake ? 'robotpage--awake' : 'robotpage--asleep'}${keyboardOn ? ' robotpage--typing' : ''}`}
      onPointerDown={() => {
        mic.resume()
        if (awake) lastSeen.current = Date.now()
      }}
      onClick={() => !awake && wake()}
    >
      <header className="robotpage__top">
        <span className="robotpage__time">{time}</span>
        <span className="robotpage__hotel">{t.hotel}</span>
        <div className="lang" role="group" aria-label="Language / Sprache">
          {(['en', 'de'] as const).map((l) => (
            <button
              key={l}
              type="button"
              className={`lang__btn${l === lang ? ' lang__btn--on' : ''}`}
              aria-pressed={l === lang}
              onClick={(e) => {
                e.stopPropagation()
                setLang(l)
              }}
            >
              {l.toUpperCase()}
            </button>
          ))}
        </div>
      </header>

      <div className="robotpage__stage">
        <section className="robotpage__avatar">
          <RobotFace mood={mood} look={look} level={mic.level} hearing={mic.speaking} />
          {!awake && <p className="robotpage__hint">{t.sleepHint}</p>}
        </section>

        {awake && (
          <section className="robotpage__talk">
            {step !== undefined && <Stepper labels={t.steps} current={step} skipped={skipped} />}

            {line.text && <SpeechBubble id={line.id} text={line.text} onTyping={setTyping} />}

            <AnimatePresence>
              {guestLine && (scene.kind === 'menu' || scene.kind === 'chat') && (
                <motion.p
                  key={guestLine}
                  className="guestline"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                >
                  <span className="guestline__who">{t.you}</span> {guestLine}
                </motion.p>
              )}
            </AnimatePresence>

            <div className="robotpage__scene">
              <AnimatePresence mode="wait">
                {scene.kind === 'menu' && (
                  <motion.div key="menu" className="scene" exit={{ opacity: 0, y: -12 }}>
                    <ChoiceCards t={t} onCheckIn={startCheckin} onAsk={startChat} />
                    <p className="scene__hint">{t.orType}</p>
                  </motion.div>
                )}

                {scene.kind === 'chat' && (
                  <motion.div key="chat" className="scene" exit={{ opacity: 0 }}>
                    <div className="suggest">
                      {t.suggestions.map((s, i) => (
                        <motion.button
                          key={s}
                          type="button"
                          className="suggest__chip"
                          initial={{ opacity: 0, y: 10 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ delay: 0.1 + i * 0.08 }}
                          disabled={busy}
                          onClick={() => sendText(s)}
                        >
                          {s}
                        </motion.button>
                      ))}
                    </div>
                  </motion.div>
                )}

                {(scene.kind === 'card' || scene.kind === 'face') && (
                  <Viewfinder
                    key={scene.kind}
                    stream={camera.stream}
                    mode={scene.kind}
                    progress={faceProgress}
                    hint={scene.kind === 'face' && !facePassed ? faceHint : undefined}
                    passed={scene.kind === 'card' ? cardPassed : facePassed}
                    flash={flash}
                  />
                )}

                {scene.kind === 'questions' && question && questions && (
                  <motion.div key="questions" className="scene" exit={{ opacity: 0 }}>
                    <AnimatePresence mode="wait">
                      <QuestionCard
                        key={question.id}
                        index={qIndex}
                        total={questions.length}
                        label={t.questionOf(qIndex + 1, questions.length)}
                        text={question.text}
                        note={question.id === 'secret_word' ? t.secretNote : t.answerNote}
                        status={qStatus}
                        tries={tries}
                      />
                    </AnimatePresence>
                  </motion.div>
                )}

                {scene.kind === 'done' && (
                  <motion.div key="done" className="scene">
                    <Celebration
                      title={t.doneTitle}
                      items={[
                        { text: t.summaryCard(scene.room), state: 'done' },
                        scene.face ? { text: t.summaryFace, state: 'done' } : { text: t.summaryNoFace, state: 'off' },
                        { text: t.summaryAnswers(scene.answers), state: 'done' },
                        ...(scene.consent.voice ? [{ text: t.summaryVoice, state: 'later' as const }] : []),
                      ]}
                      note={t.summaryDelete}
                    />
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <div className="robotpage__actions">
              {scene.kind === 'done' && (
                <button
                  type="button"
                  className="btn btn--primary btn--big"
                  onClick={() => {
                    waitForLeave.current = true // do not greet the same person again right away
                    goToSleep()
                  }}
                >
                  {t.finish}
                </button>
              )}
              {scene.kind === 'registered' && (
                <>
                  <button type="button" className="btn btn--primary btn--big" onClick={() => navigate('/verify')}>
                    {t.openRoom}
                  </button>
                  <button type="button" className="btn btn--big" onClick={startChat}>
                    {t.choiceAsk}
                  </button>
                </>
              )}
              {(scene.kind === 'menu' || scene.kind === 'chat') && (
                <button
                  type="button"
                  className={`btn btn--big${keyboard ? ' btn--on' : ''}`}
                  aria-pressed={keyboard}
                  onClick={() => setKeyboard((k) => !k)}
                >
                  <KeyboardIcon /> {t.type}
                </button>
              )}
              {scene.kind === 'chat' && (
                <button type="button" className="btn btn--big" onClick={startCheckin}>
                  {t.choiceCheckIn}
                </button>
              )}
              {scene.kind !== 'menu' && scene.kind !== 'done' && (
                <button type="button" className="btn btn--big btn--quiet" onClick={toMenu}>
                  {t.startOver}
                </button>
              )}
              {(scene.kind === 'menu' || scene.kind === 'chat' || scene.kind === 'registered') && (
                <button type="button" className="btn btn--big btn--quiet" onClick={callStaff}>
                  {t.callStaff}
                </button>
              )}
            </div>
          </section>
        )}
      </div>

      <AnimatePresence>
        {keyboardOn && (
          <motion.div
            key={question ? `q-${question.id}` : 'free'}
            className="robotpage__keyboard"
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', stiffness: 300, damping: 32 }}
          >
            <OnScreenKeyboard
              lang={lang}
              onSend={question ? submitAnswer : sendText}
              onClose={() => setKeyboard(false)}
              onActivity={() => (lastSeen.current = Date.now())}
              disabled={busy}
              secret={question?.id === 'secret_word'}
              maxLength={question ? 80 : 500}
            />
          </motion.div>
        )}
      </AnimatePresence>

      <footer className="robotpage__foot">
        <span className={`mic${mic.speaking ? ' mic--on' : ''}`}>
          <span className="mic__bars" aria-hidden="true">
            {[0.15, 0.35, 0.55].map((th) => (
              <span key={th} style={{ opacity: mic.level > th ? 1 : 0.25 }} />
            ))}
          </span>
          {mic.speaking ? t.listening : t.privacy}
        </span>
        {(camera.error || mic.error || presence.error) && (
          <span className="err">{camera.error || mic.error || presence.error}</span>
        )}
        <button
          type="button"
          className="robotpage__agents-btn"
          onClick={(e) => {
            e.stopPropagation()
            setShowAgents((v) => !v)
          }}
        >
          {t.agents} {traces.length > 0 && <span className="count">{traces.length}</span>}
        </button>
        <Link to="/reception" className="robotpage__staff" onClick={(e) => e.stopPropagation()}>
          {t.staffLink}
        </Link>
      </footer>

      {/* Frames for presence, card and face are read from this hidden video; ?debug shows it. */}
      <div className={debug ? 'robotpage__debug' : 'robotpage__cam'}>
        <video ref={camera.videoRef} autoPlay playsInline muted />
        {debug && presence.last && (
          <p>
            faces {presence.last.faces} · size {presence.last.size.toFixed(2)} · x {presence.last.x.toFixed(2)} ·{' '}
            {presence.near ? 'near' : 'far'} · {presence.last.ms} ms · mic {mic.level.toFixed(2)} ({mic.device || '?'})
          </p>
        )}
      </div>

      <AnimatePresence>
        {showAgents && <AgentTrace entries={traces} title={t.agents} onClose={() => setShowAgents(false)} />}
      </AnimatePresence>

      {mic.needsTap && (
        <button type="button" className="tapstart" onClick={() => mic.resume()}>
          <span className="tapstart__title">{t.tapToStart}</span>
          <span className="meta">{t.tapNote}</span>
        </button>
      )}
    </main>
  )
}

function KeyboardIcon() {
  return (
    <svg className="btn__icon" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="2" y="6" width="20" height="12" rx="2" />
      <path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10" />
    </svg>
  )
}
