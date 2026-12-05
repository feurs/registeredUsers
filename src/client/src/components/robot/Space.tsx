import './Space.css'

/**
 * Background: a still night sky. Black, a few hundred stars and a faint purple nebula in two corners;
 * the centre stays black so the face and text stay readable. Nothing moves or changes colour.
 * Staff can switch back to plain black.
 */

// Same stars on every load: a small seeded random generator (mulberry32).
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const W = 1600
const H = 1000
const TINTS = ['#ffffff', '#ffffff', '#ffffff', '#e4d9ff', '#d6e0ff']

const STARS = (() => {
  const rnd = random(7)
  return Array.from({ length: 320 }, () => {
    const size = rnd()
    return {
      x: +(rnd() * W).toFixed(1),
      y: +(rnd() * H).toFixed(1),
      // Mostly tiny stars, a few bright ones.
      r: +(size > 0.97 ? 1.6 + rnd() : size > 0.85 ? 1.1 : 0.4 + rnd() * 0.5).toFixed(2),
      o: +(size > 0.85 ? 0.8 + rnd() * 0.2 : 0.25 + rnd() * 0.5).toFixed(2),
      fill: TINTS[Math.floor(rnd() * TINTS.length)],
    }
  })
})()

export default function Space() {
  return (
    <div className="starfield" aria-hidden="true">
      <div className="starfield__nebula" />
      <svg className="starfield__stars" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid slice">
        {STARS.map((s, i) => (
          <circle key={i} cx={s.x} cy={s.y} r={s.r} fill={s.fill} opacity={s.o} />
        ))}
      </svg>
      <div className="starfield__grain" />
    </div>
  )
}
