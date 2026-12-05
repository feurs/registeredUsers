// Typed calls to the Python backend (src/server). Vite proxies /api in development.

export type Health = {
  ok: boolean
  face: { detector: string; recognizer: string; opencv: string }
  apertus: boolean
  models: string[]
  /** Where guests are kept: MongoDB (survives restarts) or server memory. */
  storage: 'mongodb' | 'memory'
}

export type FaceResult =
  | { face: false; faces: 0; ms: number }
  | { face: true; faces: number; score: number; box: [number, number, number, number]; feature: number[]; ms: number }

export type Description = { text: string; model: string; ms: number }

/** How the robot talks with the guest: A standard (voice), B cannot hear or speak (text + keyboard), C cannot see (voice only). */
export type Profile = 'A' | 'B' | 'C'

export type Guest = {
  user_id: string
  profile: Profile
  /** Not in the QR code, which anyone can read. */
  name: string
  room: string
  issued_at: string
  /** What the guest agreed to at reception. The robot enrols only these. */
  consent: Consent
  enrolled: boolean
  enrolled_at: string | null
  /** Check-in questions answered at the robot (0-2). */
  answers: number
  /** Single-use spare keys the robot handed out after a lost-key check (mock). */
  spare_keys: number
  /** Voice samples averaged into the voice template (0 = none). */
  voice_samples: number
  booking: Booking
  /** Signed card text and its QR code as a PNG data URL. */
  card: string
  qr: string
}

export type Consent = { face: boolean; voice: boolean }

/** Mock booking (server booking.py). Empty for guests made before bookings existed. */
export type Booking = Partial<{
  check_in: string
  nights: number
  check_out: string
  checkout_time: string
  room_type: string
  breakfast: boolean
  /** What the robot asks about (server checkin.py). */
  phone: string
  country: string
  guests: number
}>

export const ROOM_TYPES = ['Single room', 'Double room, river view', 'Junior suite'] as const

/** Head pose, from the person's point of view. */
export type Pose = 'straight' | 'left' | 'right' | 'between' | 'none'

export type VerifyStatus = {
  state: 'running' | 'accepted' | 'rejected'
  elapsed: number
  /** Time limit for the whole check. */
  seconds: number
  /** Liveness challenge, e.g. straight, left, right, straight; `step` is the current index. */
  steps: Pose[]
  step: number
  /** The guest's own straight-ahead head turn, set by the first step. */
  baseline: number | null
  /** How far a turn must go from the baseline (same unit as VerifyFrame.yaw). */
  turn_needed: number
  /** Straight-ahead frames with a face, and how many matched the saved face. */
  frames: number
  matches: number
  ratio: number
  min_ratio: number
  min_frames: number
  liveness?: boolean
  reason?: string
}
/** `registered`: this guest already did the robot check-in. */
type ValidCard = { found: true; valid: true; room: string; consent: Consent; profile: Profile; registered: boolean }
export type CardScan =
  | { found: false }
  | { found: true; valid: false; reason: string }
  | (ValidCard & { next: 'enroll'; session: string })
  | (ValidCard & { next: 'verify'; session: string; status: VerifyStatus; voice_needed: boolean; question_needed: boolean })
  /** Checked in already, without a face template: nothing to enrol, nothing to verify a face with. */
  | (ValidCard & { next: 'registered' })
  /** Valid card, but the guest did not agree to face registration at reception. */
  | (ValidCard & { next: 'no_face'; session: string })
  /** Too many failed checks for this guest: the robot stops and asks them to wait for staff. */
  | (ValidCard & { next: 'locked' })

/** Wi-Fi: a valid room card of a checked-in guest is enough (no face, no voice). */
export type WifiScan =
  | { found: false }
  | { found: true; valid: false }
  | { found: true; valid: true; profile: Profile; ssid: string; password: string }

/** Questions about the stay: a valid room card of a checked-in guest is enough. The token is
 *  card-level: it answers questions (/api/robot/ask) but never reactivates a card. */
export type QuestionCard =
  | { found: false }
  | { found: true; valid: false; reason: string }
  | { found: true; valid: true; room: string; profile: Profile; locked: true }
  | { found: true; valid: true; room: string; profile: Profile; locked: false; token: string }

/** Someone in front of the robot? `size` = face width / frame width, `x` = face centre 0..1 in the image. */
export type Presence = { faces: number; near: boolean; size: number; x: number; ms: number }

export type ChatTurn = { role: 'guest' | 'robot'; text: string }

/** One Apertus agent call (or a code rule), as shown under "Apertus agents". */
export type AgentTrace = { agent: string; result: string; ms: number; fallback: boolean }

export type GuardFlag = 'injection' | 'social_engineering' | 'data_fishing'

/** What the code decided from the guest's command (rules + listener, guard and router agents). */
export type RobotReply = { trace: AgentTrace[]; text: string } & (
  | { action: 'refuse'; flag: GuardFlag }
  | {
      action:
        | 'call_staff'
        | 'start_checkin'
        | 'clarify'
        | 'decline'
        | 'question'
        | 'not_heard'
        | 'unavailable'
        | 'greet'
        | 'lost_key'
        | 'wifi'
        | 'ask_what'
        | 'no_info'
    }
  /** Public hotel information, answered at once (no guest data involved). */
  | { action: 'info'; reply: string }
)

/** Answer to a verified guest's question (stay agent), or a refusal by the guard. */
export type AskReply = { trace: AgentTrace[] } & (
  { action: 'answer'; reply: string } | { action: 'refuse'; flag: GuardFlag }
)

export type VoiceCheck = {
  needed: boolean
  match: boolean
  similarity?: number
  tries_left?: number
  reason?: string // too_short | wrong_sentence | voice | repeat | incomplete | unavailable (the last three use no try)
  /** After a failed try with tries left: the new sentence for the next try (made by the server). */
  phrase?: string
  trace?: AgentTrace[]
}

/** Check-in voice sample, checked locally (speech detector + voice embedding). `repeat` (noise) uses up no try. */
export type VoiceResult =
  | { saved: true; seconds: number; samples: number; trace: AgentTrace[] }
  | {
      saved: false
      reason: 'unavailable' | 'repeat' | 'wrong_sentence' | 'too_short' | 'bad_audio' | 'no_tries'
      tries_left: number
      detail?: string
      trace?: AgentTrace[]
    }

export type Question = { id: string; text: string }

/** One answer about the booking. Never says whether it was right; after the last one, `verified`. */
export type AnswerResult = {
  status: 'ok'
  saved: boolean
  done: boolean
  verified?: boolean
  trace: AgentTrace[]
}

export type BookingStay = {
  nights?: number
  room_type?: string
  breakfast?: boolean
  phone?: string
  country?: string
  guests?: number
}

/** Lost card: who the face picked (only once the face check is accepted), and what comes next. */
export type LostGuest = { profile: Profile; voice_needed: boolean; question_needed: boolean }
export type Lang = 'en' | 'de'

export type VerifyFrame = {
  face: boolean
  faces: number
  similarity: number | null
  match: boolean
  yaw: number | null
  pose: Pose
  ms: number
}

async function request<T>(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new Error('Backend not reachable')
  }
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    // Vite answers 5xx with no JSON when the backend is down.
    if (!data) throw new Error('Backend not running. In src/server run: uv run uvicorn app.main:app --port 5181')
    throw new Error(typeof data.detail === 'string' ? data.detail : `Request failed (${res.status})`)
  }
  return data as T
}

export const api = {
  health: () => request<Health>('/api/health'),
  embed: (image: string) => request<FaceResult>('/api/face/embed', { image }),
  issueCard: (
    name: string,
    room: string,
    consent: Consent,
    profile: Profile = 'A',
    stay: BookingStay = {},
  ) =>
    request<Guest>('/api/reception/guests', {
      name,
      room,
      profile,
      consent_face: consent.face,
      consent_voice: consent.voice,
      ...stay,
    }),
  guests: () => request<Guest[]>('/api/reception/guests'),
  checkOut: (userId: string) =>
    request<{ user_id: string }>(`/api/reception/guests/${encodeURIComponent(userId)}`, undefined, 'DELETE'),
  scanCard: (image: string) => request<CardScan>('/api/card/scan', { image }),
  wifiCard: (image: string) => request<WifiScan>('/api/wifi', { image }),
  questionCard: (image: string) => request<QuestionCard>('/api/question/card', { image }),
  /** Check-in face with liveness (same head-turn challenge as verifyFrame); held by the server until
   *  enrollComplete. A rejected challenge starts again on the next frame while attempts_left > 0. */
  enrollFrame: (session: string, image: string) =>
    request<{ frame: VerifyFrame | null; status: VerifyStatus; attempts_left: number }>(`/api/enroll/${session}/frame`, { image }),
  verifyFrame: (session: string, image: string) =>
    request<{ frame: VerifyFrame | null; status: VerifyStatus; guest?: LostGuest }>(`/api/verify/${session}/frame`, { image }),
  presence: (image: string) => request<Presence>('/api/presence', { image }),
  /** Speech to text (Apertus audio input). Empty text = no clear speech. */
  /** Empty text: nothing clear heard; with unavailable, Apertus could not be reached. */
  hear: (audio: string, lang: Lang) =>
    request<{ text: string; unavailable: boolean; trace: AgentTrace[] }>('/api/robot/hear', { audio, lang }),
  /** The guest's command: spoken (base64 WAV) or typed. */
  command: (input: { audio?: string; text?: string; history?: ChatTurn[]; lang: Lang; context?: 'menu' | 'chat' }) =>
    request<RobotReply>('/api/robot/command', input),
  /** Questions about the stay: verify (face frames via verifyFrame, voice here), then ask with the token. */
  /** Lost card, step 1: the room number (said or typed). Always starts a face check (verifyFrame),
   *  compared with that room's guests only, so the reply never tells whether the room is occupied.
   *  "I don't remember" instead: open_search, the face is compared with every checked-in guest. */
  lostIdentify: (input: { audio?: string; text?: string; lang: Lang }) =>
    request<
      { text?: string; trace?: AgentTrace[] } & (
        | { next: null; reason: 'not_heard' | 'unavailable' | 'no_room' | 'too_many' }
        | { next: 'verify'; session: string; open_search: boolean; reason?: undefined }
      )
    >('/api/lost/identify', input),
  /** Lost card after the face, for a guest without a voice template (type B always): one booking question. */
  verifyQuestion: (session: string, lang: Lang) =>
    request<{ question: Question | null }>(`/api/verify/${session}/question`, { lang }),
  verifyAnswer: (session: string, input: { audio?: string; text?: string; lang: Lang }) =>
    request<{ ok: boolean; reason: 'wrong' | 'not_heard' | 'unavailable' | null; trace?: AgentTrace[] }>(
      `/api/verify/${session}/answer`,
      input,
    ),
  /** Mock key dispenser: a single-use spare key for the verified guest's room. */
  spareKey: (token: string) =>
    request<{ issued: boolean; room: string; single_use: boolean; spare_keys: number }>('/api/keys/spare', { token }),
  /** A fresh sentence to read aloud for the voice check. */
  verifyPhrase: (session: string, lang: Lang) => request<{ text: string }>(`/api/verify/${session}/phrase`, { lang }),
  verifyVoice: (session: string, audio: string) => request<VoiceCheck>(`/api/verify/${session}/voice`, { audio }),
  verifyComplete: (session: string) =>
    request<{ verified: boolean; face: boolean; voice: boolean; token?: string }>(
      `/api/verify/${session}/complete`,
      {},
    ),
  /** The conversation is kept on the server with the token; only the new question is sent. */
  ask: (token: string, text: string, lang: Lang) => request<AskReply>('/api/robot/ask', { token, text, lang }),
  /** Check-in sentence for the voice template: at most 6 words (type A), 5 (type C). */
  enrollPhrase: (session: string, lang: Lang) => request<{ text: string }>(`/api/enroll/${session}/phrase`, { lang }),
  /** Voice sample: held by the server until enrollComplete. */
  enrollVoice: (session: string, audio: string) => request<VoiceResult>(`/api/enroll/${session}/voice`, { audio }),
  /** Code checks the profile's steps (face + voice or booking question) and only then saves face and voice. */
  enrollComplete: (session: string) =>
    request<
      { done: true; room: string; face: boolean; voice: boolean } | { done: false; face: boolean; second: boolean }
    >(`/api/enroll/${session}/complete`, {}),
  enrollQuestions: (session: string, lang: Lang) =>
    request<{ questions: Question[]; trace: AgentTrace[] }>(`/api/enroll/${session}/questions`, { lang }),
  enrollAnswer: (session: string, question: string, answer: string, lang: Lang) =>
    request<AnswerResult>(`/api/enroll/${session}/answer`, { question, answer, lang }),
  describe: (image: string, prompt: string, model: string) =>
    request<Description>('/api/describe', { image, prompt, model }),
  /** Dev only: Piper says the text; returns base64 WAV, the same format the microphone hands over. */
  speechWav: async (text: string, lang: Lang): Promise<string> => {
    let res: Response
    try {
      res = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, lang }),
      })
    } catch {
      throw new Error('Backend not reachable')
    }
    if (!res.ok) throw new Error(`Text to speech failed (${res.status})`)
    const bytes = new Uint8Array(await res.arrayBuffer())
    let bin = ''
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    return btoa(bin)
  },
}
