import { useEffect, useState } from 'react'
import { Btn } from '../../ui'
import { t } from '../../i18n'
import { ColorFormat, formatColor, parseColorInput } from './colorFormats'

export default function ColorValueInput({ value, defaultValue, label, onChange }: {
  value: string
  defaultValue: string
  label: string
  onChange: (hex: string) => void
}) {
  const [format, setFormat] = useState<ColorFormat>('HEX')
  const [text, setText] = useState(value)
  useEffect(() => setText(formatColor(value, format)), [value, format])
  const parsed = parseColorInput(text, format)
  return <div>
    <div className="studio-color-value">
      <input type="color" aria-label={label} value={value} onChange={event => onChange(event.target.value.toUpperCase())} />
      <select aria-label={t('Color format')} value={format} onChange={event => setFormat(event.target.value as ColorFormat)}>
        {(['HEX', 'RGB', 'HSL', 'HSV'] as const).map(option => <option key={option} value={option}>{option}</option>)}
      </select>
      <input className="ac-input" aria-label={t('Color value')} value={text} aria-invalid={!parsed}
        onChange={event => { setText(event.target.value); const next = parseColorInput(event.target.value, format); if (next) onChange(next) }} />
      <Btn size="sm" variant="text" onClick={() => onChange(defaultValue)}>{t('Reset')}</Btn>
    </div>
    {!parsed && <small role="alert">{t('Enter a valid color value for the selected format.')}</small>}
  </div>
}
