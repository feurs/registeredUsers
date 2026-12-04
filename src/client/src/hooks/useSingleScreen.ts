import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Only one robot screen may be active at a time: the newest visible tab or window.
 * Two open robot tabs both saw the guest and talked over each other. A hidden tab is never
 * active (browsers throttle its timers but still play its sound). `claim()` takes over.
 */
export function useSingleScreen() {
  const id = useRef(Math.random().toString(36).slice(2))
  const channel = useRef<BroadcastChannel | null>(null)
  const [active, setActive] = useState(() => document.visibilityState === 'visible')

  const claim = useCallback(() => {
    if (document.visibilityState !== 'visible') return
    setActive(true)
    channel.current?.postMessage({ claim: id.current })
  }, [])

  useEffect(() => {
    const ch = 'BroadcastChannel' in window ? new BroadcastChannel('robot-screen') : null
    channel.current = ch
    if (ch) ch.onmessage = (e) => e.data?.claim && e.data.claim !== id.current && setActive(false)
    const onVisibility = () => (document.visibilityState === 'visible' ? claim() : setActive(false))
    document.addEventListener('visibilitychange', onVisibility)
    claim()
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      ch?.close()
      channel.current = null
    }
  }, [claim])

  return { active, claim }
}
