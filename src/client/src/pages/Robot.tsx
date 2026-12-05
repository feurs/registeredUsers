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
  type VerifyStatus,
} from '../lib/api'
import { unlockAudio } from '../lib/audio'
import { playCue, preloadSounds } from '../lib/sounds'
import { TEXT, guessLang, isGreeting } from '../lib/robotText'
import '../components/robot/robot.css'
import './Robot.css'

/** Nobody in front of the camera for this long: the robot forgets everything and sleeps. */
const AWAY_MS = { default: 6_000, card: 20_000, typing: 30_000 }
/** The robot listens only while a face is in view (or was, this recently: people look down). */
const FACE_GRACE_MS = 2500
/** After this many failed voice samples the voice step is skipped. */
const VOICE_TRIES = 3
const CARD_GAP_MS = 300
/** Face frames for the verification (liveness + match), about 6 a second. */
const VERIFY_GAP_MS = 160
/** The "your turn" sound at most this often. */
const LISTEN_CUE_GAP_MS = 2500
/** Showing the card: back to the start after this long without a card. */
const CARD_TIMEOUT_MS = 20_000
/** A verified guest who steps away (no close face this long) loses the verification. */
const TOKEN_AWAY_MS = 2000
/** Face check-in: a face this big (share of frame width), this close to the middle, held for 4 checks (~1.2 s). */
const FACE_MIN_SIZE = 0.13
const FACE_MAX_OFFSET = 0.18
const FACE_STEP = 0.25
/** Spoken face hints: not more often than this, and a repeated hint only after a longer wait. */
const HINT_GAP_MS = 3500
const HINT_REPEAT_MS = 7000
/** "Sorry, I did not catch that" at most this often (noise must not make the robot chatty). */
const DIDNT_HEAR_GAP_MS = 8000
/** TEMPORARY, for testing: show on screen what the robot heard. Set to false for the demo. */
const SHOW_HEARD = true
const HEARD_SHOWN_MS = 8000

/**
 * The robot's screen: only the robot, plus a keyboard for guests who cannot speak.
 * The robot talks (Piper TTS) and listens (Apertus speech-to-text); nothing is written on screen.
 *
 * The robot greets ("How can I help?") and waits. Two things a guest can do:
 *  - check in with the robot: room card -> face (with consent) -> voice -> two questions;
 *  - ask about their stay (check-out, room, breakfast): answered only after code verified the
 *    guest: room card -> face with a head-turn liveness check -> voice (the question itself,
 *    or a phrase) -> token -> the stay agent answers from this guest's booking only.
 * Apertus agents understand, phrase and check; the backend's code decides every step.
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
  // asking about the stay: verify first
  | { kind: 'qcard' }
  | { kind: 'qface'; session: string; voiceNeeded: boolean; status: VerifyStatus | null }
  | { kind: 'qvoice'; session: string; phrase: string }
  // lost key: who is it (room + surname, no card), then the same face + voice check, then a spare key
  | { kind: 'lostid'; tries: number }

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
  const lastNearAt = useRef(0)
  // Updated per new presence reading, not per render: a stalled camera must not keep the robot awake.
  useEffect(() => {
    if (presence.last?.faces) lastFaceAt.current = Date.now()
    if (presence.last?.near) lastNearAt.current = Date.now()
  }, [presence.last])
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
  const [lastHeard, setLastHeardState] = useState<string | null>(null)
  const [heardAt, setHeardAt] = useState(0)
  const setLastHeard = useCallback((text: string) => {
    setLastHeardState(text)
    setHeardAt(Date.now())
  }, [])
  const [glad, setGlad] = useState(false) // short happy face after a success
  const [burst, setBurst] = useState(0)
  const [bigBurst, setBigBurst] = useState(false)
  // face
  const [faceProgress, setFaceProgress] = useState(0)
  const [facePassed, setFacePassed] = useState(false)
  // questions
  const [questions, setQuestions] = useState<Question[] | null>(null)
  const [qIndex, setQIndex] = useState(0)

  // Questions about the stay: the token proves code verified this guest (kept until they leave).
  const token = useRef<string | null>(null)
  const pending = useRef<{ text: string; audio?: string } | null>(null) // the question asked before verifying
  const voiceOk = useRef(false)
  const purpose = useRef<'question' | 'key'>('question') // what the verification is for
  const lastStep = useRef(-1)
  const lastCue = useRef(0)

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
  /** A line that reports a failure: the error sound, then the words. */
  const sayError = useCallback(
    (text: string, opts: { queue?: boolean } = {}) => {
      const ms = playCue('error')
      // Words as the sound fades, not over it.
      if (ms) later(Math.round(ms * 0.8), () => say(text, { ...opts, queue: true }))
      else say(text, { ...opts, queue: true })
    },
    [say, later],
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

  const epoch = useRef(0) // bumps on every reset: late answers from an earlier conversation are dropped
  const resetFlow = useCallback(() => {
    epoch.current++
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
    token.current = null
    pending.current = null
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

  // Warm up the voices (Piper loads a voice on first use) and the sound files.
  useEffect(() => {
    preloadSounds()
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
    const limit = keyboard
      ? AWAY_MS.typing
      : scene.kind === 'card' || scene.kind === 'qcard'
        ? AWAY_MS.card
        : AWAY_MS.default
    const id = setInterval(() => {
      // Any face in view (not only a close one) keeps the robot awake; nobody there = sleep.
      if (Date.now() - lastFaceAt.current < 1000) lastSeen.current = Date.now()
      if (Date.now() - lastSeen.current > limit) goToSleep()
    }, 1000)
    return () => clearInterval(id)
  }, [awake, keyboard, scene.kind, goToSleep])

  useEffect(() => {
    if (!awake) return
    const id = setInterval(() => {
      if (token.current && Date.now() - lastNearAt.current > TOKEN_AWAY_MS) {
        token.current = null // the next person must not inherit this guest's verification
        setChat([])
        if (scene.kind === 'chat') setScene({ kind: 'menu' })
      }
    }, 500)
    return () => clearInterval(id)
  }, [awake, scene.kind])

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
      const my = epoch.current
      const r = await api.command({
        ...input,
        history: chat.slice(-10),
        lang: langRef.current,
        context: token.current ? 'chat' : 'menu',
      })
      if (my !== epoch.current) return
      addTrace(`${input.audio ? 'Heard' : 'Typed'}: “${short(r.text) || '—'}”`, r.trace)
      if (input.audio) setLastHeard(r.text) // empty = "(nothing clear)"
      if (r.text) {
        // Answer in the guest's language (only from real sentences, not single words).
        if (r.text.split(/\s+/).length >= 2) setLang(guessLang(r.text, langRef.current))
      }
      const tt = T()
      if (r.action === 'start_checkin') startCheckin()
      else if (r.action === 'refuse') say(tt.refuse[r.flag])
      else if (r.action === 'call_staff')
        say(tt.staff) // mock: the real robot pages the night staff
      else if (r.action === 'decline') say(tt.decline)
      else if (r.action === 'question') {
        setBusy(false)
        await handleQuestion(r.text, input.audio)
      } else if (r.action === 'lost_key') startLostKey()
      else if (r.action === 'not_heard') {
        if (Date.now() - lastDidntHear.current > DIDNT_HEAR_GAP_MS) {
          lastDidntHear.current = Date.now()
          say(tt.didntHear)
        }
      } else if (r.action === 'greet' || isGreeting(r.text))
        say(tt.greet) // Apertus router, regex as fallback
      else say(tt.clarify)
    } catch {
      sayError(T().error)
    } finally {
      setBusy(false)
    }
  }

  /** A question about the stay: answered at once if this guest is verified, else verify first. */
  /** Lost key: no card, so the guest says or types their room number and surname. */
  const startLostKey = () => {
    pending.current = null
    purpose.current = 'key'
    setScene({ kind: 'lostid', tries: 0 })
    setKeyboard(profile !== 'C') // typing works too (and is all a guest who cannot speak has)
    say(T().lostAsk)
  }

  const identifyLost = async (input: { audio?: string; text?: string }) => {
    if (scene.kind !== 'lostid') return
    const tries = scene.tries
    setBusy(true)
    try {
      const my = epoch.current
      const r = await api.lostIdentify(input)
      if (my !== epoch.current) return
      if (r.trace) addTrace('Lost key: who is it?', r.trace)
      setLastHeard('•••') // a name and room: not for the screen
      if (r.found && r.next === 'verify') {
        setProfile(r.profile)
        setKeyboard(false)
        voiceOk.current = !r.voice_needed
        lastStep.current = -1
        say(T().lostThanks)
        setScene({ kind: 'qface', session: r.session, voiceNeeded: r.voice_needed, status: null })
      } else if (r.found) {
        setScene({ kind: 'menu' })
        say(T().seeReception) // no face template: the robot cannot verify this guest
      } else if (r.reason === 'not_heard') say(T().didntHear)
      else if (r.reason !== 'too_many' && tries + 1 < 3) {
        setScene({ kind: 'lostid', tries: tries + 1 })
        say(T().lostRetry)
      } else {
        setKeyboard(false)
        setScene({ kind: 'menu' })
        sayError(T().lostNotFound)
      }
    } catch {
      sayError(T().error)
    } finally {
      setBusy(false)
    }
  }

  const handleQuestion = async (text: string, audio?: string) => {
    purpose.current = 'question'
    if (token.current) return askVerified(text)
    pending.current = { text, audio }
    setScene({ kind: 'qcard' })
    say(T().askCard)
  }

  /** Ask the stay agent with the token. It sees this guest's booking only. */
  const askVerified = async (text: string, queue = false) => {
    if (!token.current) return
    setBusy(true)
    try {
      const my = epoch.current
      const r = await api.ask(token.current, text, langRef.current)
      if (my !== epoch.current) return // the guest left meanwhile: never speak their booking to someone else
      addTrace(`Asked: “${short(text)}”`, r.trace)
      setScene({ kind: 'chat' })
      if (r.action === 'refuse') say(T().refuse[r.flag], { queue })
      else {
        say(r.reply, { queue, voice: guessLang(r.reply, langRef.current) })
        setChat((c) => [...c, { role: 'guest', text }, { role: 'robot', text: r.reply }])
      }
    } catch (e) {
      if (/verified|expired|401/i.test((e as Error).message)) {
        token.current = null // the check expired: verify again
        pending.current = { text }
        setScene({ kind: 'qcard' })
        say(T().askAgain, { queue })
      } else sayError(T().error, { queue })
    } finally {
      setBusy(false)
    }
  }

  /** Code decides: face (match + liveness) and, if a voice template exists, the voice. */
  const completeVerification = async (session: string) => {
    setBusy(true)
    try {
      const my = epoch.current
      const r = await api.verifyComplete(session)
      if (my !== epoch.current) return
      addTrace('Verification', [
        { agent: 'code: face + liveness', result: r.face ? 'pass' : 'fail', ms: 0, fallback: false },
        { agent: 'code: voice', result: r.voice ? 'pass' : 'fail', ms: 0, fallback: false },
      ])
      if (r.verified && r.token) {
        token.current = r.token
        if (purpose.current === 'key') {
          // Mock key dispenser: the backend records a single-use spare key for this guest's room.
          const key = await api.spareKey(r.token)
          if (my !== epoch.current) return
          addTrace('Spare key', [
            { agent: 'code: key issued', result: `room ${key.room}, single use`, ms: 0, fallback: false },
          ])
          cheer(true)
          say(T().keyIssued(key.room))
          setScene({ kind: 'chat' })
          return
        }
        cheer()
        say(T().verified)
        const q = pending.current
        pending.current = null
        setBusy(false)
        if (q) await askVerified(q.text, true)
        else setScene({ kind: 'chat' })
      } else failVerification()
    } catch {
      failVerification()
    } finally {
      setBusy(false)
    }
  }

  const failVerification = () => {
    pending.current = null
    setScene({ kind: 'menu' })
    sayError(T().verifyFailed)
  }

  /** Voice for the verification: the question itself if it was spoken, or a phrase on request. */
  const checkVoice = async (session: string, wav: string) => {
    const r = await api.verifyVoice(session, wav)
    if (r.trace) addTrace('Voice check', r.trace)
    if (r.match || !r.needed) voiceOk.current = true
    return r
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
      } else if (current.tries + 1 < VOICE_TRIES) {
        setScene({ ...current, tries: current.tries + 1 })
        say(T().voiceRetry)
      } else {
        say(T().voiceSkip)
        setScene({ kind: 'questions', ...next })
      }
    } catch (e) {
      if (/expired|checked out|consent/i.test((e as Error).message)) {
        sayError(T().cardBad)
        setScene({ kind: 'card' })
      } else sayError(T().error)
    } finally {
      setBusy(false)
    }
  }

  // Speech: the microphone hook cuts an utterance at the guest's pause and hands it over here.
  onHeard.current = async (wav: string) => {
    if (!awake || busyRef.current) return
    if (scene.kind === 'card' || scene.kind === 'face' || scene.kind === 'qcard' || scene.kind === 'qface') return
    lastSeen.current = Date.now()
    if (scene.kind === 'voice') return void submitVoice(wav)
    if (scene.kind === 'lostid') return void identifyLost({ audio: wav })
    if (scene.kind === 'qvoice') {
      const { session, phrase } = scene
      setBusy(true)
      try {
        const r = await checkVoice(session, wav)
        setBusy(false)
        if (voiceOk.current) return void completeVerification(session)
        if ((r.tries_left ?? 0) > 0) say(profile === 'C' ? T().repeatAfter(phrase) : T().voiceRetry)
        else failVerification()
      } catch {
        setBusy(false)
        failVerification()
      }
      return
    }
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
      sayError(T().error)
      return
    }
    setBusy(false)
    setLastHeard('•••') // check-in answers are secrets for later checks: never on screen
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
    } else if (scene.kind === 'lostid') identifyLost({ text })
    else if (!['card', 'face', 'voice', 'qcard', 'qface', 'qvoice'].includes(scene.kind)) runCommand({ text })
  }

  // ---------- check-in step 1: room card ----------

  const { grab } = camera
  useEffect(() => {
    if (!awake || (scene.kind !== 'card' && scene.kind !== 'qcard') || !camera.active) return
    const forQuestion = scene.kind === 'qcard'
    const startedAt = Date.now()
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
              sayError(T().cardBad)
            }
            if (r.found && r.valid) {
              lastSeen.current = Date.now()
              setProfile(r.profile)
              if (r.profile === 'B') setKeyboard(true) // text on screen + keyboard from now on
              if (r.profile === 'C') setKeyboard(false) // voice only
              cheer()
              playCue('qr') // the room card was read
              say(T().cardOk(r.room))
              if (forQuestion && r.next === 'verify') {
                // Verify for the question: face with liveness now, then the voice saying fresh digits.
                voiceOk.current = !r.voice_needed
                lastStep.current = -1
                setScene({ kind: 'qface', session: r.session, voiceNeeded: r.voice_needed, status: null })
                return
              }
              if (forQuestion && r.registered) {
                // Checked in, but without a face template: the robot cannot verify them.
                pending.current = null
                setScene({ kind: 'menu' })
                say(T().seeReception, { queue: true })
                return
              }
              if (forQuestion) say(T().notCheckedIn, { queue: true }) // not enrolled: check in first
              if (r.registered || r.next === 'verify' || r.next === 'registered') {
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
        if (Date.now() - startedAt > CARD_TIMEOUT_MS) {
          // No card in sight: do not keep asking forever while someone stands there.
          pending.current = null
          setScene({ kind: 'menu' })
          say(T().cardTimeout)
          return
        }
        await sleep(Math.max(0, CARD_GAP_MS - (performance.now() - started)))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [awake, scene.kind, camera.active, grab, say, cheer, T, afterFace]) // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- questions: face with liveness (head turns), streamed to the backend ----------

  useEffect(() => {
    if (!awake || scene.kind !== 'qface' || !camera.active) return
    const { session, voiceNeeded } = scene
    let cancelled = false
    ;(async () => {
      while (!cancelled) {
        const started = performance.now()
        const image = grab()
        if (image) {
          try {
            const r = await api.verifyFrame(session, image)
            if (cancelled) return
            const st = r.status
            lastSeen.current = Date.now()
            if (st.state === 'running' && st.step !== lastStep.current) {
              // Spoken guidance for each step of the challenge: look, turn, turn, look.
              lastStep.current = st.step
              const pose = st.steps[st.step]
              const tt = T()
              if (st.step === 0)
                say(tt.verifyLook, { queue: true }) // after "Room 214, thank you"
              else say(pose === 'left' ? tt.turnLeft : pose === 'right' ? tt.turnRight : tt.lookBack)
              if (pose === 'left' || pose === 'right') {
                // The turning sound plays while the guest turns: right after the instruction, not over it.
                const step = st.step
                speaker.whenQuiet().then(() => {
                  if (!cancelled && lastStep.current === step) playCue('turn')
                })
              }
            }
            if (st.state === 'accepted') {
              cheer()
              if (voiceNeeded && !voiceOk.current) {
                // A fresh sentence to read aloud: shown on screen, or spoken for a guest who cannot see.
                const { text } = await api.verifyPhrase(session, langRef.current)
                if (cancelled) return
                setScene({ kind: 'qvoice', session, phrase: text })
                say(profile === 'C' ? T().repeatAfter(text) : T().readAloud)
              } else completeVerification(session)
              return
            }
            if (st.state === 'rejected') {
              addTrace('Face check', [{ agent: 'code: face + liveness', result: 'rejected', ms: 0, fallback: false }])
              failVerification()
              return
            }
          } catch {
            failVerification()
            return
          }
        }
        await sleep(Math.max(0, VERIFY_GAP_MS - (performance.now() - started)))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [awake, scene, camera.active, grab]) // eslint-disable-line react-hooks/exhaustive-deps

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
          sayError(T().cardBad)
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
      .catch(() => {
        if (cancelled) return
        sayError(T().error)
        setScene({ kind: 'card' }) // session gone (e.g. expired): show the card again
      })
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
          later(1800, () => say(T().done)) // after the jingle
          waitForLeave.current = true // when this guest steps away and comes back: a fresh greeting
        }
      } else {
        const reason = r.reason ?? 'unclear'
        const tt = T()
        say(reason in tt.refuse ? tt.refuse[reason as keyof typeof tt.refuse] : (tt.retry[reason] ?? tt.retry.unclear))
      }
    } catch (e) {
      if (/expired|checked out/i.test((e as Error).message)) {
        sayError(T().cardBad)
        setScene({ kind: 'card' })
      } else sayError(T().error)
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
    awake &&
    someoneHere &&
    !busy &&
    !speaker.busy &&
    !['card', 'face', 'qcard', 'qface'].includes(scene.kind) &&
    !typingSecret
  const keyboardOn =
    awake && keyboard && profile !== 'C' && !['card', 'face', 'voice', 'qcard', 'qface', 'qvoice'].includes(scene.kind)
  // "Your turn": a short synth cue each time the robot starts listening (after it has spoken).
  useEffect(() => {
    if (!listening || profile === 'B') return // B cannot hear it; the caption says what to do
    if (Date.now() - lastCue.current < LISTEN_CUE_GAP_MS) return
    lastCue.current = Date.now()
    playCue('listen')
  }, [listening]) // eslint-disable-line react-hooks/exhaustive-deps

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
          <AnimatePresence>
            {scene.kind === 'qvoice' && profile !== 'C' && (
              <motion.div
                key={scene.phrase}
                className="readcard"
                initial={{ opacity: 0, y: 16, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, transition: { duration: 0.15 } }}
                transition={{ type: 'spring', stiffness: 300, damping: 24 }}
              >
                <span className="readcard__label">{t.readLabel}</span>
                <span className="readcard__text">{scene.phrase}</span>
              </motion.div>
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

      <AnimatePresence>
        {SHOW_HEARD && awake && lastHeard !== null && Date.now() - heardAt < HEARD_SHOWN_MS && (
          <motion.p
            key={heardAt}
            className="heard"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
          >
            <span className="heard__label">Heard</span> {lastHeard ? `“${lastHeard}”` : '(nothing clear)'}
          </motion.p>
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
