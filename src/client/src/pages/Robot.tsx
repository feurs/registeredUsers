import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { AnimatePresence, motion } from 'motion/react'
import RobotFace, { type FaceState, type Turn } from '../components/RobotFace'
import OnScreenKeyboard from '../components/OnScreenKeyboard'
import Sparkles from '../components/robot/Sparkles'
import SpeechBubble from '../components/robot/SpeechBubble'
import CameraFrame, { type CamMode } from '../components/robot/CameraFrame'
import Space from '../components/robot/Space'
import AgentTrace, { type TraceEntry } from '../components/robot/AgentTrace'
import SettingsPanel from '../components/robot/SettingsPanel'
import { useCamera } from '../hooks/useCamera'
import { useLipMotion } from '../hooks/useLipMotion'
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
import { TEXT, guessLang, isGreeting, langVote } from '../lib/robotText'
import '../components/robot/robot.css'
import './Robot.css'

/** Nobody in front of the camera for this long: the robot forgets everything and sleeps. */
const AWAY_MS = { default: 6_000, card: 20_000, typing: 30_000 }
/** The robot listens only while a face is in view (or was, this recently: people look down). */
const FACE_GRACE_MS = 2500
/** Least loud voice in a clip before it is sent: answers can be one short word ("zwei"); commands are
 *  usually longer, but "ja" to "Shall I call the staff?" is a command too. The server's speech detector
 *  (vad.py) then drops what is not a voice. */
const VOICED_MS = { answer: 250, command: 350 }
/** Steps where the guest answers the robot (one word is a full answer). */
const ANSWER_STEPS = ['questions', 'lostid', 'lostq', 'voice', 'qvoice']
/** After this many failed voice samples the voice step is skipped. */
const CARD_GAP_MS = 300
/** Face frames for the verification (liveness + match), about 6 a second. */
const VERIFY_GAP_MS = 160
/** The "your turn" sound at most this often. */
const LISTEN_CUE_GAP_MS = 2500
/** Showing the card: back to the start after this long without a card. */
const CARD_TIMEOUT_MS = 20_000
// Type C repeats a sentence they heard once: the robot says it slower than its other lines (Piper speed).
const PHRASE_SPEED = 0.75
// While the guest says the sentence: a pause this long (not the usual 1.3 s) ends it. Guests pause
// between words they recall or read; a cut-off half sentence failed the word check.
const SENTENCE_PAUSE_MS = 2200
/** A verified guest who steps away (no close face this long) loses the verification. */
const TOKEN_AWAY_MS = 2000
/** Face check-in hints before the head turns: a face this big (share of frame width), this close to the middle. */
const FACE_MIN_SIZE = 0.13
const FACE_MAX_OFFSET = 0.18
/** After the robot has finished talking: this long before the face is taken or checked (lower the phone, look up). */
const FACE_READY_MS = 1200
/** Spoken face hints: not more often than this, and a repeated hint only after a longer wait. */
const HINT_GAP_MS = 3500
const HINT_REPEAT_MS = 7000
/** Wi-Fi details stay on screen this long, then they are cleared (script 15.2). */
const WIFI_SHOWN_MS = 30_000
/** Dev panel (?staff): ready-made phrases, said by Piper as if the guest had spoken them. */
const DEV_PHRASES: Record<Lang, { checkIn: string; lostKey: string }> = {
  en: { checkIn: 'I would like to check in, please.', lostKey: 'I lost my key card.' },
  de: { checkIn: 'Ich möchte bitte einchecken.', lostKey: 'Ich habe meine Schlüsselkarte verloren.' },
}
/** Steps that use the camera, not speech: what is said there is ignored. */
const CAMERA_STEPS = ['card', 'face', 'qcard', 'qface', 'wcard']
/** "Sorry, I did not catch that" at most this often (noise must not make the robot chatty). */
const DIDNT_HEAR_GAP_MS = 8000
/** TEMPORARY, for testing: show on screen what the robot heard. Set to false for the demo. */
const SHOW_HEARD = true

/**
 * The robot's screen: only the robot, plus a keyboard for guests who cannot speak.
 * The robot talks (Piper TTS) and listens (Apertus speech-to-text); nothing is written on screen.
 *
 * The robot greets ("How can I help?") and waits. Two things a guest can do:
 *  - check in with the robot: room card -> face (with consent) -> by profile, the voice (A, C)
 *    or one booking question (B; A when the voice failed) -> the server saves both, or nothing;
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
  | { kind: 'voice'; room: string; session: string; consent: Consent; face: boolean; phrase: string }
  /** Check-in after the face: one booking question (type B, or type A when the voice failed). */
  | { kind: 'questions'; room: string; session: string; consent: Consent }
  | { kind: 'done' }
  // asking about the stay: verify first
  | { kind: 'qcard' }
  | { kind: 'qface'; session: string; voiceNeeded: boolean; questionNeeded: boolean; status: VerifyStatus | null }
  | { kind: 'qvoice'; session: string; phrase: string }
  // lost key: who is it (room + surname, no card), then the same face + voice check, then a spare key
  | { kind: 'lostid'; tries: number }
  /** Lost card after the face: one booking question (type B, or no voice template). */
  | { kind: 'lostq'; session: string; question: string } // the booking question after the face (lost card, or type B)
  // Wi-Fi: room card only (no face, no voice), then the network and password on the screen
  | { kind: 'wcard' }
  | { kind: 'wifi'; ssid: string; password: string }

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

  const [lang, setLangState] = useState<Lang>('en')
  const langRef = useRef<Lang>('en')
  // The other language heard in the guest's last turn: one misheard turn must not switch the robot.
  const otherLang = useRef<Lang | null>(null)
  const setLang = useCallback((l: Lang) => {
    langRef.current = l
    otherLang.current = null
    setLangState(l)
  }, [])
  /** Follow the guest's language: switch when two turns in a row point to the other language,
   * or one turn clearly does (at least two more matching words). The language is also the
   * speech-to-text hint for the next turn, so a single slip must not flip it. */
  const followLang = useCallback(
    (heard: string) => {
      const { lang: l, margin } = langVote(heard)
      if (!l || l === langRef.current) otherLang.current = null
      else if (margin >= 2 || otherLang.current === l) setLang(l)
      else otherLang.current = l
    },
    [setLang],
  )
  /** Texts in the current language, read at call time (the language can change mid-handler). */
  const T = useCallback(() => TEXT[langRef.current], [])
  const t = TEXT[lang]

  const [scene, setScene] = useState<Scene>({ kind: 'menu' })
  // From the room card: A standard, B cannot hear or speak (text + keyboard), C cannot see (voice only).
  const [profile, setProfile] = useState<Profile | null>(null)
  // Who is talking to the robot: the microphone listens only while someone is close (a face at least
  // PRESENCE_MIN_FACE wide, as for waking up), not for any face in the background. A guest who cannot
  // see the screen (type C) may not face the camera well: any face is enough there.
  const someoneClose = Date.now() - (profile === 'C' ? lastFaceAt.current : lastNearAt.current) < FACE_GRACE_MS
  // Lip check (useLipMotion): only sound from the face on camera counts, while it faces the robot and its
  // lips move. Off for type C (may not face the camera); staff can switch it off in ⚙ (masks, bad light).
  // If the model cannot load, the robot falls back to the sound checks alone.
  const [lipOn, setLipOn] = useState(() => {
    try {
      return localStorage.getItem('robot.lipcheck') !== 'off'
    } catch {
      return true
    }
  })
  const lipActive = lipOn && profile !== 'C'
  const lips = useLipMotion(camera.videoRef, lipActive && awake && screen.active)
  const mic = useMicLevel({
    // Type B does not speak: once the card has told the robot, nothing is heard (hall noise must
    // never become an answer, and a wrong answer ends the check-in).
    ignore: !screen.active || !awake || !someoneClose || speaker.busy || busy || profile === 'B',
    minVoicedMs: ANSWER_STEPS.includes(scene.kind) ? VOICED_MS.answer : VOICED_MS.command,
    lips: lipActive && lips.ready ? lips.check : null,
    minPauseMs: scene.kind === 'voice' || scene.kind === 'qvoice' ? SENTENCE_PAUSE_MS : 0,
    onUtterance: (wav) => onHeard.current(wav),
  })
  const [chat, setChat] = useState<ChatTurn[]>([]) // context for the concierge agent, never shown
  // The guest's choice to type: kept for the whole visit (hidden during camera and voice steps, back
  // afterwards, with the robot's words as text), reset only when the robot goes to sleep.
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
  const [burst, setBurst] = useState(0)
  const [bigBurst, setBigBurst] = useState(false)
  // The camera frame shows a check mark for a moment after the card was read, then flies away.
  const [scanOk, setScanOk] = useState(false)
  const scanOkTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const flashScan = useCallback(() => {
    setScanOk(true)
    clearTimeout(scanOkTimer.current)
    scanOkTimer.current = setTimeout(() => setScanOk(false), 1100)
  }, [])
  // The same for the round face camera: a check mark once the face is saved or the check passed.
  const [faceOk, setFaceOk] = useState(false)
  const faceOkTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const flashFace = useCallback(() => {
    setFaceOk(true)
    clearTimeout(faceOkTimer.current)
    faceOkTimer.current = setTimeout(() => setFaceOk(false), 1100)
  }, [])
  // Background: night sky by default; ?bg=black or the staff button for plain black (remembered on this screen).
  const [space, setSpace] = useState(
    () => params.get('bg') === 'space' || (params.get('bg') !== 'black' && localStorage.getItem('robot.bg') !== 'black'),
  )
  // face
  // what the guest should fix before the face is saved ("A bit closer, please."), shown under the camera
  const [faceHint, setFaceHint] = useState('')
  // face check with head turns: share of the challenge's steps done (0..1), drawn as the camera's ring
  const [verifyProgress, setVerifyProgress] = useState(0)
  // liveness check: which way the guest should turn now (the eyes and an arrow show it)
  const [turn, setTurn] = useState<Turn>('none')
  const [facePassed, setFacePassed] = useState(false)
  // questions
  const [questions, setQuestions] = useState<Question[] | null>(null)
  const [qIndex, setQIndex] = useState(0)

  // Questions about the stay: the token proves code verified this guest (kept until they leave).
  const token = useRef<string | null>(null)
  const pending = useRef<{ text: string; audio?: string } | null>(null) // the question asked before verifying
  const voiceOk = useRef(false)
  // What the verification is for: a question about the stay, a spare key, or reactivating the card.
  const purpose = useRef<'question' | 'key'>('question')
  const lastStep = useRef(-1)
  const lastCue = useRef(0)

  const lastSeen = useRef(0)
  const traceId = useRef(0)
  const waitForLeave = useRef(false) // after check-in, greet again only once the person has stepped away
  const faceReadyAt = useRef(Infinity) // face check-in: no capture before this time
  const lookSaid = useRef('') // verification session for which "Please look at me" was said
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
    (text: string, { queue = false, voice, speed }: { queue?: boolean; voice?: Lang; speed?: number } = {}) => {
      // A queued line follows the previous one: add it to the text, so the first line stays readable.
      setCaption((c) => (queue && c.text ? { id: c.id, text: `${c.text} ${text}` } : { id: c.id + 1, text }))
      speak(text, voice ?? langRef.current, { queue, speed })
    },
    [speak],
  )
  /** Type C: a lead-in ("Please say after me:"), then the sentence to repeat, spoken slower. */
  const sayPhrase = useCallback(
    (lead: string, phrase: string, { queue = false }: { queue?: boolean } = {}) => {
      say(lead, { queue })
      say(phrase, { queue: true, speed: PHRASE_SPEED })
    },
    [say],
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
  /** A success: a burst of sparks around the face, and a happy squint with a smile. */
  const cheer = useCallback((big = false) => {
    setBigBurst(big)
    setBurst((b) => b + 1)
  }, [])

  const epoch = useRef(0) // bumps on every reset: late answers from an earlier conversation are dropped
  const resetFlow = useCallback(() => {
    epoch.current++
    hush()
    timers.current.forEach(clearTimeout)
    timers.current = []
    setBusy(false)
    setChat([])
    setFaceHint('')
    setVerifyProgress(0)
    setFacePassed(false)
    setQuestions(null)
    setQIndex(0)
    faceReadyAt.current = Infinity
    lastHint.current = { text: '', at: 0 }
  }, [hush])

  const toMenu = useCallback(() => {
    resetFlow()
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
    setScanOk(false)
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

  // Page hidden (other tab, minimised, window covered) or another robot screen took over: the robot
  // forgets everything, as when the guest leaves. Staff mode (?staff / ?debug) only pauses, so a developer
  // can switch windows without losing the current step; the away timer below waits while paused.
  useEffect(() => {
    if (!screen.active && awake && !staff) goToSleep()
  }, [screen.active, awake, goToSleep, staff])
  useEffect(() => {
    if (staff && screen.active) lastSeen.current = Date.now() // back from a pause: count the away time from now
  }, [staff, screen.active])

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
    if (!awake || !screen.active) return // paused (staff mode only; otherwise the robot is asleep already)
    const limit = keyboard
      ? AWAY_MS.typing
      : scene.kind === 'card' || scene.kind === 'qcard' || scene.kind === 'wcard' || (scene.kind === 'face' && profile === 'C')
        ? AWAY_MS.card // a blind guest may need a while to find the camera
        : AWAY_MS.default
    const id = setInterval(() => {
      // Any face in view (not only a close one) keeps the robot awake; nobody there = sleep.
      if (Date.now() - lastFaceAt.current < 1000) lastSeen.current = Date.now()
      if (Date.now() - lastSeen.current > limit) goToSleep()
    }, 1000)
    return () => clearInterval(id)
  }, [awake, keyboard, scene.kind, profile, goToSleep, screen.active])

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
        if (r.text.split(/\s+/).length >= 2) followLang(r.text)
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
      else if (r.action === 'info') {
        // Public hotel information (script 14): no checks, then "anything else?".
        say(tt.info(r.reply), { voice: guessLang(r.reply, langRef.current) })
        say(tt.anythingElse, { queue: true })
      } else if (r.action === 'ask_what') say(tt.askWhat)
      else if (r.action === 'no_info') {
        say(tt.noInfo)
        say(tt.anythingElse, { queue: true })
      } else if (r.action === 'wifi') startWifi()
      else if (r.action === 'unavailable') say(tt.techRetry)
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

  /** Wi-Fi (script 10-13): the room card proves guest access; no face, no voice. */
  const startWifi = () => {
    pending.current = null
    setScene({ kind: 'wcard' })
    say(T().wifiAsk)
  }

  /** Lost card: no card, so the guest says or types the room number (or that they don't remember it:
   *  then every checked-in guest); then the face (compared with that room's guests only) and the voice, or one booking question for a guest who cannot speak (type B). */
  const startLostKey = () => {
    pending.current = null
    purpose.current = 'key'
    setScene({ kind: 'lostid', tries: 0 })
    // Spoken by default; the keyboard opens by itself only for a guest who cannot speak (type B).
    // Anyone else can still tap the key button, and a guest who already types keeps the keyboard.
    if (profile === 'B') setKeyboard(true)
    say(profile === 'B' ? T().lostAskTyped : T().lostAsk)
  }

  const identifyLost = async (input: { audio?: string; text?: string }) => {
    if (scene.kind !== 'lostid' && scene.kind !== 'lostq') return
    const current = scene
    const tt = T()
    setBusy(true)
    try {
      const my = epoch.current
      if (current.kind === 'lostid') {
        // Step 1: the room number. A face check follows whatever the room, so nothing is revealed here.
        const tries = current.tries
        const r = await api.lostIdentify({ ...input, lang: langRef.current })
        if (my !== epoch.current) return
        if (r.trace) addTrace('Lost card: room number', r.trace)
        setLastHeard('•••')
        if (r.next === 'verify') {
          voiceOk.current = false // known only once the face has picked the guest
          lastStep.current = -1
          say(r.open_search ? tt.lostNoRoom : tt.lostThanks) // open_search: no room remembered, all guests
          setScene({ kind: 'qface', session: r.session, voiceNeeded: false, questionNeeded: false, status: null })
        } else if (r.reason === 'unavailable') say(tt.techRetry)
        else if (r.reason === 'not_heard') say(tt.didntHear)
        else if (r.reason === 'no_room' && tries + 1 < 3) {
          setScene({ kind: 'lostid', tries: tries + 1 })
          say(tt.lostRoomAgain)
        } else {
          setScene({ kind: 'menu' })
          sayError(tt.lostNotFound)
        }
        return
      }
      // After the face (lost card, or type B with a card): the answer must fit this guest's booking. One try.
      const r = await api.verifyAnswer(current.session, { ...input, lang: langRef.current })
      if (my !== epoch.current) return
      if (r.trace) addTrace('Booking question', r.trace)
      setLastHeard('•••') // an answer about the booking: not for the screen
      if (r.ok) {
        setBusy(false)
        return void completeVerification(current.session)
      }
      if (r.reason === 'unavailable') say(tt.techRetry)
      else if (r.reason === 'not_heard') say(tt.didntHear)
      else failVerification()
    } catch {
      sayError(tt.error)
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
          // Card problem (lost, not working): the card is reactivated (a new card in a real hotel).
          // Mock: the backend records it for this guest's room (/api/keys/spare).
          const key = await api.spareKey(r.token)
          if (my !== epoch.current) return
          addTrace('Room card', [{ agent: 'code: card reactivated', result: `room ${key.room} (mock)`, ms: 0, fallback: false }])
          cheer(true)
          say(T().cardReactivated(key.room))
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

  /** The end of the robot check-in: card activated. */
  const finishCheckin = () => {
    setScene({ kind: 'done' })
    cheer(true)
    later(1800, () => say(profile === 'C' ? T().doneC : T().done)) // after the jingle
    waitForLeave.current = true // when this guest steps away and comes back: a fresh greeting
  }

  /** A check-in step failed on the server: an expired or voided card shows the card again. */
  const checkinError = (e: unknown) => {
    if (/expired|checked out|consent/i.test((e as Error).message)) {
      sayError(T().cardBad)
      setScene({ kind: 'card' })
    } else sayError(T().error)
  }

  type CheckinStep = { room: string; session: string; consent: Consent }

  /** Check-in step 1 after the card: the face, taken only once the robot is quiet. */
  const startFace = (next: CheckinStep, who: Profile) => {
    faceReadyAt.current = Infinity
    lookSaid.current = next.session // the intro below asks to look; the challenge loop does not repeat it
    lastStep.current = 0
    setVerifyProgress(0)
    setFacePassed(false)
    setScene({ kind: 'face', ...next })
    say(who === 'C' ? T().faceIntroC : T().faceIntro, { queue: true })
    speaker.whenQuiet().then(() => (faceReadyAt.current = Date.now() + FACE_READY_MS))
  }

  /** One question about the booking (type B, no voice consent, or type A's voice failed). */
  const startQuestion = (next: CheckinStep) => {
    setQuestions(null)
    setQIndex(0)
    setScene({ kind: 'questions', ...next })
    say(T().bookingIntro, { queue: true })
  }

  /** After the face (or without face consent): the voice (A, C) or one booking question (B). */
  const afterFace = async (next: CheckinStep, face: boolean, who: Profile = 'A') => {
    if (!next.consent.voice || who === 'B') return startQuestion(next)
    setBusy(true)
    try {
      const { text } = await api.enrollPhrase(next.session, langRef.current)
      setScene({ kind: 'voice', ...next, face, phrase: text })
      // A reads it on screen (the robot does not say it); C cannot see it, so the robot says it.
      if (who === 'C') sayPhrase(T().voiceIntro, text, { queue: true })
      else say(T().voiceRead, { queue: true })
    } catch (e) {
      setScene({ kind: 'menu' })
      checkinError(e)
    } finally {
      setBusy(false)
    }
  }

  /** The end of the check-in: the server checks the profile's steps and only then saves face and voice. */
  const completeCheckin = async (session: string) => {
    setBusy(true)
    try {
      const r = await api.enrollComplete(session)
      addTrace('Check-in', [{ agent: 'code: check-in complete', result: r.done ? 'saved' : 'incomplete', ms: 0, fallback: false }])
      if (r.done) finishCheckin()
      else {
        setScene({ kind: 'menu' })
        sayError(T().error)
      }
    } catch (e) {
      checkinError(e)
    } finally {
      setBusy(false)
    }
  }

  /** Check-in step "voice": the guest says a short sentence; the server checks the words and
   *  counts the tries. Only the speaker embedding is kept. */
  const submitVoice = async (wav: string) => {
    if (scene.kind !== 'voice') return
    const current = scene
    setBusy(true)
    try {
      const r = await api.enrollVoice(current.session, wav)
      addTrace('Voice sample', r.trace ?? [{ agent: 'voice', result: r.saved ? 'saved' : r.reason, ms: 0, fallback: false }])
      if (r.saved) {
        say(T().voiceSaved)
        await completeCheckin(current.session)
      } else if (r.reason === 'unavailable') {
        say(T().techRetry) // Apertus failed, not the guest: no try used
        if (profile === 'C') sayPhrase(T().voiceAgainC, current.phrase, { queue: true })
      } else if (r.reason === 'repeat' || r.tries_left > 0) {
        // 'repeat': only noise, or another script, no try used. Type C cannot read the sentence: say it again.
        if (profile === 'C') sayPhrase(T().voiceAgainC, current.phrase)
        else say(r.reason === 'repeat' ? T().didntHear : T().voiceRetry)
      } else if (profile === 'C') {
        // Type C has no booking question instead: the voice is the check.
        setScene({ kind: 'menu' })
        sayError(T().voiceFail)
      } else {
        // Type A: noise or too little voice, so one booking question instead.
        say(T().voiceSkip)
        startQuestion({ room: current.room, session: current.session, consent: current.consent })
      }
    } catch (e) {
      checkinError(e)
    } finally {
      setBusy(false)
    }
  }

  // Speech: the microphone hook cuts an utterance at the guest's pause and hands it over here.
  onHeard.current = async (wav: string) => {
    if (!awake || busyRef.current) return
    if (CAMERA_STEPS.includes(scene.kind)) return
    lastSeen.current = Date.now()
    if (scene.kind === 'voice') return void submitVoice(wav)
    if (scene.kind === 'lostid' || scene.kind === 'lostq') return void identifyLost({ audio: wav })
    if (scene.kind === 'qvoice') {
      const { session, phrase } = scene
      setBusy(true)
      try {
        const r = await checkVoice(session, wav)
        setBusy(false)
        if (voiceOk.current) return void completeVerification(session)
        if (r.reason === 'unavailable') {
          say(T().techRetry) // Apertus failed: no try was used
          if (profile === 'C') sayPhrase(T().repeatAfter, phrase, { queue: true })
        } else if ((r.tries_left ?? 0) > 0 && r.phrase) {
          // A failed try: the server sent a new sentence for the next one.
          setScene({ kind: 'qvoice', session, phrase: r.phrase })
          if (profile === 'C') sayPhrase(T().newSentenceC, r.phrase)
          else say(T().newSentence)
        } else if ((r.tries_left ?? 0) > 0) {
          // 'repeat' (noise) and 'incomplete' (half the sentence) use no try: the same sentence again
          if (profile === 'C') sayPhrase(r.reason === 'repeat' || r.reason === 'incomplete' ? T().voiceAgainC : T().repeatAfter, phrase)
          else say(r.reason === 'repeat' ? T().didntHear : r.reason === 'incomplete' ? T().voiceWhole : T().voiceRetry)
        }
        else {
          api.verifyComplete(session).catch(() => {}) // counts the failed check for this guest (script 16.1)
          failVerification()
        }
      } catch {
        setBusy(false)
        failVerification()
      }
      return
    }
    if (scene.kind !== 'questions') return void runCommand({ audio: wav })
    if (!question) return
    // A question about the booking: transcript -> answer, checked by code on the server.
    setBusy(true)
    let text = ''
    try {
      const r = await api.hear(wav, langRef.current)
      addTrace(`Heard (answer ${qIndex + 1})`, r.trace)
      if (r.unavailable) {
        setBusy(false)
        return say(T().techRetry)
      }
      text = r.text.trim()
    } catch {
      setBusy(false)
      sayError(T().error)
      return
    }
    setBusy(false)
    setLastHeard('•••') // answers about the booking: never on screen
    if (!text) return say(T().didntHear)
    submitAnswer(text)
  }

  // Test hook (only with ?debug): feed a WAV (base64) as if the guest had said it.
  useEffect(() => {
    if (!debug) return
    const w = window as unknown as { robotHear?: (wav: string) => void }
    w.robotHear = (wav) => onHeard.current(wav)
    return () => void delete w.robotHear
  }, [debug])

  // Dev panel (only with ?staff or ?debug): say a phrase as if the guest had spoken it. Piper turns the
  // text into audio on the backend, and the WAV takes the microphone's path: speech-to-text, agents,
  // then whatever the current step does with it.
  const [devText, setDevText] = useState('')
  const [devNote, setDevNote] = useState('')
  const [devBusy, setDevBusy] = useState(false)
  const devPhrase = scene.kind === 'voice' || scene.kind === 'qvoice' ? scene.phrase : ''
  const devSay = async (text: string) => {
    text = text.trim()
    if (!text || devBusy) return
    if (busyRef.current) return setDevNote('The robot is busy. Try again in a moment.')
    if (CAMERA_STEPS.includes(scene.kind)) return setDevNote('This step uses the camera, not speech.')
    setDevBusy(true)
    setDevNote(`Saying “${text}”…`)
    try {
      const wav = await api.speechWav(text, langRef.current)
      if (!awake) {
        wake()
        await new Promise((r) => setTimeout(r, 400)) // let React re-render, so onHeard sees the robot awake
      }
      onHeard.current(wav)
      setDevNote(`Said “${text}”. See the agents panel for what was heard.`)
    } catch (e) {
      setDevNote(e instanceof Error ? e.message : 'Could not make the audio.')
    } finally {
      setDevBusy(false)
    }
  }

  const onTyped = (text: string) => {
    lastSeen.current = Date.now()
    if (scene.kind === 'questions') {
      if (question) submitAnswer(text)
    } else if (scene.kind === 'lostid' || scene.kind === 'lostq') identifyLost({ text })
    else if (!CAMERA_STEPS.includes(scene.kind) && scene.kind !== 'voice' && scene.kind !== 'qvoice') runCommand({ text })
  }

  // ---------- check-in step 1: room card ----------

  const { grab } = camera
  useEffect(() => {
    if (!awake || scene.kind !== 'card' || !camera.active) return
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
              flashScan()
              playCue('qr') // the room card was read
              say(T().cardOk(r.room))
              if (r.next === 'locked') {
                // Three failed checks for this guest: no more automated tries (script 16.1).
                pending.current = null
                setScene({ kind: 'menu' })
                sayError(T().maxAttempts)
                return
              }
              if (r.next === 'verify' || r.next === 'registered') {
                // A check-in with a card that is already checked in: nothing to do, no checks needed
                // (nothing is granted). A card that does not work is the lost-key flow ("just tell me").
                pending.current = null
                setScene({ kind: 'menu' })
                say(T().alreadyActive, { queue: true })
                return
              }
              // The face first, then the voice or a booking question by profile. The server holds
              // face and voice and saves them only when the whole check-in passed (/complete).
              const next = { room: r.room, session: r.session, consent: r.consent }
              if (r.next === 'enroll') startFace(next, r.profile)
              else {
                say(T().noFace, { queue: true })
                afterFace(next, false, r.profile)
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
  }, [awake, scene.kind, camera.active, grab, say, cheer, T]) // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- questions about the stay: room card only (team decision, 5 Dec) ----------
  // A valid card of a checked-in guest gives a card-level token: the stay agent answers from this
  // guest's booking and room. No face or voice; the token cannot reactivate a card.

  useEffect(() => {
    if (!awake || scene.kind !== 'qcard' || !camera.active) return
    const startedAt = Date.now()
    let cancelled = false
    let saidBad = false
    ;(async () => {
      while (!cancelled) {
        const started = performance.now()
        const image = grab()
        if (image) {
          try {
            const my = epoch.current
            const r = await api.questionCard(image)
            if (cancelled || my !== epoch.current) return
            if (r.found && !r.valid && !saidBad) {
              saidBad = true
              sayError(T().cardBad)
            }
            if (r.found && r.valid) {
              lastSeen.current = Date.now()
              setProfile(r.profile)
              if (r.profile === 'B') setKeyboard(true) // text on screen + keyboard from now on
              if (r.profile === 'C') setKeyboard(false) // voice only
              cheer()
              flashScan()
              playCue('qr')
              addTrace('Question', [
                { agent: 'code: room card', result: r.locked ? 'locked' : 'guest access', ms: 0, fallback: false },
              ])
              if (r.locked) {
                // Three failed checks for this guest: no more automated answers (script 16.1).
                pending.current = null
                setScene({ kind: 'menu' })
                sayError(T().maxAttempts)
                return
              }
              token.current = r.token
              say(T().cardOk(r.room))
              const q = pending.current
              pending.current = null
              if (q) await askVerified(q.text, true)
              else setScene({ kind: 'chat' })
              return
            }
          } catch {
            // Backend hiccup: keep scanning.
          }
        }
        if (Date.now() - startedAt > CARD_TIMEOUT_MS) {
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
  }, [awake, scene.kind, camera.active, grab]) // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- Wi-Fi: room card only (script 10-13) ----------

  useEffect(() => {
    if (!awake || scene.kind !== 'wcard' || !camera.active) return
    const startedAt = Date.now()
    let cancelled = false
    let saidBad = false
    ;(async () => {
      while (!cancelled) {
        const started = performance.now()
        const image = grab()
        if (image) {
          try {
            const r = await api.wifiCard(image)
            if (cancelled) return
            if (r.found && !r.valid && !saidBad) {
              saidBad = true
              sayError(T().cardBad)
            }
            if (r.found && r.valid) {
              lastSeen.current = Date.now()
              setProfile(r.profile)
              cheer()
              flashScan()
              playCue('qr')
              addTrace('Wi-Fi', [{ agent: 'code: room card', result: 'guest access', ms: 0, fallback: false }])
              if (r.profile === 'C') {
                // Cannot see the screen, and the password is never said aloud in the lobby.
                setScene({ kind: 'menu' })
                say(T().wifiOkC)
              } else {
                setScene({ kind: 'wifi', ssid: r.ssid, password: r.password })
                say(T().wifiOk)
                say(T().wifiBye, { queue: true })
              }
              return
            }
          } catch {
            // Backend hiccup: keep scanning.
          }
        }
        if (Date.now() - startedAt > CARD_TIMEOUT_MS) {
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
  }, [awake, scene.kind, camera.active, grab]) // eslint-disable-line react-hooks/exhaustive-deps

  // The Wi-Fi details leave the screen after a while (script 15.2).
  useEffect(() => {
    if (scene.kind !== 'wifi') return
    const id = setTimeout(() => setScene({ kind: 'menu' }), WIFI_SHOWN_MS)
    return () => clearTimeout(id)
  }, [scene])

  // ---------- face with liveness (head turns), streamed to the backend ----------
  // Check-in ('face': the server compares the frames with the challenge's first one and keeps the
  // template) and verification ('qface': compared with the saved template). Same challenge, same guidance.

  useEffect(() => {
    if (!awake || (scene.kind !== 'qface' && scene.kind !== 'face') || !camera.active) return
    if (scene.kind === 'face' && facePassed) return
    const current = scene
    const enrolling = current.kind === 'face'
    const { session } = current
    const voiceNeeded = current.kind === 'qface' && current.voiceNeeded
    const questionNeeded = current.kind === 'qface' && current.questionNeeded
    let cancelled = false
    ;(async () => {
      if (lookSaid.current !== session) {
        // "Room 214, thank you. Please look at me." Frames (and the server's time limit) start only after the
        // robot has finished talking and the guest had a moment to lower the phone.
        lookSaid.current = session
        lastStep.current = 0
        setVerifyProgress(0)
        say(profile === 'C' ? T().verifyLookC : T().verifyLook, { queue: true })
      }
      await speaker.whenQuiet()
      await sleep(FACE_READY_MS)
      while (!cancelled) {
        const started = performance.now()
        const image = grab()
        if (image) {
          try {
            const r = enrolling ? await api.enrollFrame(session, image) : await api.verifyFrame(session, image)
            if (cancelled) return
            const st = r.status
            lastSeen.current = Date.now()
            setVerifyProgress(st.state === 'accepted' ? 1 : st.steps.length ? st.step / st.steps.length : 0)
            if (st.state === 'running' && st.step !== lastStep.current) {
              // Spoken guidance for each step of the challenge: look, turn, turn, look.
              lastStep.current = st.step
              setFaceHint('') // position hints only before the turns
              const pose = st.steps[st.step]
              const tt = T()
              if (st.step === 0)
                say(profile === 'C' ? tt.verifyLookC : tt.verifyLook, { queue: true }) // after "Room 214, thank you"
              else say(pose === 'left' ? tt.turnLeft : pose === 'right' ? tt.turnRight : tt.lookBack)
              setTurn(pose === 'left' || pose === 'right' ? pose : 'none')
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
              flashFace()
              if (current.kind === 'face') {
                setFacePassed(true)
                setTurn('none')
                say(T().faceSaved)
                afterFace({ room: current.room, session, consent: current.consent }, true, profile ?? 'A')
                return
              }
              // Lost card: only now does the robot know who it is (the face picked the guest of the room).
              const who = 'guest' in r ? r.guest : undefined
              if (who) {
                setProfile(who.profile)
                if (who.profile === 'B') setKeyboard(true)
              }
              if (who ? who.question_needed : questionNeeded) {
                // Type B (cannot speak), or a lost card without a voice template: one booking question.
                const { question } = await api.verifyQuestion(session, langRef.current)
                if (cancelled) return
                if (!question) {
                  setScene({ kind: 'menu' })
                  say(T().seeReception) // nothing in the booking to ask about
                  return
                }
                setScene({ kind: 'lostq', session, question: question.text })
                say(question.text)
                return
              }
              if ((who ? who.voice_needed : voiceNeeded) && !voiceOk.current) {
                // A fresh sentence to read aloud: shown on screen, or spoken for a guest who cannot see.
                const { text } = await api.verifyPhrase(session, langRef.current)
                if (cancelled) return
                setScene({ kind: 'qvoice', session, phrase: text })
                if ((who?.profile ?? profile) === 'C') sayPhrase(T().repeatAfter, text)
                else say(T().readAloud)
              } else completeVerification(session)
              return
            }
            if (st.state === 'rejected') {
              addTrace('Face check', [{ agent: 'code: face + liveness', result: 'rejected', ms: 0, fallback: false }])
              if (enrolling && ((r as { attempts_left?: number }).attempts_left ?? 0) > 0) {
                // Check-in: a new challenge starts with the next frame, after the robot has spoken.
                lastStep.current = 0
                setVerifyProgress(0)
                setTurn('none')
                say(T().faceRetry)
                await speaker.whenQuiet()
                await sleep(FACE_READY_MS)
                continue
              }
              failVerification()
              return
            }
          } catch (e) {
            if (enrolling) {
              setScene({ kind: 'menu' })
              checkinError(e)
            } else failVerification()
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

  useEffect(() => {
    if ((scene.kind !== 'qface' && scene.kind !== 'face') || !awake) setTurn('none')
  }, [scene.kind, awake])

  // ---------- check-in face: spoken position hints before the head turns ----------

  useEffect(() => {
    if (scene.kind !== 'face' || facePassed || lastStep.current !== 0) return
    if (speaker.busy || Date.now() < faceReadyAt.current) return // let the robot finish, then a short pause
    const p = presence.last
    if (!p) return
    const tt = T()
    let hint = ''
    const blind = profile === 'C' // cannot see the camera: "towards my voice", and which way to step
    if (p.faces === 0) hint = blind ? tt.faceNoneC : tt.faceNone
    else if (p.faces > 1) hint = tt.faceMany
    else if (p.size < FACE_MIN_SIZE) hint = tt.faceFar
    else if (Math.abs(p.x - 0.5) > FACE_MAX_OFFSET)
      // The frame is not mirrored: a face on the image's left is the guest standing too far to their right.
      hint = blind ? (p.x < 0.5 ? tt.faceStepLeftC : tt.faceStepRightC) : tt.faceCenter
    setFaceHint(hint)
    const now = Date.now()
    const last = lastHint.current
    // Spoken guidance instead of text: only when the robot is quiet, and not too often.
    if (hint && now - last.at > (hint === last.text ? HINT_REPEAT_MS : HINT_GAP_MS)) {
      lastHint.current = { text: hint, at: now }
      say(hint)
    }
    // Runs once per presence reading (about 3 times a second), not on every state change.
  }, [presence.last]) // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- check-in: one booking question (code picks and checks, Apertus hears) ----------

  useEffect(() => {
    if (scene.kind !== 'questions' || questions) return
    let cancelled = false
    const current = scene
    setBusy(true)
    api
      .enrollQuestions(current.session, langRef.current)
      .then((r) => {
        if (cancelled) return
        addTrace('Booking questions', r.trace)
        if (!r.questions.length) return completeCheckin(current.session) // nothing in the booking to ask about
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
  }, [scene, questions, addTrace, say, T]) // eslint-disable-line react-hooks/exhaustive-deps

  // Each new question: spoken (and on screen for type B, who types the answer).
  useEffect(() => {
    if (!question) return
    if (profile === 'B') setKeyboard(true)
    say(question.text, { queue: true })
  }, [question?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const submitAnswer = async (answer: string) => {
    if (scene.kind !== 'questions' || !questions || !question) return
    const current = scene
    lastSeen.current = Date.now()
    setBusy(true)
    try {
      const r = await api.enrollAnswer(current.session, question.id, answer, langRef.current)
      // The answer itself never goes into the trace. Whether one answer was right is never shown.
      addTrace(`Answer ${qIndex + 1}`, r.trace)
      if (!r.done) {
        say(T().thanks[qIndex % T().thanks.length])
        setQIndex((i) => i + 1)
      } else if (r.verified) {
        // Keep `questions` while /complete runs: clearing it here made the loader above fetch the
        // questions again, and once /complete had closed the session that failed into the card scan.
        // The next scene (done / menu) and resetFlow clear them.
        cheer()
        say(T().thanks[0])
        await completeCheckin(current.session)
      } else {
        // Not all answers fit the booking: no face is saved; counts as a failed check (script 16.1).
        setQuestions(null)
        setScene({ kind: 'menu' })
        sayError(T().bookingNoMatch)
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

  // Not for type B: the microphone is off for them (see useMicLevel above).
  const listening =
    awake &&
    profile !== 'B' &&
    someoneClose &&
    !busy &&
    !speaker.busy &&
    !['card', 'face', 'qcard', 'qface', 'wcard'].includes(scene.kind)
  // Not while the Wi-Fi details are shown: `.keyboard-open` collapses the bottom bar, which holds them.
  const keyboardOn =
    awake &&
    keyboard &&
    profile !== 'C' &&
    !['card', 'face', 'voice', 'qcard', 'qface', 'qvoice', 'wcard', 'wifi'].includes(scene.kind)
  const showKey = awake && profile !== 'C' && !['card', 'face', 'voice'].includes(scene.kind)
  // Asking for the room card: a live camera frame shows where to hold the QR code.
  const scanning = awake && ['card', 'qcard', 'wcard'].includes(scene.kind)
  // Saving or checking the face: a round live camera with a progress ring, so the guest sees
  // themselves turn and how far the check has come.
  const faceCam = awake && ((scene.kind === 'face' && !facePassed) || scene.kind === 'qface')
  const camMode: CamMode | null = profile === 'C' ? null : scanning || scanOk ? 'card' : faceCam || faceOk ? 'face' : null
  const camOpen = camMode !== null
  const camLabel =
    camMode === 'card'
      ? t.showQr
      : faceOk
        ? t.camDone
        : scene.kind === 'face' && faceHint
          ? faceHint.replace(/\.$/, '')
          : turn === 'left'
            ? t.camLeft
            : turn === 'right'
              ? t.camRight
              : t.camLook
  // The designer's four face states: thinking while Apertus or the backend works, speaking while
  // the voice plays, listening while the robot waits for the guest (microphone open, or typing).
  const autoState: FaceState = !awake
    ? 'idle'
    : busy
      ? 'thinking'
      : speaker.speaking
        ? 'speaking'
        : listening || keyboardOn
          ? 'listening'
          : 'idle'
  // Staff preview (/?staff), keys as in the prototype: arrows = states, Space = head turn, R = text, Esc = live.
  const [preview, setPreview] = useState<{ state?: FaceState; turn?: Turn; message?: string }>({})
  useEffect(() => {
    if (!staff) return
    const states: Record<string, FaceState> = {
      ArrowUp: 'listening',
      ArrowDown: 'idle',
      ArrowRight: 'speaking',
      ArrowLeft: 'thinking',
    }
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as Element | null)?.matches?.('input, textarea, select, [contenteditable]')) return
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return
      if (states[e.key]) {
        e.preventDefault()
        setPreview((p) => ({ ...p, state: states[e.key] }))
      } else if (e.code === 'Space') {
        e.preventDefault()
        const order: Turn[] = ['none', 'left', 'right']
        setPreview((p) => ({ ...p, turn: order[(order.indexOf(p.turn ?? 'none') + 1) % order.length] }))
      } else if (e.code === 'KeyR') {
        setPreview((p) => ({ ...p, message: p.message ? undefined : 'Read this sentence aloud.' }))
      } else if (e.key === 'Escape') setPreview({})
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [staff])
  const faceState = preview.state ?? autoState
  const faceTurn = preview.turn ?? turn
  // The sentence to read aloud, large under the face (not for a guest who cannot see: the robot says it).
  const readPhrase =
    preview.message ??
    ((scene.kind === 'qvoice' || scene.kind === 'voice') && profile !== 'C'
      ? scene.phrase
      : scene.kind === 'wifi'
        ? `${t.wifiNetwork}: ${scene.ssid}\n${t.wifiPassword}: ${scene.password}`
        : null)
  const lastPhrase = useRef('') // kept while the text fades out
  if (readPhrase) lastPhrase.current = readPhrase

  // "Your turn": a short cue each time the robot starts listening (after it has spoken).
  useEffect(() => {
    if (!listening) return // never for B (microphone off); the caption says what to do
    if (Date.now() - lastCue.current < LISTEN_CUE_GAP_MS) return
    lastCue.current = Date.now()
    playCue('listen')
  }, [listening]) // eslint-disable-line react-hooks/exhaustive-deps

  // Text on screen for guests who cannot hear (type B), and for anyone who chose the keyboard.
  const showCaption = awake && !!caption.text && (profile === 'B' || keyboard)
  // TEMPORARY test aid (SHOW_HEARD): what the robot heard, in the guest's speech bubble.
  const heardText = !SHOW_HEARD || !awake || lastHeard === null ? '' : lastHeard || '(nothing clear)'

  return (
    <main
      className={`robotpage ${awake ? 'robotpage--awake' : 'robotpage--asleep'}${keyboardOn ? ' keyboard-open' : ''}${readPhrase && !camOpen ? ' robot-message-mode' : ''}${showCaption ? ' has-caption' : ''}${camOpen ? ' scan-open' : ''}${space ? ' robotpage--space' : ''}`}
      onPointerDown={() => {
        unlockAudio()
        if (awake) lastSeen.current = Date.now()
      }}
      onClick={() => {
        if (!screen.active) screen.claim()
        else if (!awake) wake()
      }}
    >
      {space && <Space />}
      {staff && (
        <nav className="staffbar" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="robotpage__agents-btn"
            title="Test background"
            onClick={() =>
              setSpace((a) => {
                localStorage.setItem('robot.bg', a ? 'black' : 'space')
                return !a
              })
            }
          >
            {space ? 'Black background' : 'Space background'}
          </button>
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
        </nav>
      )}
      {staff && (
        <section
          className="devsay"
          aria-label="Dev: say a phrase"
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div className="devsay__title">Dev: say as the guest ({lang.toUpperCase()})</div>
          <div className="devsay__row">
            <button
              type="button"
              className="robotpage__agents-btn"
              disabled={devBusy}
              onClick={() => devSay(DEV_PHRASES[langRef.current].checkIn)}
            >
              Check in
            </button>
            <button
              type="button"
              className="robotpage__agents-btn"
              disabled={devBusy}
              onClick={() => devSay(DEV_PHRASES[langRef.current].lostKey)}
            >
              Lost key
            </button>
            {devPhrase && (
              <button
                type="button"
                className="robotpage__agents-btn"
                disabled={devBusy}
                title={devPhrase}
                onClick={() => devSay(devPhrase)}
              >
                Read the sentence
              </button>
            )}
          </div>
          <form
            className="devsay__row"
            onSubmit={(e) => {
              e.preventDefault()
              devSay(devText)
            }}
          >
            <input
              id="devsay-text"
              className="devsay__input"
              value={devText}
              onChange={(e) => setDevText(e.target.value)}
              placeholder={scene.kind === 'lostid' ? "e.g. room two one four, or I don't remember" : 'Any phrase, e.g. an answer'}
              aria-label="Phrase to say"
            />
            <button type="submit" className="robotpage__agents-btn" disabled={devBusy || !devText.trim()}>
              Say
            </button>
          </form>
          {devNote && <div className="devsay__note">{devNote}</div>}
        </section>
      )}

      <div
        className="wrap"
        onPointerDown={(e) => {
          // As in the prototype: a tap outside the keyboard closes it.
          if (keyboardOn && !(e.target as Element).closest('.key')) setKeyboard(false)
        }}
      >
        <div className="robot-stage">
          <Sparkles burst={burst} big={bigBurst} />
          <RobotFace
            state={faceState}
            turn={faceTurn}
            level={mic.speaking ? mic.level : 0}
            asleep={!awake}
            joy={burst}
            focus={camMode === 'card' ? { x: 0, y: 0.8 } : null}
          />
        </div>
        <AnimatePresence mode="wait">
          {showCaption && (
            <motion.p
              key={caption.id}
              className="caption"
              aria-live="polite"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, transition: { duration: 0.12 } }}
            >
              {caption.text}
            </motion.p>
          )}
        </AnimatePresence>
        {scene.kind === 'face' && !facePassed && !camOpen && (
          <motion.span
            className="faceprogress"
            aria-hidden="true"
            animate={{ scaleX: verifyProgress }}
            transition={{ type: 'spring', stiffness: 120, damping: 20 }}
          />
        )}
        <div className="bottom">
          <div className="speech-slot">
            <div className="robot-message" role="status" aria-live="polite" aria-hidden={!readPhrase || camOpen}>
              {readPhrase ?? lastPhrase.current}
            </div>
            <SpeechBubble text={heardText} id={heardText ? heardAt : 0} hidden={faceTurn !== 'none'} />
            <div
              className="verification-cue"
              role="status"
              aria-label={faceTurn === 'none' ? undefined : `Turn your head ${faceTurn}`}
              hidden={faceTurn === 'none'}
            >
              <span className={`verification-arrow${faceTurn === 'left' ? ' is-left' : ''}`} aria-hidden="true">
                <svg
                  viewBox="0 0 180 80"
                  fill="none"
                  stroke="#a16aff"
                  strokeWidth="9"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M26 40h126m-27-25 27 25-27 25" />
                </svg>
              </span>
            </div>
          </div>
          <button
            type="button"
            className={`key${showKey ? '' : ' key--hidden'}`}
            aria-label={t.keyboard}
            aria-expanded={keyboardOn}
            inert={!showKey || !!readPhrase}
            onClick={() => setKeyboard((k) => !k)}
          >
            <svg viewBox="0 0 76 42" aria-hidden="true" fill="currentColor">
              <path d="M4 3h9v9H4zm15 0h9v9h-9zm15 0h9v9h-9zm15 0h9v9h-9zm15 0h9v9h-9zM11 17h9v9h-9zm15 0h9v9h-9zm15 0h9v9h-9zm15 0h9v9h-9zM4 31h9v9H4zm15 0h39v9H19zm45 0h9v9h-9z" />
            </svg>
          </button>
        </div>
      </div>

      <CameraFrame
        stream={camera.stream}
        mode={camMode}
        success={camMode === 'card' ? scanOk : faceOk}
        label={camLabel}
        progress={verifyProgress}
        turn={scene.kind === 'qface' || scene.kind === 'face' ? turn : 'none'}
      />

      <OnScreenKeyboard
        open={keyboardOn && !readPhrase}
        lang={lang}
        onSend={onTyped}
        onClose={() => setKeyboard(false)}
        onActivity={() => (lastSeen.current = Date.now())}
        resetKey={question ? `q-${question.id}` : 'free'}
        disabled={busy}
        maxLength={question ? 80 : 500}
      />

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
            nobody={!awake || !someoneClose}
            lipOn={lipOn}
            onLip={() =>
              setLipOn((on) => {
                try {
                  localStorage.setItem('robot.lipcheck', on ? 'off' : 'on')
                } catch {
                  // private mode: not remembered
                }
                return !on
              })
            }
            lipStatus={
              !lipOn
                ? t.lipOff
                : profile === 'C'
                  ? t.lipTypeC
                  : lips.error
                    ? lips.error
                    : !lips.ready
                      ? t.lipLoading
                      : !lips.state.face
                        ? t.lipNoFace
                        : `${lips.state.facing ? t.lipFacing : t.lipNotFacing} · ${lips.state.moving ? t.lipMoving : t.lipStill}`
            }
            dropped={mic.dropped}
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
