import { useEffect, useState } from 'react'
import { api, type Presence } from '../lib/api'

/** ~3 checks a second is enough to notice someone walking up. */
const GAP_MS = 300
/** Near for this many checks in a row = someone is really there (not a face passing by). */
const NEAR_IN_A_ROW = 3

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * Watches the camera for a person close to the robot. Frames go to the local backend for
 * face detection only (no template, nothing stored). `near` turns on after a few close
 * frames in a row; the page decides when the person has left.
 */
export function usePresence(grab: () => string | null, enabled: boolean) {
  const [near, setNear] = useState(false)
  const [last, setLast] = useState<Presence | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    let inARow = 0
    ;(async () => {
      while (!cancelled) {
        const started = performance.now()
        const image = grab()
        if (image) {
          try {
            const p = await api.presence(image)
            if (cancelled) return
            inARow = p.near ? inARow + 1 : 0
            setNear(inARow >= NEAR_IN_A_ROW)
            setLast(p)
            setError(null)
          } catch (e) {
            setError((e as Error).message)
          }
        }
        await sleep(Math.max(0, GAP_MS - (performance.now() - started)))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [grab, enabled])

  return { near, last, error }
}
