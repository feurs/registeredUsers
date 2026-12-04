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

export type Guest = {
  user_id: string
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
  /** Signed card text and its QR code as a PNG data URL. */
  card: string
  qr: string
}

export type Consent = { face: boolean; voice: boolean }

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
type ValidCard = { found: true; valid: true; room: string; consent: Consent; registered: boolean }
export type CardScan =
  | { found: false }
  | { found: true; valid: false; reason: string }
  | (ValidCard & { next: 'enroll'; session: string })
  | (ValidCard & { next: 'verify'; session: string; status: VerifyStatus })
  /** Valid card, but the guest did not agree to face registration at reception. */
  | (ValidCard & { next: 'no_face'; session: string })

/** Someone in front of the robot? `size` = face width / frame width, `x` = face centre 0..1 in the image. */
export type Presence = { faces: number; near: boolean; size: number; x: number; ms: number }

export type ChatTurn = { role: 'guest' | 'robot'; text: string }

/** One Apertus agent call (or a code rule), as shown under "Apertus agents". */
export type AgentTrace = { agent: string; result: string; ms: number; fallback: boolean }

export type GuardFlag = 'injection' | 'social_engineering' | 'data_fishing'

/** What the code decided after the guard and router agents read a guest message. */
export type RobotReply = { trace: AgentTrace[] } & (
  | { action: 'refuse'; flag: GuardFlag }
  | { action: 'call_staff' | 'start_checkin' | 'clarify' }
  | { action: 'answer'; reply: string }
)

export type Question = { id: string; text: string }

export type AnswerResult = {
  status: 'ok' | 'unclear' | 'rejected'
  /** rejected: too_easy | too_short | too_long | empty | a guard flag */
  reason?: string
  saved: boolean
  done?: boolean
  trace: AgentTrace[]
}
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
  issueCard: (name: string, room: string, consent: Consent) =>
    request<Guest>('/api/reception/guests', { name, room, consent_face: consent.face, consent_voice: consent.voice }),
  guests: () => request<Guest[]>('/api/reception/guests'),
  checkOut: (userId: string) => request<{ user_id: string }>(`/api/reception/guests/${encodeURIComponent(userId)}`, undefined, 'DELETE'),
  scanCard: (image: string) => request<CardScan>('/api/card/scan', { image }),
  enroll: (session: string, image: string) => request<{ room: string; enrolled_at: string }>(`/api/enroll/${session}`, { image }),
  verifyFrame: (session: string, image: string) =>
    request<{ frame: VerifyFrame | null; status: VerifyStatus }>(`/api/verify/${session}/frame`, { image }),
  presence: (image: string) => request<Presence>('/api/presence', { image }),
  robotMessage: (text: string, history: ChatTurn[], lang: Lang, mode: 'menu' | 'chat') =>
    request<RobotReply>('/api/robot/message', { text, history, lang, mode }),
  enrollQuestions: (session: string, lang: Lang) =>
    request<{ questions: Question[]; trace: AgentTrace[] }>(`/api/enroll/${session}/questions`, { lang }),
  enrollAnswer: (session: string, question: string, answer: string, lang: Lang) =>
    request<AnswerResult>(`/api/enroll/${session}/answer`, { question, answer, lang }),
  describe: (image: string, prompt: string, model: string) => request<Description>('/api/describe', { image, prompt, model }),
}
