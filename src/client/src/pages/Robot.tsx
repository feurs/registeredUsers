import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { AnimatePresence, motion } from 'motion/react'
import RobotFace, { type Mood } from '../components/RobotFace'
import OnScreenKeyboard from '../components/OnScreenKeyboard'
import Sparkles from '../components/robot/Sparkles'
import AgentTrace, { type TraceEntry } from '../components/robot/AgentTrace'
import SettingsPanel from '../components/robot/SettingsPanel'
import { useCamera } from '../hooks/useCamera'
import { useMicLevel } from '../hooks/useMicLevel'
import { usePresence } from '../hooks/usePresence'
import { useSpeaker } from '../hooks/useSpeaker'
import { useSingleScreen } from '../hooks/useSingleScreen'
import {
  api,
  type AgentTrace as Trace,
  type ChatTurn,
  type Consent,
  type Lang,
  type Profile,
  type Question,
} from '../lib/api'
import { unlockAudio } from '../lib/audio'
import { TEXT, guessLang, isGreeting } from '../lib/robotText'
import '../components/robot/robot.css'
import './Robot.css'

/** Nobody close for this long = the person has left: the robot forgets everything and sleeps. */
/** Nobody in front of the camera for this long: the robot forgets everything and sleeps. */
const AWAY_MS = { default: 6_000, card: 20_000, typing: 30_000 }
/** The robot listens only while a face is in view (or was, this recently: people look down). */
const FACE_GRACE_MS = 2500
/** After this many failed voice samples the voice step is skipped. */
const VOICE_TRIES = 3
const CARD_GAP_MS = 300
/** Face check-in: a face this big (share of frame width), this close to the middle, held for 4 checks (~1.2 s). */
const FACE_MIN_SIZE = 0.13
const FACE_MAX_OFFSET = 0.18
const FACE_STEP = 0.25
/** Spoken face hints: not more often than this, and a repeated hint only after a longer wait. */
const HINT_GAP_MS = 3500
const HINT_REPEAT_MS = 7000
/** "Sorry, I did not catch that" at most this often (noise must not make the robot chatty). */
const DIDNT_HEAR_GAP_MS = 8000

/**
 * The robot's screen: only the robot, plus a keyboard for guests who cannot speak.
 * The robot talks (Piper TTS) and listens (Apertus speech-to-text); nothing is written on screen.
 *
 * First scenario: a guest who has just checked in at reception (and given consent there)
 * walks up. The robot offers to check them in with the robot, or to answer a question.
 * Robot check-in = room card -> face (with consent) -> two questions. Apertus agents
 * understand, phrase and check; the backend's code decides every step.
 * Staff controls (microphone, sensitivity, pause, agents) only with `/?staff`.
 */
type Scene =
  | { kind: 'menu' }
  | { kind: 'chat' }
  | { kind: 'card' }
  | { kind: 'face'; room: string; session: string; consent: Consent }
  | { kind: 'voice'; room: string; session: string; consent: Consent; face: boolean; phrase: string; tries: number }
  | { kind: 'questions'; room: string; session: string; consent: Consent; face: boolean }
  | { kind: 'done' }
  | { kind: 'registered' }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const short = (s: string) => (s.length > 40 ? `${s.slice(0, 38)}…` : s)

export default function Robot() {
  const [params] = useSearchParams()
  const debug = params.has('debug')
  const staff = debug || params.has('staff')
  const camera = useCamera({ autoStart: true })
  const screen = useSingleScreen() // another robot tab open = this one pauses
  const presence = usePresence(camera.grab, camera.active && screen.active)
  const speaker = useSpeaker()
  const [busy, setBusyState] = useState(false) // waiting for Apertus / the backend
  // Also as a ref: two utterances can arrive before React re-renders, only one may be handled.
  const busyRef = useRef(false)
  const setBusy = useCallback((b: boolean) => {
    busyRef.current = b
    setBusyState(b)
  }, [])
  const [awake, setAwake] = useState(false)
  const onHeard = useRef<(wav: string) => void>(() => {})
  // The robot listens only when someone is in front of it, and not while it talks or thinks (half duplex).
  const lastFaceAt = useRef(0)
  if (presence.last?.faces) lastFaceAt.current = Date.now()
  const someoneHere = Date.now() - lastFaceAt.current < FACE_GRACE_MS
  const mic = useMicLevel({
    ignore: !screen.active || !awake || !someoneHere || speaker.busy || busy,
    onUtterance: (wav) => onHeard.current(wav),
  })

  const [lang, setLangState] = useState<Lang>('en')
  const langRef = useRef<Lang>('en')
  const setLang = useCallback((l: Lang) => {
    langRef.current = l
    setLangState(l)
  }, [])
  /** Texts in the current language, read at call time (the language can change mid-handler). */
  const T = useCallback(() => TEXT[langRef.current], [])
  const t = TEXT[lang]

  const [scene, setScene] = useState<Scene>({ kind: 'menu' })
  // From the room card: A standard, B cannot hear or speak (text + keyboard), C cannot see (voice only).
  const [profile, setProfile] = useState<Profile | null>(null)
  const [chat, setChat] = useState<ChatTurn[]>([]) // context for the concierge agent, never shown
  const [keyboard, setKeyboard] = useState(false)
  const [traces, setTraces] = useState<TraceEntry[]>([])
  const [showAgents, setShowAgents] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [lastHeard, setLastHeard] = useState<string | null>(null)
  const [glad, setGlad] = useState(false) // short happy face after a success
  const [burst, setBurst] = useState(0)
  const [bigBurst, setBigBurst] = useState(false)
  // face
  const [faceProgress, setFaceProgress] = useState(0)
  const [facePassed, setFacePassed] = useState(false)
  // questions
  const [questions, setQuestions] = useState<Question[] | null>(null)
  const [qIndex, setQIndex] = useState(0)

  const lastSeen = useRef(0)
  const traceId = useRef(0)
  const waitForLeave = useRef(false) // after check-in, greet again only once the person has stepped away
  const capturing = useRef(false)
  const autoKeyboard = useRef(false) // keyboard opened by the robot for the secret word
  const lastHint = useRef({ text: '', at: 0 })
  const lastDidntHear = useRef(0)
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])

  const later = useCallback((ms: number, fn: () => void) => {
    timers.current.push(setTimeout(fn, ms))
  }, [])

  const { speak, stop: hush, prefetch } = speaker
  /** Say a line. `queue`: let the previous line finish first. `voice`: language of the text. */
  const [caption, setCaption] = useState({ id: 0, text: '' }) // the robot's last line, as text
  const say = useCallback(
    (text: string, { queue = false, voice }: { queue?: boolean; voice?: Lang } = {}) => {
      setCaption((c) => ({ id: c.id + 1, text }))
      speak(text, voice ?? langRef.current, { queue })
    },
    [speak],
  )
  const addTrace = useCallback((what: string, trace: Trace[]) => {
    setTraces((all) => [...all.slice(-30), { id: ++traceId.current, what, trace }])
  }, [])
  const cheer = useCallback(
    (big = false) => {
      setGlad(true)
      setBigBurst(big)
      setBurst((b) => b + 1)
      later(big ? 2500 : 1400, () => setGlad(false))
    },
    [later],
  )

  const resetFlow = useCallback(() => {
    hush()
    timers.current.forEach(clearTimeout)
    timers.current = []
    setBusy(false)
    setChat([])
    setFaceProgress(0)
    setFacePassed(false)
    setQuestions(null)
    setQIndex(0)
    setGlad(false)
    autoKeyboard.current = false
    lastHint.current = { text: '', at: 0 }
  }, [hush])

  const toMenu = useCallback(() => {
    resetFlow()
    setKeyboard(false)
    setScene({ kind: 'menu' })
    say(T().hello)
  }, [resetFlow, say, T])

  const wake = useCallback(() => {
    lastSeen.current = Date.now()
    if (awake) return
    setAwake(true)
    setTraces([])
    toMenu()
  }, [awake, toMenu])

  const goToSleep = useCallback(() => {
    // Privacy: the conversation and everything heard or typed is forgotten as soon as the guest leaves.
    resetFlow()
    setProfile(null)
    setCaption({ id: 0, text: '' })
    setAwake(false)
    setKeyboard(false)
    setShowAgents(false)
    setScene({ kind: 'menu' })
    setLang('en')
  }, [resetFlow, setLang])

  const { start: startMic } = mic
  useEffect(() => {
    startMic()
  }, [startMic])

  // Warm up the voices: the greeting then plays at once (Piper loads a voice on first use).
  useEffect(() => {
    prefetch(TEXT.en.hello, 'en')
    prefetch(TEXT.de.hello, 'de')
  }, [prefetch])

  // ---------- presence: wake up, stay awake, sleep ----------

  useEffect(() => {
    if (!screen.active && awake) goToSleep()
  }, [screen.active, awake, goToSleep])

  useEffect(() => {
    if (!screen.active) return
    if (!presence.near) {
      waitForLeave.current = false
      return
    }
    if (awake) lastSeen.current = Date.now()
    else if (!waitForLeave.current) wake()
  }, [presence.near, presence.last, awake, wake, screen.active])

  useEffect(() => {
    if (!awake) return
    const limit = keyboard ? AWAY_MS.typing : scene.kind === 'card' ? AWAY_MS.card : AWAY_MS.default
    const id = setInterval(() => {
      // Any face in view (not only a close one) keeps the robot awake; nobody there = sleep.
      if (Date.now() - lastFaceAt.current < 1000) lastSeen.current = Date.now()
      if (Date.now() - lastSeen.current > limit) goToSleep()
    }, 1000)
    return () => clearInterval(id)
  }, [awake, keyboard, scene.kind, goToSleep])

  // ---------- conversation ----------

  const startCheckin = useCallback(() => {
    resetFlow()
    setKeyboard(false)
    setScene({ kind: 'card' })
    say(T().cardPrompt)
  }, [resetFlow, say, T])

  /** The guest's command, spoken (audio) or typed (text). Rules and agents give signals, code decides. */
  const runCommand = async (input: { audio?: string; text?: string }) => {
    lastSeen.current = Date.now()
    setBusy(true)
    try {
      const r = await api.command({ ...input, history: chat.slice(-10), lang: langRef.current })
      addTrace(`${input.audio ? 'Heard' : 'Typed'}: “${short(r.text) || '—'}”`, r.trace)
      if (r.text) {
        setLastHeard(r.text)
        // Answer in the guest's language (only from real sentences, not single words).
        if (r.text.split(/\s+/).length >= 2) setLang(guessLang(r.text, langRef.current))
      }
      const tt = T()
      if (r.action === 'start_checkin') startCheckin()
      else if (r.action === 'refuse') say(tt.refuse[r.flag])
      else if (r.action === 'call_staff')
        say(tt.staff) // mock: the real robot pages the night staff
      else if (r.action === 'decline') say(tt.decline)
      else if (r.action === 'checkin_only')
        say(tt.checkinOnly) // hotel questions come later
      else if (r.action === 'answer') {
        setScene({ kind: 'chat' })
        say(r.reply, { voice: guessLang(r.reply, langRef.current) })
        setChat((c) => [...c, { role: 'guest', text: r.text }, { role: 'robot', text: r.reply }])
      } else if (r.action === 'not_heard') {
        if (Date.now() - lastDidntHear.current > DIDNT_HEAR_GAP_MS) {
          lastDidntHear.current = Date.now()
          say(tt.didntHear)
        }
      } else if (r.action === 'greet' || isGreeting(r.text))
        say(tt.greet) // Apertus router, regex as fallback
      else say(tt.clarify)
    } catch {
      say(T().error)
    } finally {
      setBusy(false)
    }
  }

  const question = scene.kind === 'questions' && questions ? questions[qIndex] : null

  /** After the face (or straight after the card): the voice, if the guest agreed, then the questions. */
  const afterFace = useCallback(
    (next: { room: string; session: string; consent: Consent }, face: boolean, who: Profile = 'A') => {
      if (next.consent.voice && who !== 'B') {
        const phrases = T().voicePhrases
        const phrase = phrases[Math.floor(Math.random() * phrases.length)]
        setScene({ kind: 'voice', ...next, face, phrase, tries: 0 })
        say(T().voiceIntro(phrase), { queue: true })
      } else {
        setScene({ kind: 'questions', ...next, face })
        say(T().questionsIntro, { queue: true })
      }
    },
    [say, T],
  )

  /** Check-in step "voice": the guest reads a sentence; only the speaker embedding is kept. */
  const submitVoice = async (wav: string) => {
    if (scene.kind !== 'voice') return
    const current = scene
    setBusy(true)
    try {
      const r = await api.enrollVoice(current.session, wav)
      addTrace('Voice sample', r.saved ? r.trace : [{ agent: 'voice', result: r.reason, ms: 0, fallback: false }])
      const next = { room: current.room, session: current.session, consent: current.consent, face: current.face }
      if (r.saved) {
        cheer()
        say(T().voiceSaved)
        setScene({ kind: 'questions', ...next })
        say(T().questionsIntro, { queue: true })
      } else if (current.tries + 1 < VOICE_TRIES) {
        setScene({ ...current, tries: current.tries + 1 })
        say(T().voiceRetry)
      } else {
        say(T().voiceSkip)
        setScene({ kind: 'questions', ...next })
        say(T().questionsIntro, { queue: true })
      }
    } catch (e) {
      if (/expired|checked out|consent/i.test((e as Error).message)) {
        say(T().cardBad)
        setScene({ kind: 'card' })
      } else say(T().error)
    } finally {
      setBusy(false)
    }
  }

  // Speech: the microphone hook cuts an utterance at the guest's pause and hands it over here.
  onHeard.current = async (wav: string) => {
    if (!awake || busyRef.current || scene.kind === 'card' || scene.kind === 'face') return
    lastSeen.current = Date.now()
    if (scene.kind === 'voice') return void submitVoice(wav)
    if (scene.kind !== 'questions') return void runCommand({ audio: wav })
    if (!question) return
    if (question.id === 'secret_word' && profile !== 'C') {
      say(T().typeSecret) // said out loud by mistake: ask to type it, and do not process it
      return
    }
    // The open question: transcript -> answer; the same audio -> one more voice sample.
    setBusy(true)
    let text = ''
    try {
      const r = await api.hear(wav)
      text = r.text.trim()
      addTrace(`Heard (answer ${qIndex + 1})`, r.trace)
    } catch {
      setBusy(false)
      say(T().error)
      return
    }
    setBusy(false)
    setLastHeard(text)
    if (!text) return say(T().didntHear)
    submitAnswer(text, wav)
  }

  // Test hook (only with ?debug): feed a WAV (base64) as if the guest had said it.
  useEffect(() => {
    if (!debug) return
    const w = window as unknown as { robotHear?: (wav: string) => void }
    w.robotHear = (wav) => onHeard.current(wav)
    return () => void delete w.robotHear
  }, [debug])

  const onTyped = (text: string) => {
    lastSeen.current = Date.now()
    if (scene.kind === 'questions') {
      if (question) submitAnswer(text)
    } else if (scene.kind !== 'card' && scene.kind !== 'face' && scene.kind !== 'voice') runCommand({ text })
  }

  // ---------- check-in step 1: room card ----------

  const { grab } = camera
  useEffect(() => {
    if (!awake || scene.kind !== 'card' || !camera.active) return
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
              say(T().cardBad)
            }
            if (r.found && r.valid) {
              lastSeen.current = Date.now()
              setProfile(r.profile)
              if (r.profile === 'B') setKeyboard(true) // text on screen + keyboard from now on
              if (r.profile === 'C') setKeyboard(false) // voice only
              cheer()
              say(T().cardOk(r.room))
              if (r.registered || r.next === 'verify') {
                setScene({ kind: 'registered' })
                say(T().registered, { queue: true })
              } else if (r.next === 'enroll') {
                setScene({ kind: 'face', room: r.room, session: r.session, consent: r.consent })
                say(T().faceIntro, { queue: true })
              } else {
                say(T().noFace, { queue: true })
                afterFace({ room: r.room, session: r.session, consent: r.consent }, false, r.profile)
              }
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
  }, [awake, scene.kind, camera.active, grab, say, cheer, T, afterFace])

  // ---------- check-in step 2: face, taken automatically once it holds still ----------

  useEffect(() => {
    if (scene.kind !== 'face' || facePassed || capturing.current) return
    const p = presence.last
    if (!p) return
    const tt = T()
    let hint = ''
    if (p.faces === 0) hint = tt.faceNone
    else if (p.faces > 1) hint = tt.faceMany
    else if (p.size < FACE_MIN_SIZE) hint = tt.faceFar
    else if (Math.abs(p.x - 0.5) > FACE_MAX_OFFSET) hint = tt.faceCenter
    const now = Date.now()
    const last = lastHint.current
    // Spoken guidance instead of text: only when the robot is quiet, and not too often.
    if (hint && !speaker.busy && now - last.at > (hint === last.text ? HINT_REPEAT_MS : HINT_GAP_MS)) {
      lastHint.current = { text: hint, at: now }
      say(hint)
    }
    const next = hint ? Math.max(0, faceProgress - FACE_STEP) : Math.min(1, faceProgress + FACE_STEP)
    setFaceProgress(next)
    if (next < 1) return

    capturing.current = true
    const image = grab()
    const current = scene
    ;(async () => {
      try {
        if (!image) throw new Error('no frame')
        await api.enroll(current.session, image)
        setFacePassed(true)
        cheer()
        say(T().faceSaved)
        afterFace({ room: current.room, session: current.session, consent: current.consent }, true, profile ?? 'A')
      } catch (e) {
        if (/expired|checked out|consent/i.test((e as Error).message)) {
          say(T().cardBad)
          setScene({ kind: 'card' })
        } else {
          say(T().faceRetry)
          setFaceProgress(0)
        }
      } finally {
        capturing.current = false
      }
    })()
    // Runs once per presence reading (about 3 times a second), not on every state change.
  }, [presence.last]) // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- check-in step 3: two questions (code picks, Apertus phrases, checks and hears) ----------

  useEffect(() => {
    if (scene.kind !== 'questions' || questions) return
    let cancelled = false
    setBusy(true)
    api
      .enrollQuestions(scene.session, langRef.current)
      .then((r) => {
        if (cancelled) return
        addTrace('Check-in questions', r.trace)
        setQuestions(r.questions)
        setQIndex(0)
      })
      .catch(() => !cancelled && say(T().error))
      .finally(() => !cancelled && setBusy(false))
    return () => {
      cancelled = true
    }
  }, [scene, questions, addTrace, say, T])

  // Each new question: the secret word is typed (nobody should overhear it), the other one is spoken.
  useEffect(() => {
    if (!question) return
    if (question.id === 'secret_word' && profile === 'C') {
      say(T().secretPromptSpoken, { queue: true }) // cannot see the keyboard: a short phrase, said quietly
    } else if (question.id === 'secret_word') {
      autoKeyboard.current = profile !== 'B'
      setKeyboard(true)
      say(profile === 'B' ? T().secretPromptText : T().secretPrompt, { queue: true })
    } else {
      if (profile === 'B') setKeyboard(true)
      say(question.text, { queue: true })
    }
  }, [question?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const submitAnswer = async (answer: string, wav?: string) => {
    if (scene.kind !== 'questions' || !questions || !question) return
    lastSeen.current = Date.now()
    setBusy(true)
    try {
      const r = await api.enrollAnswer(scene.session, question.id, answer, langRef.current)
      // The answer itself never goes into the trace: it may be the secret word.
      addTrace(`Answer ${qIndex + 1}`, r.trace)
      if (r.status === 'ok') {
        if (wav && scene.consent.voice) {
          // The spoken answer is a second voice sample (the template averages them).
          api
            .enrollVoice(scene.session, wav)
            .then((v) => v.saved && addTrace('Voice sample (answer)', v.trace))
            .catch(() => {})
        }
        if (question.id === 'secret_word' && autoKeyboard.current) {
          autoKeyboard.current = false
          setKeyboard(false)
        }
        if (qIndex + 1 < questions.length) {
          cheer()
          say(T().thanks[qIndex % T().thanks.length])
          setQIndex((i) => i + 1)
        } else {
          setKeyboard(false)
          setScene({ kind: 'done' })
          cheer(true)
          say(T().done)
          waitForLeave.current = true // when this guest steps away and comes back: a fresh greeting
        }
      } else {
        const reason = r.reason ?? 'unclear'
        const tt = T()
        say(reason in tt.refuse ? tt.refuse[reason as keyof typeof tt.refuse] : (tt.retry[reason] ?? tt.retry.unclear))
      }
    } catch (e) {
      if (/expired|checked out/i.test((e as Error).message)) {
        say(T().cardBad)
        setScene({ kind: 'card' })
      } else say(T().error)
    } finally {
      setBusy(false)
    }
  }

  // ---------- look ----------

  const mood: Mood = !awake
    ? 'sleep'
    : busy
      ? 'thinking'
      : speaker.speaking
        ? 'talking'
        : glad || scene.kind === 'done'
          ? 'happy'
          : 'awake'
  // Raw camera image: the person on the image's left stands on the robot's left, which is
  // the viewer's right, so the eyes move the other way.
  const look = presence.last?.faces ? (0.5 - presence.last.x) * 2.4 : 0
  const typingSecret = question?.id === 'secret_word' && profile !== 'C'
  const listening =
    awake && someoneHere && !busy && !speaker.busy && scene.kind !== 'card' && scene.kind !== 'face' && !typingSecret
  const keyboardOn =
    awake && keyboard && profile !== 'C' && scene.kind !== 'card' && scene.kind !== 'face' && scene.kind !== 'voice'
  // Text on screen for guests who cannot hear (type B), and for anyone who chose the keyboard.
  const showCaption = awake && !!caption.text && (profile === 'B' || keyboard)

  return (
    <main
      className={`robotpage robotpage--voice ${awake ? 'robotpage--awake' : 'robotpage--asleep'}${keyboardOn ? ' robotpage--typing' : ''}`}
      onPointerDown={() => {
        unlockAudio()
        if (awake) lastSeen.current = Date.now()
      }}
      onClick={() => {
        if (!screen.active) screen.claim()
        else if (!awake) wake()
      }}
    >
      {staff && (
        <nav className="staffbar" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className={`sound${showSettings ? ' sound--active' : ''}`}
            aria-label={t.settings}
            title={t.settings}
            onClick={() => setShowSettings((v) => !v)}
          >
            <GearIcon />
          </button>
          <button type="button" className="robotpage__agents-btn" onClick={() => setShowAgents((v) => !v)}>
            {t.agents} {traces.length > 0 && <span className="count">{traces.length}</span>}
          </button>
          <Link to="/guests" className="robotpage__staff">
            Test guests
          </Link>
          <Link to="/reception" className="robotpage__staff">
            {t.staffLink}
          </Link>
        </nav>
      )}

      <div className="robotpage__stage">
        <section className="robotpage__avatar">
          <Sparkles burst={burst} big={bigBurst} />
          <RobotFace
            mood={mood}
            look={look}
            level={mic.speaking ? mic.level : 0}
            hearing={mic.speaking}
            listening={listening}
          />
          <AnimatePresence mode="wait">
            {showCaption && (
              <motion.p
                key={caption.id}
                className="caption"
                aria-live="polite"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, transition: { duration: 0.12 } }}
              >
                {caption.text}
              </motion.p>
            )}
          </AnimatePresence>
          {scene.kind === 'face' && !facePassed && (
            <motion.span
              className="faceprogress"
              aria-hidden="true"
              animate={{ scaleX: faceProgress }}
              transition={{ type: 'spring', stiffness: 120, damping: 20 }}
            />
          )}
        </section>
      </div>

      {awake && profile !== 'C' && scene.kind !== 'card' && scene.kind !== 'face' && scene.kind !== 'voice' && (
        <motion.button
          type="button"
          className={`kbd-fab${keyboardOn ? ' kbd-fab--on' : ''}`}
          aria-label={t.keyboard}
          aria-pressed={keyboardOn}
          initial={{ scale: 0, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ type: 'spring', stiffness: 300, damping: 20, delay: 0.3 }}
          whileTap={{ scale: 0.92 }}
          onClick={() => {
            autoKeyboard.current = false
            setKeyboard((k) => !k)
          }}
        >
          <KeyboardIcon />
        </motion.button>
      )}

      <AnimatePresence>
        {keyboardOn && (
          <motion.div
            key={question ? `q-${question.id}` : 'free'}
            className="robotpage__keyboard"
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', stiffness: 300, damping: 32 }}
            onClick={(e) => e.stopPropagation()}
          >
            <OnScreenKeyboard
              lang={lang}
              onSend={onTyped}
              onClose={() => setKeyboard(false)}
              onActivity={() => (lastSeen.current = Date.now())}
              disabled={busy}
              secret={typingSecret}
              maxLength={question ? 80 : 500}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Frames for presence, card and face are read from this hidden video; ?debug shows it. */}
      <div className={debug ? 'robotpage__debug' : 'robotpage__cam'}>
        <video ref={camera.videoRef} autoPlay playsInline muted />
        {debug && presence.last && (
          <p>
            faces {presence.last.faces} · size {presence.last.size.toFixed(2)} · x {presence.last.x.toFixed(2)} ·{' '}
            {presence.near ? 'near' : 'far'} · scene {scene.kind} · mic {mic.device || '?'}
          </p>
        )}
        {(camera.error || mic.error || presence.error) && (
          <p className="err">{camera.error || mic.error || presence.error}</p>
        )}
      </div>

      <AnimatePresence>
        {showSettings && (
          <SettingsPanel
            t={t}
            devices={mic.devices}
            deviceId={mic.deviceId}
            onDevice={mic.choose}
            sensitivity={mic.sensitivity}
            onSensitivity={mic.setSensitivity}
            pauseMs={mic.pauseMs}
            onPause={mic.setPauseMs}
            level={mic.level}
            threshold={mic.threshold}
            hearing={mic.speaking}
            robotBusy={speaker.busy || busy}
            nobody={!awake || !someoneHere}
            lastHeard={lastHeard}
            voiceOn={speaker.enabled}
            onVoice={speaker.toggle}
            lang={lang}
            onLang={(l) => {
              setLang(l)
              if (awake && scene.kind === 'menu') say(TEXT[l].hello)
            }}
            onClose={() => setShowSettings(false)}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showAgents && <AgentTrace entries={traces} title={t.agents} onClose={() => setShowAgents(false)} />}
      </AnimatePresence>

      {!screen.active && (
        <div className="paused" aria-live="polite">
          <span className="paused__icon" aria-hidden="true">
            ❚❚
          </span>
          <span>{t.paused}</span>
        </div>
      )}

      {mic.needsTap && (
        <button type="button" className="tapstart" onClick={() => unlockAudio()}>
          <span className="tapstart__icon" aria-hidden="true">
            <SoundIcon />
          </span>
          <span className="tapstart__title">{t.tapToStart}</span>
          <span className="meta">{t.tapNote}</span>
        </button>
      )}
    </main>
  )
}

function GearIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1" />
    </svg>
  )
}

function SoundIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" />
      <path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" />
    </svg>
  )
}

function KeyboardIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="2" y="6" width="20" height="12" rx="2" />
      <path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10" />
    </svg>
  )
}
