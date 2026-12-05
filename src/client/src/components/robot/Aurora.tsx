import './Aurora.css'

/**
 * Background: bright, soft light flowing around the screen edge and fading into a black centre,
 * in the spirit of Apple Intelligence (staff can switch back to plain black). CSS only, transforms
 * only (no blur filters), so it stays light for the robot's browser.
 */
export default function Aurora() {
  return (
    <div className="aurora" aria-hidden="true">
      <span className="aurora__blob aurora__blob--1" />
      <span className="aurora__blob aurora__blob--2" />
      <span className="aurora__blob aurora__blob--3" />
      <span className="aurora__blob aurora__blob--4" />
      <span className="aurora__blob aurora__blob--5" />
      <span className="aurora__veil" />
      <span className="aurora__edge" />
      <span className="aurora__rim" />
    </div>
  )
}
