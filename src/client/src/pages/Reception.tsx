import { useCallback, useEffect, useState, type SubmitEvent } from 'react'
import PageHeader from '../components/PageHeader'
import RoomField from '../components/RoomField'
import { api, type Consent, type Guest, type Health } from '../lib/api'
import './Station.css'
import './Reception.css'

const timeOf = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

/** Simulated reception desk: issues signed room cards (QR) and checks guests out. */
export default function Reception() {
  const [name, setName] = useState('')
  const [room, setRoom] = useState('')
  // Opt-in: the receptionist ticks a box only after asking the guest.
  const [consent, setConsent] = useState<Consent>({ face: false, voice: false })
  const [guests, setGuests] = useState<Guest[]>([])
  const [shown, setShown] = useState<string | null>(null) // user_id of the card on display
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [storage, setStorage] = useState<Health['storage'] | null>(null)

  useEffect(() => {
    api.health().then((h) => setStorage(h.storage), () => {})
  }, [])

  const refresh = useCallback(async () => {
    try {
      setGuests(await api.guests())
    } catch (e) {
      setError((e as Error).message)
    }
  }, [])

  useEffect(() => {
    refresh()
    // Face status changes when the guest reaches the robot.
    const id = setInterval(refresh, 3000)
    return () => clearInterval(id)
  }, [refresh])

  const issue = async (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const guest = await api.issueCard(name.trim(), room, consent)
      setShown(guest.user_id)
      setName('')
      setRoom('')
      setConsent({ face: false, voice: false })
      await refresh()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const checkOut = async (userId: string) => {
    await api.checkOut(userId).catch(() => {})
    if (shown === userId) setShown(null)
    refresh()
  }

  const card = guests.find((g) => g.user_id === shown)

  return (
    <>
      <PageHeader title="Reception desk" />
      <main className="station">
        <section className="station__panel">
          <form className="station__form" onSubmit={issue}>
            <p className="station__lead">Check a guest in and hand them their room card.</p>
            <label className="room-field room-field--name">
              Guest name
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={busy}
                autoComplete="off"
                placeholder="Anna Keller"
                maxLength={80}
                required
              />
            </label>
            <RoomField value={room} onChange={setRoom} disabled={busy} />
            <fieldset className="consent" disabled={busy}>
              <legend>The guest agrees that the night robot may store:</legend>
              <label className="check">
                <input
                  type="checkbox"
                  checked={consent.face}
                  onChange={(e) => setConsent((c) => ({ ...c, face: e.target.checked }))}
                />
                a face template (numbers, no photo)
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={consent.voice}
                  onChange={(e) => setConsent((c) => ({ ...c, voice: e.target.checked }))}
                />
                a voice template (numbers, no recording)
              </label>
              <p className="meta">Deleted at checkout. Without consent the guest can still get help from night staff.</p>
            </fieldset>
            <div className="station__actions">
              <button type="submit" className="btn btn--primary btn--large" disabled={!name.trim() || !room || busy}>
                {busy ? 'Issuing…' : 'Issue room card'}
              </button>
            </div>
            {error && (
              <div className="outcome outcome--err" role="alert">
                <p>{error}</p>
              </div>
            )}
          </form>

          {card ? (
            <RoomCard guest={card} />
          ) : (
            <p className="meta">Issue a card, or pick one from the list, to show its QR code here.</p>
          )}
        </section>

        <section className="station__panel">
          <h2 className="station__section-title">Checked-in guests</h2>
          {guests.length === 0 ? (
            <p className="meta">No guests yet.</p>
          ) : (
            <ul className="guests">
              {guests.map((g) => (
                <li key={g.user_id} className={g.user_id === shown ? 'guests__item--shown' : undefined}>
                  <span>
                    <b>Room {g.room}</b>
                    {g.name && <> · {g.name}</>}{' '}
                    <span className="meta">
                      {g.user_id}, since {timeOf(g.issued_at)}. {consentText(g.consent)} {robotText(g)}
                    </span>
                  </span>
                  <span className="station__actions">
                    <button type="button" className="btn" onClick={() => setShown(g.user_id)} disabled={g.user_id === shown}>
                      Show card
                    </button>
                    <button type="button" className="btn" onClick={() => checkOut(g.user_id)}>
                      Check out
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {storage === 'mongodb' && (
            <p className="meta">Guests, cards and face templates are kept in MongoDB until checkout. No photos are stored.</p>
          )}
          {storage === 'memory' && (
            <p className="meta">
              Guests and cards live in the server's memory only. Restarting the server checks everyone out and voids
              all cards. Set MONGODB_CONNECTION_URL to keep them.
            </p>
          )}
        </section>
      </main>
    </>
  )
}

function robotText(g: Guest) {
  const done = [
    g.enrolled && 'face saved',
    g.voice_samples > 0 && `voice saved (${g.voice_samples} samples)`,
    g.answers > 0 && `${g.answers} answers saved`,
  ].filter(Boolean)
  return done.length ? `Robot: ${done.join(', ')}.` : 'Not at the robot yet.'
}

function consentText(c: Consent) {
  const yes = [c.face && 'face', c.voice && 'voice'].filter(Boolean)
  return yes.length ? `Consent: ${yes.join(' + ')}.` : 'No biometric consent.'
}

/** The card a guest receives. Show it on a phone or screen to the robot's camera. */
function RoomCard({ guest }: { guest: Guest }) {
  return (
    <figure className="keycard">
      <div className="keycard__text">
        <span className="keycard__hotel">Room card</span>
        <span className="keycard__room">{guest.room}</span>
        {guest.name && <span className="keycard__name">{guest.name}</span>}
        <span className="keycard__id">{guest.user_id}</span>
      </div>
      <img className="keycard__qr" src={guest.qr} alt={`QR code for room ${guest.room}`} />
      <figcaption className="meta keycard__caption">
        QR text: <code>{guest.card}</code>
      </figcaption>
    </figure>
  )
}
