import { useEffect, useState } from 'react'

const format = () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

/** Current time as HH:MM, updated every 15 s. */
export function useClock() {
  const [time, setTime] = useState(format)
  useEffect(() => {
    const id = setInterval(() => setTime(format()), 15_000)
    return () => clearInterval(id)
  }, [])
  return time
}
