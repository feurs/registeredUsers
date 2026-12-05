import { useCallback, useEffect, useState, type SubmitEvent } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import PageHeader from '../components/PageHeader'
import { api, ROOM_TYPES, type Consent, type Guest, type Profile } from '../lib/api'
import './Guests.css'

/** The three kinds of guests the robot serves. */
const PROFILES: { id: Profile; title: string; short: string; hint: string; icon: string }[] = [
  { id: 'A', title: 'Standard', short: 'Standard', hint: 'Talks and listens. Voice and screen.', icon: '🙂' },
  {
    id: 'B',
    title: 'Deaf / no speech',
    short: 'Deaf',
    hint: 'Cannot hear or speak: text on screen and keyboard.',
    icon: '⌨️',
  },
  { id: 'C', title: 'Blind', short: 'Blind', hint: 'Cannot see the screen: voice only.', icon: '🔊' },
]

const profileOf = (id: Profile) => PROFILES.find((p) => p.id === id)!

/**
 * Guests: add a guest (type A/B/C, consent, booking) and get their room card (QR) right away.
 * Stands in for the hotel's reception desk; checking a guest out voids the card.
 */
export default function Guests() {
  const [guests, setGuests] = useState<Guest[]>([])
  const [storage, setStorage] = useState<string>('')
  const [name, setName] = useState('')
  const [room, setRoom] = useState('')
  const [profile, setProfile] = useState<Profile>('A')
  const [consent, setConsent] = useState<Consent>({ face: true, voice: true })
  // Mock booking: what the robot can tell a verified guest about their stay.
  const [nights, setNights] = useState(2)
  const [roomType, setRoomType] = useState<string>(ROOM_TYPES[1])
  const [breakfast, setBreakfast] = useState(true)
  // What the robot asks to check it is the booker (server checkin.py).
  const [phone, setPhone] = useState('')
  const [country, setCountry] = useState('')
  const [party, setParty] = useState(1)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [big, setBig] = useState<Guest | null>(null) // QR shown full screen
  const [fresh, setFresh] = useState<string | null>(null) // just added: highlighted

  const refresh = useCallback(async () => {
    try {
      setGuests(await api.guests())
      setError(null)
    } catch (e) {
      setError((e as Error).message)
    }
  }, [])

  useEffect(() => {
    refresh()
    api
      .health()
      .then((h) => setStorage(h.storage ?? ''))
      .catch(() => {})
    // The robot updates face / voice / answers while the guest registers.
    const id = setInterval(refresh, 3000)
    return () => clearInterval(id)
  }, [refresh])

  // A guest who cannot speak cannot give a voice sample.
  const voicePossible = profile !== 'B'

  const add = async (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const g = await api.issueCard(
        name.trim(),
        room,
        { face: consent.face, voice: consent.voice && voicePossible },
        profile,
        { nights, room_type: roomType, breakfast, phone: phone.trim(), country: country.trim(), guests: party },
      )
      setFresh(g.user_id)
      setName('')
      setRoom('')
      setPhone('')
      setCountry('')
      setParty(1)
      await refresh()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const remove = async (g: Guest) => {
    await api.checkOut(g.user_id).catch(() => {})
    if (big?.user_id === g.user_id) setBig(null)
    refresh()
  }

  return (
    <>
      <PageHeader title="Test guests">
        <span className={`storage storage--${storage || 'unknown'}`}>
          {storage === 'mongodb' ? 'Saved in MongoDB' : storage === 'memory' ? 'Server memory only' : '…'}
        </span>
      </PageHeader>

      <main className="guests-page">
        <form className="newguest" onSubmit={add}>
          <h2>New guest</h2>
          <div className="newguest__row">
            <label className="tfield tfield--grow">
              Name
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Anna Keller (SPECIMEN)"
                maxLength={80}
                required
                disabled={busy}
              />
            </label>
            <label className="tfield">
              Room
              <input
                value={room}
                onChange={(e) =>
                  setRoom(
                    e.target.value
                      .toUpperCase()
                      .replace(/[^A-Z0-9-]/g, '')
                      .slice(0, 10),
                  )
                }
                placeholder="214"
                inputMode="numeric"
                required
                disabled={busy}
              />
            </label>
          </div>

          <div className="newguest__row">
            <label className="tfield">
              Nights
              <input
                type="number"
                min={1}
                max={30}
                value={nights}
                onChange={(e) => setNights(Math.max(1, Math.min(30, Number(e.target.value) || 1)))}
                disabled={busy}
              />
            </label>
            <label className="tfield tfield--grow">
              Room type
              <select value={roomType} onChange={(e) => setRoomType(e.target.value)} disabled={busy}>
                {ROOM_TYPES.map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
            </label>
            <label className="check newguest__breakfast">
              <input
                type="checkbox"
                checked={breakfast}
                onChange={(e) => setBreakfast(e.target.checked)}
                disabled={busy}
              />
              Breakfast included
            </label>
          </div>

          <div className="newguest__row">
            <label className="tfield tfield--grow">
              Phone
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value.replace(/[^0-9+()\s./-]/g, '').slice(0, 30))}
                placeholder="+41 79 123 45 67"
                inputMode="tel"
                required
                pattern=".*[0-9].*[0-9].*"
                title="At least two digits"
                disabled={busy}
              />
            </label>
            <label className="tfield tfield--grow">
              Country (travelled from)
              <input
                value={country}
                onChange={(e) => setCountry(e.target.value.slice(0, 60))}
                placeholder="Germany"
                required
                minLength={2}
                disabled={busy}
              />
            </label>
            <label className="tfield">
              Guests
              <input
                type="number"
                min={1}
                max={10}
                value={party}
                onChange={(e) => setParty(Math.max(1, Math.min(10, Number(e.target.value) || 1)))}
                disabled={busy}
              />
            </label>
          </div>
          <p className="newguest__hint">Security questions: the robot asks the last two phone digits or the country. Guests and check-out day are not asked: a room card alone unlocks them.</p>

          <fieldset className="types" disabled={busy}>
            <legend>Type of guest</legend>
            {PROFILES.map((p) => (
              <label key={p.id} className={`type${profile === p.id ? ' type--on' : ''}`}>
                <input
                  type="radio"
                  name="profile"
                  value={p.id}
                  checked={profile === p.id}
                  onChange={() => setProfile(p.id)}
                />
                <span className="type__badge">{p.id}</span>
                <span className="type__icon" aria-hidden="true">
                  {p.icon}
                </span>
                <span className="type__title">{p.title}</span>
                <span className="type__hint">{p.hint}</span>
              </label>
            ))}
          </fieldset>

          <fieldset className="consents" disabled={busy}>
            <legend>The guest agrees that the robot may store</legend>
            <label className="check">
              <input
                type="checkbox"
                checked={consent.face}
                onChange={(e) => setConsent((c) => ({ ...c, face: e.target.checked }))}
              />
              a face template (numbers, no photo)
            </label>
            <label className={`check${voicePossible ? '' : ' check--off'}`}>
              <input
                type="checkbox"
                checked={consent.voice && voicePossible}
                disabled={!voicePossible}
                onChange={(e) => setConsent((c) => ({ ...c, voice: e.target.checked }))}
              />
              a voice template (numbers, no recording){!voicePossible && ' — not for type B'}
            </label>
          </fieldset>

          <div className="newguest__actions">
            <button type="submit" className="btn btn--primary btn--large" disabled={!name.trim() || !room || busy}>
              {busy ? 'Adding…' : 'Add guest + make QR'}
            </button>
            {error && <span className="err">{error}</span>}
          </div>
          <p className="meta">Test data only: use made-up names. Delete removes the guest and voids the card.</p>
        </form>

        <section className="guestgrid" aria-label="Guests">
          {guests.length === 0 && <p className="meta">No guests yet. Add one above.</p>}
          <AnimatePresence initial={false}>
            {[...guests].reverse().map((g) => (
              <motion.article
                key={g.user_id}
                layout
                className={`gcard${fresh === g.user_id ? ' gcard--fresh' : ''}`}
                initial={{ opacity: 0, scale: 0.94 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.94 }}
              >
                <header className="gcard__head">
                  <span className={`gbadge gbadge--${g.profile}`} title={profileOf(g.profile).hint}>
                    {g.profile} · {profileOf(g.profile).short}
                  </span>
                  <span className="gcard__room">Room {g.room}</span>
                </header>
                <button type="button" className="gcard__qr" onClick={() => setBig(g)} title="Show large">
                  <img src={g.qr} alt={`QR code for room ${g.room}`} />
                </button>
                <p className="gcard__name">{g.name}</p>
                {g.booking?.check_out && (
                  <p className="gcard__stay">
                    {g.booking.room_type} · out {g.booking.check_out} {g.booking.checkout_time}
                    {g.booking.breakfast ? ' · breakfast' : ''}
                    {g.booking.guests ? ` · ${g.booking.guests} guest${g.booking.guests > 1 ? 's' : ''}` : ''}
                    {g.booking.country ? ` · from ${g.booking.country}` : ''}
                    {g.booking.phone ? ` · phone …${g.booking.phone.replace(/\D/g, '').slice(-2)}` : ''}
                  </p>
                )}
                <ul className="gcard__status">
                  <Status on={g.enrolled} label="Face" off={!g.consent.face ? 'no consent' : undefined} />
                  <Status
                    on={g.voice_samples > 0}
                    label={g.voice_samples > 1 ? `Voice ×${g.voice_samples}` : 'Voice'}
                    off={!g.consent.voice ? 'no consent' : undefined}
                  />
                  <Status on={g.answers > 0} label={g.answers > 0 ? `Answers ${g.answers}/2` : 'Answers'} />
                  {g.spare_keys > 0 && <Status on label={`Spare key ×${g.spare_keys}`} />}
                </ul>
                <footer className="gcard__actions">
                  <a className="btn" href={g.qr} download={`room-${g.room}-${g.user_id}.png`}>
                    Download QR
                  </a>
                  <button type="button" className="btn btn--danger" onClick={() => remove(g)}>
                    Delete
                  </button>
                </footer>
              </motion.article>
            ))}
          </AnimatePresence>
        </section>
      </main>

      <AnimatePresence>
        {big && (
          <motion.div
            className="bigqr"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setBig(null)}
          >
            <motion.img src={big.qr} alt="" initial={{ scale: 0.9 }} animate={{ scale: 1 }} />
            <p>
              Room {big.room} · {big.name} · type {big.profile}. Tap to close.
            </p>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  )
}

function Status({ on, label, off }: { on: boolean; label: string; off?: string }) {
  return (
    <li className={on ? 'on' : off ? 'na' : undefined} title={off}>
      <span aria-hidden="true">{on ? '✓' : off ? '–' : '·'}</span> {label}
    </li>
  )
}
