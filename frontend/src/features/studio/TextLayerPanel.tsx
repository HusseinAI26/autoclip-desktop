import presets from './m11Presets.json'
import { t } from '../../i18n'
import { Btn } from '../../ui'

export interface TextLayer {
  id: string
  kind: 'text' | 'quote' | 'list' | 'lower_third' | 'comparison' | 'checklist' | 'headline' | 'counter' | 'tag' | 'comment' | 'stamp' | 'social_post' | 'editorial' | 'bars' | 'rising_bars' | 'word_pop'
  text: string
  start: number
  duration: number
  x: number
  y: number
  size: number
  color: string
  motion: 'none' | 'fade' | 'slide' | 'blur_in' | 'slam'
  counter_target?: number
}

export const textKindLabels: Record<TextLayer['kind'], string> = {
  text: 'Text', quote: 'Quote card', list: 'List card', lower_third: 'Lower third',
  comparison: 'Comparison card', checklist: 'Checklist', headline: 'Headline', counter: 'Number counter',
  tag: 'Tag', comment: 'Comment card', stamp: 'Stamp', social_post: 'Social post', editorial: 'Editorial page', bars: 'Bar comparison', rising_bars: 'Rising bars', word_pop: 'Word pop',
}

function visibleText(layer: TextLayer, time: number, end: number) {
  const phase = Math.min(1, (time - layer.start) / Math.min(1, (end - layer.start) / 2))
  const step = Math.floor(phase * 12)
  if (layer.kind === 'word_pop') {
    const words = layer.text.trim().split(/\s+/)
    return words.slice(0, Math.max(1, Math.ceil(words.length * step / 12))).join(' ')
  }
  if (layer.kind === 'bars' || layer.kind === 'rising_bars') return layer.text.split('\n').slice(0, 6).map(line => {
    const entry = /^(.*):\s*([0-9]{1,3})\s*$/.exec(line)
    if (!entry) return line.trim().slice(0, 24)
    const value = Math.min(100, Number(entry[2]))
    const filled = Math.floor(value * (layer.kind === 'rising_bars' ? step : 12) / 120)
    return entry[1].trim().slice(0, 24) + '\n' + '█'.repeat(filled) + '░'.repeat(10 - filled) + ' ' + value + '%'
  }).join('\n')
  if (layer.kind === 'counter') {
    const span = Math.min(1, (end - layer.start) / 2)
    const tick = Math.min(12, Math.floor((time - layer.start) / span * 12))
    return Math.trunc((layer.counter_target ?? 100) * tick / 12) + '\n' + layer.text
  }
  if (layer.kind === 'quote') return '“' + layer.text + '”'
  if (layer.kind === 'list' || layer.kind === 'checklist') {
    const prefix = layer.kind === 'checklist' ? '✓ ' : '• '
    return layer.text.split('\n').map(line => line ? prefix + line : line).join('\n')
  }
  if (layer.kind === 'comparison') {
    const lines = layer.text.split('\n').filter(line => line.trim())
    if (lines.length > 1) lines.splice(1, 0, 'VS')
    return lines.join('\n')
  }
  if (layer.kind === 'headline' || layer.kind === 'tag' || layer.kind === 'stamp') return layer.text.toUpperCase()
  return layer.text
}

export function TextLayerPreview({ layers, time, length }: { layers: TextLayer[]; time: number; length: number }) {
  return <div aria-hidden className="studio-text-preview" style={{ position: 'absolute', inset: 0, zIndex: 9, pointerEvents: 'none', overflow: 'hidden' }}>
    {layers.map(layer => {
      const end = Math.min(length, layer.start + layer.duration)
      if (time < layer.start || time >= end) return null
      const ease = Math.min(.25, (end - layer.start) / 2)
      const entry = Math.min(1, (time - layer.start) / ease)
      const slide = layer.motion === 'slide' ? (1 - entry) * .06 : 0
      const opacity = layer.motion === 'fade' ? Math.min(entry, (end - time) / ease) : 1
      const leftAligned = layer.kind === 'lower_third' || layer.kind === 'editorial'
      const slamScale = layer.motion === 'slam' ? ' scale(' + (1.45 - .45 * entry) + ')' : ''
      const boxed = ['tag', 'comment', 'social_post', 'editorial'].includes(layer.kind)
      return <div key={layer.id} style={{ position: 'absolute', left: layer.x * 100 + '%', top: (layer.y + slide) * 100 + '%',
        transform: (leftAligned ? 'translateY(-50%)' : layer.kind === 'stamp' ? 'translate(-50%, -50%) rotate(-12deg)' : 'translate(-50%, -50%)') + slamScale,
        filter: layer.motion === 'blur_in' ? 'blur(' + (1 - entry) * 5 + 'px)' : undefined,
        color: layer.color, fontSize: layer.size * 100 + 'cqw', opacity, lineHeight: 1.15,
        letterSpacing: layer.kind === 'headline' ? '.0625em' : undefined,
        textAlign: leftAligned ? 'start' : 'center',
        backgroundColor: boxed ? '#192229' : undefined, padding: boxed ? '.25em' : undefined,
        fontStyle: layer.kind === 'comment' ? 'italic' : undefined,
        textDecoration: layer.kind === 'stamp' ? 'underline' : undefined, fontWeight: 700, whiteSpace: 'pre',
        textShadow: '0 1px 3px #000, 0 0 4px #000' }}>{visibleText(layer, time, end)}</div>
    })}
  </div>
}

export default function TextLayerPanel({ layers, onChange, playhead, length }: {
  layers: TextLayer[]; onChange: (layers: TextLayer[]) => void; playhead: number; length: number
}) {
  return <details className="studio-details">
    <summary>{t('Text layers')}</summary>
    <label>{t('Add preset')} <select data-testid="m11-preset" value="" disabled={layers.length >= 12 || length < .05} onChange={event => {
      const preset = presets.find(item => String(item.id) === event.target.value)
      if (!preset) return
      const start = Math.min(Math.max(0, length - .05), Math.max(0, playhead))
      onChange([...layers, { id: crypto.randomUUID().replace(/-/g, ''), kind: preset.kind as TextLayer['kind'],
        text: preset.text, motion: preset.motion as TextLayer['motion'], counter_target: preset.counter_target, start,
        duration: Math.max(.05, Math.min(3, length - start)), x: .5, y: .5,
        size: preset.group === 'Cards' ? .04 : .08, color: '#FFFFFF' }])
    }}>
      <option value="">{t('Choose preset')}</option>
      {['Cards', 'Stickers', 'Shapes'].map(group => <optgroup key={group} label={t(group)}>
        {presets.filter(item => item.group === group).map(preset => <option key={preset.id} value={preset.id}>{preset.label}</option>)}
      </optgroup>)}
    </select></label>
    <Btn size="sm" disabled={layers.length >= 12 || length < .05} onClick={() => {
      const start = Math.min(Math.max(0, length - .05), Math.max(0, playhead))
      onChange([...layers, { id: crypto.randomUUID().replace(/-/g, ''), kind: 'text', text: t('Text'), start,
        duration: Math.max(.05, Math.min(3, length - start)), x: .5, y: .5, size: .05, color: '#FFFFFF', motion: 'none' }])
    }}>{t('Add text layer')}</Btn>
    {layers.map(layer => {
      const patch = (value: Partial<TextLayer>) => onChange(layers.map(item => item.id === layer.id ? { ...item, ...value } : item))
      return <section className="studio-media-panel" key={layer.id}>
        <div className="studio-actions">
          <label>{t('Text style')} <select value={layer.kind} onChange={event => {
            const kind = event.target.value as TextLayer['kind']
            patch(kind === 'lower_third' ? { kind, x: .08, y: .82 } : { kind })
          }}>
            {Object.entries(textKindLabels).map(([key, label]) => <option value={key} key={key}>{t(label)}</option>)}
          </select></label>
          <label>{t('Text motion')} <select value={layer.motion} onChange={event => patch({ motion: event.target.value as TextLayer['motion'] })}>
            <option value="none">{t('No effect')}</option>
            <option value="fade">{t('Fade')}</option>
            <option value="slide">{t('Slide')}</option>
            <option value="blur_in">{t('Soft blur in')}</option>
            <option value="slam">{t('Headline slam')}</option>
          </select></label>
          <label>{t('Text color')} <input type="color" value={layer.color} onChange={event => patch({ color: event.target.value })}/></label>
        </div>
        <label className="studio-field">{t('Text')} <textarea maxLength={240} value={layer.text} onChange={event => patch({ text: event.target.value })}/></label>
        <div className="studio-actions">
          <Numeric label="Layer start (s)" value={layer.start} max={Math.max(0, length - .05)} onChange={start => patch({ start })}/>
          <Numeric label="Layer length (s)" value={layer.duration} min={.05} max={1800} onChange={duration => patch({ duration })}/>
          {layer.kind === 'counter' && <Numeric label="Counter target" value={layer.counter_target ?? 100} min={-999999} max={999999}
            onChange={counter_target => patch({ counter_target: Math.trunc(counter_target) })}/>}
          <Numeric label="Text X (%)" value={layer.x * 100} max={100} onChange={x => patch({ x: x / 100 })}/>
          <Numeric label="Text Y (%)" value={layer.y * 100} max={100} onChange={y => patch({ y: y / 100 })}/>
          <Numeric label="Text size (%)" value={layer.size * 100} min={2} max={12} onChange={size => patch({ size: size / 100 })}/>
          <Btn size="sm" onClick={() => onChange(layers.filter(item => item.id !== layer.id))}>{t('Remove media layer')}</Btn>
        </div>
      </section>
    })}
  </details>
}

function Numeric({ label, value, min = 0, max, onChange }: {
  label: string; value: number; min?: number; max: number; onChange: (value: number) => void
}) {
  return <label>{t(label)} <input type="number" key={value} defaultValue={Number(value.toFixed(6))}
    min={min} max={max} step="any" onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }}
    onBlur={event => {
      const input = event.currentTarget
      if (!Number.isFinite(input.valueAsNumber)) { input.value = String(value); return }
      const next = Math.min(max, Math.max(min, input.valueAsNumber))
      input.value = String(next)
      if (next !== value) onChange(next)
    }}/></label>
}
