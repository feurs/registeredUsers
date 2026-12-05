import { Link } from 'react-router'
import { useClock } from '../hooks/useClock'
import './Home.css'

export default function Home() {
  const time = useClock()

  return (
    <main className="home">
      <section className="home__intro">
        <p className="home__time">
          <time>{time}</time>
        </p>
        <div>
          <h1 className="home__title">Robot verifier</h1>
          <p className="home__lead">Good evening. Show me your room card and I'll help you into your room.</p>
        </div>
        <p className="home__note">
          Face matching runs on this device. Staff: <Link to="/guests">guests and room cards</Link>
        </p>
      </section>

      <nav className="home__actions" aria-label="What would you like to do?">
        <Link to="/verify" className="action action--primary">
          <KeyCardIcon />
          <span className="action__label">Verify / Help</span>
          <span className="action__hint">Hold your room card up to the camera</span>
        </Link>
      </nav>
    </main>
  )
}

function KeyCardIcon() {
  return (
    <svg className="action__icon" viewBox="0 0 48 48" aria-hidden="true">
      <rect x="8" y="5" width="32" height="38" rx="5" />
      <path d="M8 15h32" />
      <circle cx="24" cy="29" r="5" />
    </svg>
  )
}
