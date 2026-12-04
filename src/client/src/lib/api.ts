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

export type Guest = { room: string; checked_in_at: string }
export type CheckInResult = Guest & { detection_score: number }

export type VerifyStatus = {
  state: 'running' | 'accepted' | 'rejected'
  elapsed: number
  seconds: number
  frames: number
  matches: number
  ratio: number
  min_ratio: number
  min_frames: number
  reason?: string
}
export type VerifyFrame = { face: boolean; faces: number; similarity: number | null; match: boolean; ms: number }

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
  checkIn: (image: string, room: string) => request<CheckInResult>('/api/check-in', { image, room }),
  guests: () => request<Guest[]>('/api/guests'),
  checkOut: (room: string) => request<{ room: string }>(`/api/guests/${encodeURIComponent(room)}`, undefined, 'DELETE'),
  startVerify: (room: string) => request<{ session: string; room: string; status: VerifyStatus }>('/api/verify', { room }),
  verifyFrame: (session: string, image: string) =>
    request<{ frame: VerifyFrame | null; status: VerifyStatus }>(`/api/verify/${session}/frame`, { image }),
  describe: (image: string, prompt: string, model: string) => request<Description>('/api/describe', { image, prompt, model }),
}
