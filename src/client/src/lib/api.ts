// Typed calls to the Python backend (src/server). Vite proxies /api in development.

export type Health = {
  ok: boolean
  face: { detector: string; recognizer: string; opencv: string }
  apertus: boolean
  models: string[]
}

export type FaceResult =
  | { face: false; faces: 0; ms: number }
  | { face: true; faces: number; score: number; box: [number, number, number, number]; feature: number[]; ms: number }

export type Description = { text: string; model: string; ms: number }

export type Guest = {
  user_id: string
  room: string
  issued_at: string
  enrolled: boolean
  enrolled_at: string | null
  /** Signed card text and its QR code as a PNG data URL. */
  card: string
  qr: string
}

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
export type CardScan =
  | { found: false }
  | { found: true; valid: false; reason: string }
  | { found: true; valid: true; room: string; next: 'enroll'; session: string }
  | { found: true; valid: true; room: string; next: 'verify'; session: string; status: VerifyStatus }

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
  issueCard: (room: string) => request<Guest>('/api/reception/guests', { room }),
  guests: () => request<Guest[]>('/api/reception/guests'),
  checkOut: (userId: string) => request<{ user_id: string }>(`/api/reception/guests/${encodeURIComponent(userId)}`, undefined, 'DELETE'),
  scanCard: (image: string) => request<CardScan>('/api/card/scan', { image }),
  enroll: (session: string, image: string) => request<{ room: string; enrolled_at: string }>(`/api/enroll/${session}`, { image }),
  verifyFrame: (session: string, image: string) =>
    request<{ frame: VerifyFrame | null; status: VerifyStatus }>(`/api/verify/${session}/frame`, { image }),
  describe: (image: string, prompt: string, model: string) => request<Description>('/api/describe', { image, prompt, model }),
}
