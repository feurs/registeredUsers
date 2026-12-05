import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { FaceLandmarker } from '@mediapipe/tasks-vision'
// The WASM runtime ships with the app (no CDN), so the robot also works on-premise or offline.
import wasmLoaderPath from '@mediapipe/tasks-vision/vision_wasm_internal.js?url'
import wasmBinaryPath from '@mediapipe/tasks-vision/vision_wasm_internal.wasm?url'

/**
 * Lip check: is the person in front of the robot facing it and moving their lips?
 *
 * MediaPipe Face Landmarker (Apache 2.0) runs in the browser on the robot's own camera video,
 * about 20 times a second. For the closest face it measures:
 * - facing: the nose sits near the middle between the cheeks (head turned < ~25° sideways) and
 *   between forehead and chin (not looking far up or down);
 * - lips moving: the gap between the inner lips divided by the mouth width, over the last 0.4 s.
 *   Speech opens and closes the mouth; a still face, or a smile, stays flat.
 *
 * useMicLevel uses it to bind a sound to this face: recording starts only while the lips move,
 * and a clip is kept only if the lips moved for enough of it. Frames and face points are
 * analysed in memory and dropped; nothing is stored or sent.
 */

const MODEL_URL = '/api/models/face_landmarker.task'
/** Frames analysed at most this often (~20 per second). */
const STEP_MS = 50
/** Lips "move" when the opening changed this much (share of mouth width) within MOVE_WINDOW_MS. */
const MOVE_DELTA = 0.05
const MOVE_WINDOW_MS = 400
/** Keep this much history for the microphone's questions. */
const HISTORY_MS = 20_000
/** Facing the robot: nose position between the cheeks (0.5 = straight) and between forehead and chin. */
const YAW_RANGE: [number, number] = [0.3, 0.7]
const PITCH_RANGE: [number, number] = [0.3, 0.75]

// Face mesh points (MediaPipe's 478-point topology).
const UPPER_LIP = 13
const LOWER_LIP = 14
const MOUTH_LEFT = 61
const MOUTH_RIGHT = 291
const NOSE = 1
const CHEEK_LEFT = 234
const CHEEK_RIGHT = 454
const FOREHEAD = 10
const CHIN = 152

/** What the microphone asks. Times are performance.now() milliseconds. */
export type LipCheck = {
  /** Share (0..1) of analysed frames between `from` and `to` in which the person faced the robot and
   *  moved their lips; null if no frame was analysed then. */
  share: (from: number, to: number) => number | null
  /** The lips moved (while facing the robot) within the last `ms`. */
  recent: (ms: number) => boolean
}

export type LipState = { face: boolean; facing: boolean; moving: boolean }

type Point = { x: number; y: number }
const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)

let shared: Promise<FaceLandmarker> | null = null
/** One model for the page: loading takes a second, and React (dev mode) mounts twice. */
function landmarker(): Promise<FaceLandmarker> {
  const make = (delegate: 'GPU' | 'CPU') =>
    FaceLandmarker.createFromOptions(
      { wasmLoaderPath, wasmBinaryPath },
      { baseOptions: { modelAssetPath: MODEL_URL, delegate }, runningMode: 'VIDEO', numFaces: 2 },
    )
  shared ??= make('GPU').catch(() => make('CPU'))
  shared.catch(() => (shared = null)) // a failed load may be retried later
  return shared
}

export function useLipMotion(video: RefObject<HTMLVideoElement | null>, enabled: boolean) {
  const [ready, setReady] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [state, setState] = useState<LipState>({ face: false, facing: false, moving: false })
  const history = useRef<{ t: number; talking: boolean }[]>([])
  const lastTalking = useRef(-Infinity)

  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    let raf = 0
    let lastRun = 0
    let lastUi = 0
    let lastVideoTime = -1
    const opens: { t: number; open: number }[] = []
    ;(async () => {
      let model: FaceLandmarker
      try {
        model = await landmarker()
      } catch (e) {
        if (!cancelled) setError(`Lip check not available: ${(e as Error).message}`)
        return
      }
      if (cancelled) return
      setReady(true)
      setError(null)
      const tick = (now: number) => {
        raf = requestAnimationFrame(tick)
        const v = video.current
        if (!v || v.readyState < 2 || now - lastRun < STEP_MS || v.currentTime === lastVideoTime) return
        lastRun = now
        lastVideoTime = v.currentTime
        let face = false
        let facing = false
        let moving = false
        try {
          const faces = model.detectForVideo(v, now).faceLandmarks
          // The closest face is the widest one.
          const lm = faces.reduce<(typeof faces)[number] | null>(
            (best, f) => (!best || dist(f[CHEEK_LEFT], f[CHEEK_RIGHT]) > dist(best[CHEEK_LEFT], best[CHEEK_RIGHT]) ? f : best),
            null,
          )
          if (lm) {
            face = true
            const width = lm[CHEEK_RIGHT].x - lm[CHEEK_LEFT].x
            const yaw = width ? (lm[NOSE].x - lm[CHEEK_LEFT].x) / width : 0
            const height = lm[CHIN].y - lm[FOREHEAD].y
            const pitch = height ? (lm[NOSE].y - lm[FOREHEAD].y) / height : 0
            facing = yaw > YAW_RANGE[0] && yaw < YAW_RANGE[1] && pitch > PITCH_RANGE[0] && pitch < PITCH_RANGE[1]
            const open = dist(lm[UPPER_LIP], lm[LOWER_LIP]) / Math.max(1e-6, dist(lm[MOUTH_LEFT], lm[MOUTH_RIGHT]))
            opens.push({ t: now, open })
          }
        } catch {
          // a frame the model could not read: counts as no face
        }
        while (opens.length && now - opens[0].t > MOVE_WINDOW_MS) opens.shift()
        if (face && opens.length > 2) {
          let lo = Infinity
          let hi = -Infinity
          for (const o of opens) {
            lo = Math.min(lo, o.open)
            hi = Math.max(hi, o.open)
          }
          moving = hi - lo > MOVE_DELTA
        }
        if (!face) opens.length = 0
        const talking = facing && moving
        if (talking) lastTalking.current = now
        const h = history.current
        h.push({ t: now, talking })
        while (h.length && now - h[0].t > HISTORY_MS) h.shift()
        if (now - lastUi > 200) {
          lastUi = now
          setState((s) => (s.face === face && s.facing === facing && s.moving === moving ? s : { face, facing, moving }))
        }
      }
      raf = requestAnimationFrame(tick)
    })()
    return () => {
      cancelled = true
      cancelAnimationFrame(raf)
      history.current = []
      setState({ face: false, facing: false, moving: false })
    }
  }, [enabled, video])

  const check = useMemo<LipCheck>(
    () => ({
      share: (from, to) => {
        let n = 0
        let yes = 0
        for (const s of history.current) {
          if (s.t < from || s.t > to) continue
          n++
          if (s.talking) yes++
        }
        return n ? yes / n : null
      },
      recent: (ms) => performance.now() - lastTalking.current <= ms,
    }),
    [],
  )

  return { ready, error, state, check }
}
