import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import PageHeader from '../components/PageHeader'
import CameraView from '../components/CameraView'
import RoomField from '../components/RoomField'
import { useCamera } from '../hooks/useCamera'
import { api, type CheckInResult, type Guest } from '../lib/api'
import './Station.css'

type State = { kind: 'idle' } | { kind: 'busy' } | { kind: 'done'; result: CheckInResult } | { kind: 'error'; message: string }

const timeOf = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

export default function CheckIn() {
  const camera = useCamera({ autoStart: true })
  const [room, setRoom] = useState('')
  const [state, setState] = useState<State>({ kind: 'idle' })
  const [guests, setGuests] = useState<Guest[]>([])

  const refreshGuests = useCallback(() => {
    api.guests().then(setGuests, () => setGuests([]))
  }, [])
  useEffect(refreshGuests, [refreshGuests])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const image = camera.grab()
    if (!image) return setState({ kind: 'error', message: 'The camera is not ready yet.' })
    setState({ kind: 'busy' })
    try {
      setState({ kind: 'done', result: await api.checkIn(image, room) })
      refreshGuests()
    } catch (err) {
      setState({ kind: 'error', message: (err as Error).message })
    }
  }

  const checkOut = async (r: string) => {
    await api.checkOut(r).catch(() => {})
    refreshGuests()
  }

  const reset = () => {
    setRoom('')
    setState({ kind: 'idle' })
  }

  return (
    <>
      <PageHeader title="Check in" />
      <main className="station">
        <CameraView
          videoRef={camera.videoRef}
          active={camera.active}
          error={camera.error}
          state={state.kind === 'done' ? 'passed' : 'idle'}
        />

        <section className="station__panel">
          {state.kind === 'done' ? (
            <div className="outcome outcome--ok" role="status">
              <h2 className="outcome__title">Room {state.result.room} is checked in</h2>
              <p>
                Your face is saved as a template of 128 numbers, in this robot's memory only. No photo is kept, and the
                template is deleted at checkout.
              </p>
              <div className="station__actions">
                <Link to={`/verify?room=${state.result.room}`} className="btn btn--primary btn--large link-btn">
                  Verify now
                </Link>
                <button type="button" className="btn btn--large" onClick={reset}>
                  Check in another guest
                </button>
              </div>
            </div>
          ) : (
            <form className="station__form" onSubmit={submit}>
              <p className="station__lead">Enter your room number, look at the camera, then tap Check in.</p>
              <RoomField value={room} onChange={setRoom} disabled={state.kind === 'busy'} />
              <div className="station__actions">
                <button type="submit" className="btn btn--primary btn--large" disabled={!camera.active || !room || state.kind === 'busy'}>
                  {state.kind === 'busy' ? 'Checking in…' : 'Check in'}
                </button>
              </div>
              {state.kind === 'error' && (
                <div className="outcome outcome--err" role="alert">
                  <p>{state.message}</p>
                </div>
              )}
            </form>
          )}

          {guests.length > 0 && (
            <section>
              <h2 className="station__section-title">Checked-in rooms</h2>
              <ul className="guests">
                {guests.map((g) => (
                  <li key={g.room}>
                    <span>
                      <b>{g.room}</b> <span className="meta">since {timeOf(g.checked_in_at)}</span>
                    </span>
                    <button type="button" className="btn" onClick={() => checkOut(g.room)}>
                      Check out
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </section>
      </main>
    </>
  )
}
