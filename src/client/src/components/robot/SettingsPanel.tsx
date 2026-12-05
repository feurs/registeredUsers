import { motion } from 'motion/react'
import type { MicDevice } from '../../hooks/useMicLevel'
import type { Lang } from '../../lib/api'
import type { Text } from '../../lib/robotText'

type Props = {
  t: Text
  devices: MicDevice[]
  deviceId: string
  onDevice: (id: string) => void
  sensitivity: number
  onSensitivity: (value: number) => void
  pauseMs: number
  onPause: (ms: number) => void
  /** Live level and the speech threshold, both 0..1 on a dB scale. */
  level: number
  threshold: number
  hearing: boolean
  robotBusy: boolean
  /** Asleep or no face in view: the robot does not listen. */
  nobody: boolean
  /** Lip check: on/off, its live state ("facing the robot · lips moving"), and why the last sound was dropped. */
  lipOn: boolean
  onLip: () => void
  lipStatus: string
  dropped: string
  lastHeard: string | null
  voiceOn: boolean
  onVoice: () => void
  lang: Lang
  onLang: (lang: Lang) => void
  onClose: () => void
}

/** Staff settings for the demo (`/?staff`): microphone, sensitivity, pause, voice, language. */
export default function SettingsPanel(p: Props) {
  const { t } = p
  return (
    <motion.aside
      className="settings"
      initial={{ opacity: 0, y: -12, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -12, scale: 0.97 }}
      transition={{ type: 'spring', stiffness: 380, damping: 30 }}
      onClick={(e) => e.stopPropagation()}
    >
      <header className="settings__head">
        <h2>{t.settings}</h2>
        <button type="button" className="agents__close" onClick={p.onClose} aria-label="Close">
          ×
        </button>
      </header>

      <label className="settings__row">
        <span>{t.micLabel}</span>
        <select value={p.deviceId} onChange={(e) => p.onDevice(e.target.value)}>
          {p.devices.length === 0 && <option value="">…</option>}
          {p.devices.map((d) => (
            <option key={d.id} value={d.id}>
              {d.label}
            </option>
          ))}
        </select>
      </label>

      <label className="settings__row">
        <span>
          {t.sensitivity} <b>{p.sensitivity}</b>
        </span>
        <input
          type="range"
          min={1}
          max={10}
          step={1}
          value={p.sensitivity}
          onChange={(e) => p.onSensitivity(Number(e.target.value))}
        />
        <span className="settings__scale">
          <span>{t.lessSensitive}</span>
          <span>{t.moreSensitive}</span>
        </span>
      </label>

      <div className="settings__row">
        <span>{t.meter}</span>
        <div className="meter" aria-hidden="true">
          <span
            className={`meter__fill${p.hearing ? ' meter__fill--on' : ''}`}
            style={{ width: `${p.level * 100}%` }}
          />
          <span className="meter__mark" style={{ left: `${p.threshold * 100}%` }} />
        </div>
        <span className={`settings__state${p.hearing ? ' settings__state--on' : ''}`}>
          {p.nobody ? t.meterNobody : p.robotBusy ? t.meterRobot : p.hearing ? t.meterHearing : t.meterQuiet}
        </span>
        <span className="meta">{t.meterHint}</span>
      </div>

      <div className="settings__row settings__row--inline">
        <span>{t.lipCheck}</span>
        <button type="button" className={`btn${p.lipOn ? ' btn--primary' : ''}`} onClick={p.onLip}>
          {p.lipOn ? t.on : t.off}
        </button>
      </div>
      <div className="settings__row">
        <span className={`settings__state${p.lipOn && p.lipStatus.endsWith(t.lipMoving) ? ' settings__state--on' : ''}`}>
          {p.lipStatus}
        </span>
        {p.dropped && (
          <span className="meta">
            {t.lastDropped}: {p.dropped}
          </span>
        )}
        <span className="meta">{t.lipHint}</span>
      </div>

      <label className="settings__row">
        <span>
          {t.pauseLabel} <b>{(p.pauseMs / 1000).toFixed(1)} s</b>
        </span>
        <input
          type="range"
          min={600}
          max={3000}
          step={100}
          value={p.pauseMs}
          onChange={(e) => p.onPause(Number(e.target.value))}
        />
      </label>

      {p.lastHeard !== null && (
        <div className="settings__row">
          <span>{t.lastHeard}</span>
          <q className="settings__heard">{p.lastHeard || '—'}</q>
        </div>
      )}

      <div className="settings__row settings__row--inline">
        <span>{t.voice}</span>
        <button type="button" className={`btn${p.voiceOn ? ' btn--primary' : ''}`} onClick={p.onVoice}>
          {p.voiceOn ? t.on : t.off}
        </button>
      </div>

      <div className="settings__row settings__row--inline">
        <span>{t.language}</span>
        <div className="lang" role="group" aria-label={t.language}>
          {(['en', 'de'] as const).map((l) => (
            <button
              key={l}
              type="button"
              className={`lang__btn${l === p.lang ? ' lang__btn--on' : ''}`}
              aria-pressed={l === p.lang}
              onClick={() => p.onLang(l)}
            >
              {l.toUpperCase()}
            </button>
          ))}
        </div>
      </div>
    </motion.aside>
  )
}
