/**
 * The robot's face animation, ported from the designer's prototype (robot-face.html).
 * One requestAnimationFrame loop drives the SVG directly: React only sets the state.
 *
 * - idle: blinks, glances left/right now and then;
 * - listening: the frame turns into a moving wave (louder with the microphone level);
 * - thinking: a bright light runs around the frame;
 * - speaking: a soft mouth talks in syllables, the eyes lift and tilt with it;
 * - turn left/right (liveness check): the eyes show the head turn, again and again.
 * Added for the robot: sleep (eyes close, the frame breathes), a happy squint with a smile after a
 * success, and a focus point (the eyes look down at the camera frame while a card is shown).
 */

export type FaceState = 'idle' | 'listening' | 'speaking' | 'thinking'
export type Turn = 'none' | 'left' | 'right'

export type FaceEngine = {
  setState: (state: FaceState) => void
  setTurn: (turn: Turn) => void
  /** Microphone level 0..1 while the guest speaks: a stronger wave on the frame. */
  setLevel: (level: number) => void
  /** Nobody there: the eyes close slowly and the frame breathes; waking opens them again. */
  setAsleep: (asleep: boolean) => void
  /** A success: happy squint and a smile for about a second. */
  happy: () => void
  /** Look at a point (-1..1) and stay there, e.g. down at the camera frame; null = free again. */
  setFocus: (focus: { x: number; y: number } | null) => void
  destroy: () => void
}

type EyeTextures = { left: string; right: string }
let textures: EyeTextures | null = null

const EYE_WIDTH = 56.4395
const EYE_HEIGHT = 86
const EYE_PADDING = 24
const EYE_RESOLUTION = 4

/**
 * Figma progressive layer blur: interpolate Gaussian kernels (not opacity) between a sharp
 * and a blurred silhouette. Built once per page load (about 30 canvas blurs).
 */
function buildEyeTextures(): EyeTextures {
  if (textures) return textures
  const padding = EYE_PADDING
  const resolution = EYE_RESOLUTION
  const maxSigma = 14.6 / 2
  const levels = 32
  const width = Math.ceil((EYE_WIDTH + padding * 2) * resolution)
  const height = Math.ceil((EYE_HEIGHT + padding * 2) * resolution)
  const source = document.createElement('canvas')
  source.width = width
  source.height = height
  const sourceContext = source.getContext('2d')!
  sourceContext.scale(resolution, resolution)
  sourceContext.fillStyle = '#9257FF'
  sourceContext.beginPath()
  sourceContext.roundRect(padding, padding, EYE_WIDTH, EYE_HEIGHT, 52)
  sourceContext.fill()

  const working = document.createElement('canvas')
  working.width = width
  working.height = height
  const context = working.getContext('2d', { willReadFrequently: true })!
  const kernels: Uint8ClampedArray[] = []
  for (let level = 0; level <= levels; level++) {
    context.clearRect(0, 0, width, height)
    context.filter = level ? `blur(${(maxSigma * resolution * level) / levels}px)` : 'none'
    context.drawImage(source, 0, 0)
    kernels.push(context.getImageData(0, 0, width, height).data)
  }
  const output = context.createImageData(width, height)
  for (let col = 0; col < width; col++) {
    const localX = col / resolution - padding
    // The reference's blur handle ends at the inner edge and starts
    // about 24 design units beyond the outer edge.
    const amount = Math.max(0, Math.min(1, (EYE_WIDTH - localX) / (EYE_WIDTH + 24)))
    const kernel = amount * levels
    const lower = Math.floor(kernel)
    const upper = Math.min(levels, lower + 1)
    const weight = kernel - lower
    for (let row = 0; row < height; row++) {
      const index = (row * width + col) * 4
      output.data[index] = 146
      output.data[index + 1] = 87
      output.data[index + 2] = 255
      output.data[index + 3] = kernels[lower][index + 3] * (1 - weight) + kernels[upper][index + 3] * weight
    }
  }
  context.filter = 'none'
  context.putImageData(output, 0, 0)
  const left = working.toDataURL('image/png')
  // Mirror the finished progressive blur, including the sharp edge.
  sourceContext.resetTransform()
  sourceContext.clearRect(0, 0, width, height)
  sourceContext.putImageData(output, 0, 0)
  context.clearRect(0, 0, width, height)
  context.save()
  context.translate(width, 0)
  context.scale(-1, 1)
  context.drawImage(source, 0, 0)
  context.restore()
  const right = working.toDataURL('image/png')
  textures = { left, right }
  return textures
}

const SVG_NS = 'http://www.w3.org/2000/svg'

export function createFaceEngine(svg: SVGSVGElement): FaceEngine {
  const $ = <T extends Element>(selector: string) => svg.querySelector(selector) as T
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')

  // ---------- eyes: two blurred textures per eye, cross-faded by the gaze direction ----------
  const eyeTextures = buildEyeTextures()
  const width = Math.ceil((EYE_WIDTH + EYE_PADDING * 2) * EYE_RESOLUTION)
  const height = Math.ceil((EYE_HEIGHT + EYE_PADDING * 2) * EYE_RESOLUTION)
  const size = 182 / EYE_HEIGHT
  const eyeLayers = [...svg.querySelectorAll<SVGImageElement>('.progressive-eye')].map((image) => {
    const isLeft = image.dataset.side === 'left'
    image.setAttribute('x', String((isLeft ? 180 : 516) - EYE_PADDING * size))
    image.setAttribute('y', String(124 - EYE_PADDING * size))
    image.setAttribute('width', String((width / EYE_RESOLUTION) * size))
    image.setAttribute('height', String((height / EYE_RESOLUTION) * size))
    const group = document.createElementNS(SVG_NS, 'g')
    group.style.isolation = 'isolate'
    const opposite = image.cloneNode() as SVGImageElement
    image.replaceWith(group)
    group.append(image, opposite)
    image.setAttribute('href', eyeTextures.left)
    opposite.setAttribute('href', eyeTextures.right)
    image.style.mixBlendMode = opposite.style.mixBlendMode = 'plus-lighter'
    const blend = isLeft ? 0 : 1
    image.setAttribute('opacity', String(1 - blend))
    opposite.setAttribute('opacity', String(blend))
    return { image, opposite, group, blend, defaultBlend: blend }
  })

  function updateBlurDirection(direction: number, dt: number, immediate = false) {
    const smoothing = immediate || reducedMotion.matches ? 1 : 1 - Math.exp(-dt / 0.12)
    eyeLayers.forEach((layer) => {
      const target = direction > 0 ? 0 : direction < 0 ? 1 : layer.defaultBlend
      layer.blend += (target - layer.blend) * smoothing
      if (Math.abs(target - layer.blend) < 0.001) layer.blend = target
      layer.image.setAttribute('opacity', (1 - layer.blend).toFixed(4))
      layer.opposite.setAttribute('opacity', layer.blend.toFixed(4))
    })
  }

  const gaze = $<SVGGElement>('#gaze')
  const shapes = $<SVGGElement>('#eye-shapes')
  const trail = $<SVGGElement>('#trail')

  let state: FaceState = 'idle'
  let x = 0
  let y = 0
  let vx = 0
  let vy = 0
  let targetX = 0
  let targetY = 0
  let manualUntil = 0
  let nextLook = performance.now() + 6000
  let nextBlink = performance.now() + 3400
  let blinkStart = -Infinity
  let lastTime = 0
  let centerReturn: { start: number; switched: boolean } | null = null
  let verificationMode: Turn = 'none'
  let verificationStart = 0
  let micLevel = 0
  let sleepTarget = 0
  let sleep = 0
  let joyStart = -Infinity
  let focus: { x: number; y: number } | null = null

  function lookAt(nx: number, ny: number, hold = 1800) {
    const now = performance.now()
    const returning = Math.abs(nx) < 0.01 && Math.abs(ny) < 0.01
    if (returning && Math.abs(x) > 2 && !reducedMotion.matches) {
      centerReturn ??= { start: now, switched: false }
      nextBlink = now + 3200 + Math.random() * 3400
    } else if (!returning) {
      centerReturn = null
    }
    targetX = Math.max(-1, Math.min(1, nx)) * 78
    targetY = Math.max(-1, Math.min(1, ny)) * 58
    manualUntil = performance.now() + hold
  }

  function verificationPose(time: number) {
    const direction = verificationMode === 'left' ? -1 : 1
    const smooth = (value: number) => {
      const t = Math.max(0, Math.min(1, value))
      return t * t * t * (t * (t * 6 - 15) + 10)
    }
    if (reducedMotion.matches) return { x: direction * 110, turn: 1, blink: 1, direction }
    const phase = ((time - verificationStart) / 1000) % 3.15
    const turn = phase < 2.1 ? smooth((phase - 0.35) / 0.7) : 0
    const blink =
      phase < 1.94
        ? 1
        : phase < 2.06
          ? 1 - smooth((phase - 1.94) / 0.12)
          : phase < 2.14
            ? 0
            : smooth((phase - 2.14) / 0.2)
    return { x: direction * 124 * turn, turn, blink, direction: turn > 0.001 ? direction : 0 }
  }

  // ---------- frame (rim) and mouth ----------
  const rim = $<SVGRectElement>('.rim')
  const frameEnergy = $<SVGPathElement>('#frame-energy')
  const frameLoader = $<SVGGElement>('#frame-loader')
  const robotMouth = $<SVGGElement>('#robot-mouth')
  const loaderColor = $<HTMLDivElement>('.loader-color')
  const loaderContour = $<SVGPathElement>('#loader-contour')
  const energyColor = $<SVGLinearGradientElement>('#energy-color')
  const mouthRibbon = $<SVGPathElement>('#mouth-ribbon')
  const perimeter = rim.getTotalLength()
  const frameSamples = Array.from({ length: 400 }, (_, index) => {
    const distance = (index / 400) * perimeter
    const point = rim.getPointAtLength(distance)
    const before = rim.getPointAtLength((distance - 1 + perimeter) % perimeter)
    const after = rim.getPointAtLength((distance + 1) % perimeter)
    const dx = after.x - before.x
    const dy = after.y - before.y
    const length = Math.hypot(dx, dy) || 1
    return { x: point.x, y: point.y, nx: dy / length, ny: -dx / length, phase: index / 400 }
  })
  let energyOpacity = 0
  let loaderOpacity = 0
  let frameAmplitude = 0
  let mouthOpacity = 0
  let mouthOpening = 0
  let loaderAngle = 0
  let speechLift = 0
  let speechTilt = 0
  let speechExpression = 0

  // Short syllables and quiet pauses, with a stable upper lip.
  const timings = [0, 0.12, 0.28, 0.43, 0.61, 0.79, 1.02, 1.17, 1.38, 1.53, 1.81, 2.2, 2.65]
  const openings = [0, 0.15, 0.58, 0.18, 0.44, 0.23, 0.68, 0.3, 0.5, 0.13, 0, 0, 0]

  function animateFrame(time: number, dt: number) {
    const smoothing = reducedMotion.matches ? 1 : 1 - Math.exp(-dt / 0.18)
    const activeEnergy = state === 'listening'
    energyOpacity += ((activeEnergy ? 1 : 0) - energyOpacity) * smoothing
    loaderOpacity += ((state === 'thinking' ? 1 : 0) - loaderOpacity) * smoothing
    const seconds = reducedMotion.matches ? 0 : time / 1000
    const speed = 135 + 78 * Math.sin(seconds * 2.1) + 28 * Math.sin(seconds * 4.3 + 0.5)
    if (!reducedMotion.matches && (state === 'thinking' || state === 'listening')) loaderAngle += speed * dt
    loaderColor.style.transform = `translate(-50%, -50%) rotate(${loaderAngle}deg)`
    loaderColor.style.filter = `brightness(${1.05 + (0.25 * speed) / 241})`
    energyColor.setAttribute('gradientTransform', `rotate(${loaderAngle * 0.4} 410 274)`)
    if (loaderOpacity > 0.001) {
      const outer: string[] = []
      const inner: string[] = []
      frameSamples.forEach((point) => {
        const angle = (Math.atan2(point.x - 410, -(point.y - 285)) * 180) / Math.PI
        const light = Math.exp((Math.cos(((angle - loaderAngle - 155) * Math.PI) / 180) - 1) * 5)
        const halfWidth = 3.2 + light * (4.5 + speed / 100)
        outer.push(`${(point.x + point.nx * halfWidth).toFixed(2)} ${(point.y + point.ny * halfWidth).toFixed(2)}`)
        inner.push(`${(point.x - point.nx * halfWidth).toFixed(2)} ${(point.y - point.ny * halfWidth).toFixed(2)}`)
      })
      loaderContour.setAttribute('d', `M${outer.join(' L')} Z M${inner.reverse().join(' L')} Z`)
    }
    // The wave grows with the guest's voice (our addition: the prototype had no microphone).
    const envelope = state === 'listening' ? 3.5 + 3 * (0.5 + 0.5 * Math.sin(seconds * 2.2)) + micLevel * 7 : 0
    frameAmplitude += (envelope - frameAmplitude) * smoothing
    if (energyOpacity > 0.001) {
      const points = frameSamples.map((point) => {
        const phase = point.phase * Math.PI * 2
        const signal =
          0.55 * Math.sin(phase * 11 - seconds * 3.6) +
          0.3 * Math.sin(phase * 19 + seconds * 4.5) +
          0.15 * Math.sin(phase * 31 - seconds * 5.4)
        const offset = reducedMotion.matches ? 0 : signal * frameAmplitude
        return `${(point.x + point.nx * offset).toFixed(2)} ${(point.y + point.ny * offset).toFixed(2)}`
      })
      frameEnergy.setAttribute('d', `M${points.join(' L')} Z`)
    }
    frameEnergy.setAttribute('opacity', energyOpacity.toFixed(3))
    frameLoader.setAttribute('opacity', loaderOpacity.toFixed(3))
    // The animated contour replaces the static outline entirely.
    const breathe = 1 - sleep * (0.45 + 0.3 * Math.sin(seconds * 1.3))
    const baseOpacity = Math.max(0, 1 - energyOpacity - loaderOpacity) * breathe
    rim.style.opacity = baseOpacity < 0.005 ? '0' : String(baseOpacity)
    rim.style.strokeWidth = String(10 + 5 * joyAmount(time))
    // A closed smile while happy (our addition), the talking mouth while speaking.
    mouthOpacity += (Math.max(state === 'speaking' ? 1 : 0, joyAmount(time) * 0.9) - mouthOpacity) * smoothing
    const phraseTime = seconds % 2.65
    let segment = 0
    while (segment < timings.length - 2 && phraseTime > timings[segment + 1]) segment++
    const progress = (phraseTime - timings[segment]) / (timings[segment + 1] - timings[segment])
    const ease = progress * progress * (3 - 2 * progress)
    const articulation = openings[segment] * (1 - ease) + openings[segment + 1] * ease
    const desiredOpening = state === 'speaking' ? (reducedMotion.matches ? 0.25 : articulation) : 0
    const response = desiredOpening > mouthOpening ? 0.055 : 0.075
    mouthOpening += (desiredOpening - mouthOpening) * (reducedMotion.matches ? 1 : 1 - Math.exp(-dt / response))
    const gestureSmoothing = reducedMotion.matches ? 1 : 1 - Math.exp(-dt / 0.14)
    const desiredLift = reducedMotion.matches ? 0 : -mouthOpening * 11 + Math.sin(seconds * 3.1) * 3 * mouthOpacity
    const desiredTilt = reducedMotion.matches ? 0 : Math.sin(seconds * 1.9 + 0.6) * 1.3 * mouthOpacity
    speechLift += (desiredLift - speechLift) * gestureSmoothing
    speechTilt += (desiredTilt - speechTilt) * gestureSmoothing
    speechExpression += ((reducedMotion.matches ? 0 : mouthOpening) - speechExpression) * gestureSmoothing
    const mouthWidth = 116 + mouthOpening * 8
    const center = 410
    const cy = 392 + speechLift
    const left = center - mouthWidth / 2
    const right = center + mouthWidth / 2
    const top = cy + 4 - mouthOpening * 12
    const bottom = cy + 12 + mouthOpening * 20
    const d = [
      'M', left, cy,
      'C', left, cy + (top - cy) * 0.6, center - mouthWidth * 0.25, top, center, top,
      'C', center + mouthWidth * 0.25, top, right, cy + (top - cy) * 0.6, right, cy,
      'C', right, cy + (bottom - cy) * 0.7, center + mouthWidth * 0.27, bottom, center, bottom,
      'C', center - mouthWidth * 0.27, bottom, left, cy + (bottom - cy) * 0.7, left, cy, 'Z',
    ] // prettier-ignore
      .map((value) => (typeof value === 'number' ? value.toFixed(2) : value))
      .join(' ')
    mouthRibbon.setAttribute('d', d)
    robotMouth.setAttribute('transform', `rotate(${speechTilt.toFixed(3)} 410 ${cy.toFixed(2)})`)
    robotMouth.setAttribute('opacity', mouthOpacity < 0.005 ? '0' : mouthOpacity.toFixed(3))
  }

  /** 0..1: rises in 0.15 s, holds, falls in 0.45 s (about 1.4 s in all). */
  function joyAmount(time: number) {
    const age = (time - joyStart) / 1000
    if (age < 0 || age > 1.4 || reducedMotion.matches) return 0
    const ease = (t: number) => t * t * (3 - 2 * t)
    return age < 0.15 ? ease(age / 0.15) : age < 0.95 ? 1 : ease(1 - (age - 0.95) / 0.45)
  }

  let frame = 0
  function animate(time: number) {
    const dt = Math.min((time - (lastTime || time)) / 1000, 0.032)
    lastTime = time
    // Eyes close slower than they open: falling asleep is calm, waking up is lively.
    sleep += (sleepTarget - sleep) * (reducedMotion.matches ? 1 : 1 - Math.exp(-dt / (sleepTarget > sleep ? 0.6 : 0.22)))
    animateFrame(time, dt)
    if (focus && verificationMode === 'none') {
      targetX = focus.x * 78
      targetY = focus.y * 58
      manualUntil = time + 1000
    }
    if (
      sleep < 0.5 &&
      verificationMode === 'none' &&
      state === 'idle' &&
      !reducedMotion.matches &&
      time > manualUntil &&
      time > nextLook
    ) {
      const poses: [number, number][] = Math.abs(targetX) > 1 ? [[0, 0]] : [[-0.8, 0], [0.8, 0]]
      lookAt(...poses[Math.floor(Math.random() * poses.length)], 0)
      nextLook = time + (Math.abs(targetX) > 1 ? 2000 + Math.random() * 1000 : 5000 + Math.random() * 3000)
    }
    if (time > nextBlink && !centerReturn && sleep < 0.5) {
      blinkStart = time
      nextBlink = time + 3200 + Math.random() * 3400
    }
    const returnAge = centerReturn ? time - centerReturn.start : -1
    if (centerReturn && (returnAge >= 90 || reducedMotion.matches) && !centerReturn.switched) {
      // Recenter and restore the default blur while the lids are shut.
      x = targetX
      y = targetY
      vx = vy = 0
      updateBlurDirection(0, dt, true)
      centerReturn.switched = true
    }
    const verification = verificationMode !== 'none' ? verificationPose(time) : null
    if (verification) {
      const previousX = x
      x = verification.x
      y = 0
      targetX = x
      targetY = 0
      vx = dt > 0 ? (x - previousX) / dt : 0
      vy = 0
      // The position reset happens fully inside the verification blink.
      if (verification.blink < 0.08) vx = 0
    } else if (reducedMotion.matches) {
      x = targetX
      y = targetY
      vx = vy = 0
    } else if (!centerReturn) {
      // A damped spring gives every gaze direction the same soft settle.
      vx += ((targetX - x) * 110 - vx * 21) * dt
      vy += ((targetY - y) * 110 - vy * 21) * dt
      x += vx * dt
      y += vy * dt
    }
    // Both eyes blur behind the movement. Once a side gaze settles,
    // keep its direction; restore mirrored outer edges only at center.
    const remainingX = targetX - x
    const direction =
      Math.abs(remainingX) > 0.5 ? Math.sign(remainingX) : Math.abs(targetX) > 0.5 ? Math.sign(targetX) : 0
    if (!centerReturn)
      updateBlurDirection(
        verification ? verification.direction : direction,
        dt,
        !!verification && verification.blink < 0.08,
      )
    const blinkAge = time - blinkStart
    let blink = !reducedMotion.matches && blinkAge < 180 ? 1 - 0.94 * Math.sin((blinkAge / 180) * Math.PI) : 1
    if (centerReturn) {
      const smooth = (value: number) => {
        const t = Math.max(0, Math.min(1, value))
        return t * t * (3 - 2 * t)
      }
      blink = reducedMotion.matches ? 1 : returnAge < 90 ? 1 - smooth(returnAge / 90) : smooth((returnAge - 130) / 130)
      if (returnAge >= 260 || reducedMotion.matches) centerReturn = null
    }
    if (verification) blink = verification.blink
    const joy = joyAmount(time)
    const eyeHeight =
      blink *
      (1 - 0.9 * sleep) *
      (1 - 0.42 * joy) *
      (1 +
        speechExpression * 0.12 -
        (reducedMotion.matches ? 0 : mouthOpacity * 0.025) +
        (verification ? verification.turn * 0.04 : 0))
    const eyeWidth = 1 + speechExpression * 0.035 + 0.07 * joy - (verification ? verification.turn * 0.08 : 0)
    const eyeY = y + speechLift * 0.5 + 22 * sleep - 14 * joy
    gaze.setAttribute('transform', `translate(${x.toFixed(2)} ${eyeY.toFixed(2)}) rotate(${(speechTilt * 0.35).toFixed(3)} 410 215)`)
    shapes.setAttribute(
      'transform',
      `translate(410 215) scale(${eyeWidth.toFixed(3)} ${eyeHeight.toFixed(3)}) translate(-410 -215)`,
    )
    // The blurred copy lags behind velocity in any direction.
    const trailX = Math.max(-26, Math.min(26, -vx * 0.035))
    const trailY = Math.max(-18, Math.min(18, -vy * 0.035))
    trail.setAttribute('transform', `translate(${trailX.toFixed(2)} ${trailY.toFixed(2)})`)
    trail.setAttribute('opacity', reducedMotion.matches ? '0' : String(blink * Math.min(0.5, Math.hypot(vx, vy) / 900)))
    frame = requestAnimationFrame(animate)
  }
  frame = requestAnimationFrame(animate)

  return {
    setState(next) {
      if (next === state) return
      state = next
      if (verificationMode === 'none') lookAt(0, 0)
      nextLook = performance.now() + 5000 + Math.random() * 3000
    },
    setTurn(direction) {
      if (direction === verificationMode) return
      verificationMode = direction
      verificationStart = performance.now()
      centerReturn = null
      nextBlink = performance.now() + 3400
      if (direction === 'none') lookAt(0, 0)
    },
    setLevel(level) {
      micLevel = Math.max(0, Math.min(1, level))
    },
    setAsleep(asleep) {
      sleepTarget = asleep ? 1 : 0
      if (!asleep) nextBlink = performance.now() + 2500
    },
    happy() {
      joyStart = performance.now()
    },
    setFocus(next) {
      focus = next
      if (!next) lookAt(0, 0)
    },
    destroy() {
      cancelAnimationFrame(frame)
      // Put the <image> elements back, so a remount (React StrictMode) starts from the same markup.
      eyeLayers.forEach(({ image, opposite, group }) => {
        opposite.remove()
        group.replaceWith(image)
      })
    },
  }
}
