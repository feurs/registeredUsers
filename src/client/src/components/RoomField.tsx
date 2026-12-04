type Props = {
  value: string
  onChange: (room: string) => void
  disabled?: boolean
}

/** Large room-number input for the kiosk. Letters, digits and dashes, up to 10. */
export default function RoomField({ value, onChange, disabled }: Props) {
  return (
    <label className="room-field">
      Room number
      <input
        value={value}
        onChange={(e) => onChange(e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 10))}
        disabled={disabled}
        inputMode="numeric"
        autoComplete="off"
        placeholder="214"
        required
      />
    </label>
  )
}
