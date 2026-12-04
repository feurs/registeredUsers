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

async function request<T>(path: string, body?: unknown): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, body === undefined ? undefined : {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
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
  describe: (image: string, prompt: string, model: string) => request<Description>('/api/describe', { image, prompt, model }),
}
