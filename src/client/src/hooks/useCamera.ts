import { useCallback, useEffect, useRef, useState } from 'react'

/** Webcam stream bound to a <video>, plus a frame grabber. Stops the camera on unmount. */
export function useCamera({ autoStart = false } = {}) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [error, setError] = useState<string | null>(null)
  const mounted = useRef(false)

  useEffect(() => {
    if (videoRef.current) videoRef.current.srcObject = stream
    return () => stream?.getTracks().forEach((t) => t.stop())
  }, [stream])

  const start = useCallback(async () => {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720 }, audio: false })
      // The page may have been left while the browser was asking for the camera.
      if (!mounted.current) return s.getTracks().forEach((t) => t.stop())
      setStream(s)
      setError(null)
    } catch (e) {
      setError(`Camera not available: ${(e as Error).message}`)
    }
  }, [])

  useEffect(() => {
    mounted.current = true
    if (autoStart) start()
    return () => {
      mounted.current = false
    }
  }, [autoStart, start])

  const stop = useCallback(() => setStream(null), [])

  /** Current frame as a JPEG data URL, 512 px wide: enough for the models, small to send. */
  const grab = useCallback((): string | null => {
    const video = videoRef.current
    if (!video?.videoWidth) return null
    const w = 512
    const h = Math.round((video.videoHeight / video.videoWidth) * w)
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    canvas.getContext('2d')!.drawImage(video, 0, 0, w, h)
    return canvas.toDataURL('image/jpeg', 0.7)
  }, [])

  return { videoRef, stream, active: stream !== null, error, start, stop, grab }
}
