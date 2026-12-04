/**
 * One AudioContext for the whole page, shared by the microphone meter and the robot's voice.
 * Two contexts at once (often with different sample rates) made Safari on macOS drop the
 * microphone after the first spoken line. Never closed: it lives as long as the page.
 */
let shared: AudioContext | null = null

export function audioContext(): AudioContext {
  return (shared ??= new AudioContext())
}

/** Call from a tap: browsers keep audio suspended until the user touches the page. */
export function unlockAudio() {
  audioContext()
    .resume()
    .catch(() => {})
}
