import { useState } from 'react'
import { t } from '../../i18n'
import type { SourceWindow } from './types'
import { parseMomentList, type ImportedMoment } from './momentImport'

export function formatTime(seconds: number) {
  const ms = Math.round(seconds * 1000)
  const fields = [Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60]
  return fields.map(value => String(value).padStart(2, '0')).join(':') + (ms % 1000 ? '.' + String(ms % 1000).padStart(3, '0') : '')
}

export function parseTime(value: string) {
  const parts = /^(\d{2,}):([0-5]\d):([0-5]\d(?:\.\d{1,3})?)$/.exec(value.trim())
  return parts ? Number(parts[1]) * 3600 + Number(parts[2]) * 60 + Number(parts[3]) : NaN
}

export function nextManualRange(window: SourceWindow, manual: SourceWindow[]) {
  let start = window.start
  for (const range of manual.filter(row => row.end > row.start && row.start < window.end).sort((a, b) => a.start - b.start)) {
    if (range.start > start) return { start, end: Math.min(start + 30, range.start, window.end) }
    start = Math.max(start, range.end)
  }
  return start < window.end ? { start, end: Math.min(start + 30, window.end) } : null
}

export function TimeWindowPage({ total, value, onChange }: {
  total: number; value: SourceWindow; onChange: (value: SourceWindow) => void
}) {
  const increment = Math.min(.001, total)
  return <div className="gc-timing">
    <label>{t('Start time')} <output>{formatTime(value.start)}</output>
      <input type="range" min={0} max={total} step={increment} value={value.start}
        onChange={event => onChange({ ...value, start: Math.min(Number(event.target.value), value.end - increment) })} />
    </label>
    <label>{t('End time')} <output>{formatTime(value.end)}</output>
      <input type="range" min={0} max={total} step={increment} value={value.end}
        onChange={event => onChange({ ...value, end: Math.max(Number(event.target.value), value.start + increment) })} />
    </label>
    <p>{t('Selected duration')} <strong>{formatTime(value.end - value.start)}</strong></p>
    <button type="button" className="gc-back" onClick={() => onChange({ start: 0, end: total })}>{t('Full video')}</button>
  </div>
}

export interface ManualMoment { start: string; end: string; title: string; description: string; selected: boolean; imported?: boolean; issue?: string }

const issueText: Record<string, string> = {
  'missing-title': 'Add a title for this clip.',
  'missing-time': 'Add a start and end time (for example 1:23 - 2:45).',
  'invalid-time-range': 'The end time must be after the start time.',
  'duplicate-time-range': 'Another clip already uses this time range.',
}

export function MomentsPage(props: {
  window: SourceWindow; partsMode: boolean; partDuration: string; onPartDuration: (value: string) => void
  boundaries: number[] | null; onBoundaries: (value: number[]) => void; validParts: boolean
  count: number; onCount: (value: number) => void; manual: ManualMoment[]
  onManual: (value: ManualMoment[]) => void; onAdd: () => void; validManual: boolean
  manualOnly?: boolean; onManualOnly?: (value: boolean) => void
}) {
  const [page, setPage] = useState(0)
  const [pasteText, setPasteText] = useState('')
  const [importError, setImportError] = useState('')
  const [importNotice, setImportNotice] = useState('')
  const { window, partDuration, boundaries, onBoundaries, count, manual, onManual } = props
  const importRows = (rows: ImportedMoment[]) => {
    if (!rows.length) { setImportError(t('No clip entries found. Check the list format and try again.')); setImportNotice(''); return }
    onManual(rows.map(row => ({ title: row.title, description: row.description,
      start: row.start == null ? '' : formatTime(row.start), end: row.end == null ? '' : formatTime(row.end),
      selected: row.selected, imported: true, issue: row.issue })))
    props.onCount(rows.filter(row => row.selected).length)
    setImportError('')
    setImportNotice(t('Detected {{count}} clips. Review and edit each entry before continuing.', { count: rows.length }))
  }
  const selectedCount = manual.filter(row => row.selected).length
  const onlyMine = !!props.manualOnly && selectedCount > 0
  if (!props.partsMode) return <div className="gc-timing">
    {selectedCount > 0 && <label className="gc-processing-toggle gc-manual-only"><input type="checkbox" checked={!!props.manualOnly}
      onChange={event => props.onManualOnly?.(event.target.checked)} /> {t('Only my clips (do not add automatic clips)')}</label>}
    {onlyMine ? <p className="gc-muted">{t('Only the selected parts are downloaded and processed, with 2 seconds of margin.')}</p> : <>
      <label>{t('CLIP COUNT')} <input type="number" min={Math.max(1, selectedCount)} step={1}
        value={Number.isFinite(count) ? count : ''} onChange={event => props.onCount(event.target.valueAsNumber)} /></label>
    </>}
    <p className="gc-manual-budget">{t('MANUAL')} {selectedCount} · {t('AUTO')} {onlyMine ? 0 : Math.max(0, count - selectedCount) || 0}</p>
    <section className="gc-moment-import" aria-label={t('Import clip list')}>
      <h3>{t('Import clip list')}</h3>
      <label className="gc-field">{t('Upload a clip list file')}
        <input type="file" accept=".md,.markdown,.txt,.csv,.tsv,.json,.jsonl,.yaml,.yml,.html,.htm,.rtf" aria-label={t('Upload a clip list file')}
          onChange={async event => {
            const input = event.currentTarget
            const file = input.files?.[0]
            if (!file) return
            if (file.size > 2 * 1024 * 1024) { setImportError(t('Clip list files must be 2 MB or smaller.')); return }
            try { importRows(parseMomentList(await file.text(), file.name)) }
            catch { setImportError(t('Could not read this file as text. Paste its contents or upload a text-based file.')) }
            finally { input.value = '' }
          }} />
        <small>{t('Supported: Markdown, text, CSV, TSV, JSON and other readable text files.')}</small>
      </label>
      <label className="gc-field">{t('Or paste your clip list')}
        <textarea rows={5} value={pasteText} placeholder={t('One clip per line, for example:') + '\nBig crash 1:23 - 2:45\n1:05:10 - 1:06:00 Funny chat moment'}
          onChange={event => setPasteText(event.target.value)} />
      </label>
      <button type="button" className="gc-back" disabled={!pasteText.trim()} onClick={() => importRows(parseMomentList(pasteText))}>{t('Detect clips')}</button>
      {importError && <p className="gc-error" role="alert">{importError}</p>}
      {importNotice && <p className="gc-import-notice" role="status">{importNotice}</p>}
    </section>
    {manual.map((row, index) => <div className={`gc-time-row gc-moment-row${row.selected ? ' is-selected' : ''}`} key={index}>
      <label className="gc-moment-check"><input type="checkbox" aria-label={t('Include clip {{number}}', { number: index + 1 })} checked={row.selected}
        onChange={event => onManual(manual.map((item, i) => i === index ? { ...item, selected: event.target.checked } : item))} />
        <span className="gc-checkmark" aria-hidden="true">{row.selected ? '✓' : ''}</span>
      </label>
      <strong className="gc-moment-number">{t('Clip {{number}}', { number: index + 1 })}</strong>
      <label>{t('Clip title')}<input type="text" value={row.title} placeholder={t('Enter clip title')}
        onChange={event => onManual(manual.map((item, i) => i === index ? { ...item, title: event.target.value, issue: undefined } : item))} /></label>
      <label>{t('Start time')}<input type="text" value={row.start} placeholder="HH:MM:SS" aria-invalid={!Number.isFinite(parseTime(row.start))}
        onChange={event => onManual(manual.map((item, i) => i === index ? { ...item, start: event.target.value, issue: undefined } : item))} /></label>
      <label>{t('End time')}<input type="text" value={row.end} placeholder="HH:MM:SS" aria-invalid={!Number.isFinite(parseTime(row.end))}
        onChange={event => onManual(manual.map((item, i) => i === index ? { ...item, end: event.target.value, issue: undefined } : item))} /></label>
      <label className="gc-moment-description">{t('Description')}<textarea rows={2} value={row.description} placeholder={t('Enter clip description')}
        onChange={event => onManual(manual.map((item, i) => i === index ? { ...item, description: event.target.value, issue: undefined } : item))} /></label>
      {row.issue && <p className="gc-error" role="status">{t(issueText[row.issue] || 'This entry needs review before it can be selected.')}</p>}
      <button type="button" onClick={() => onManual(manual.filter((_, i) => i !== index))}>{t('Remove')}</button>
    </div>)}
    {!props.validManual && <p role="alert">{t('Use distinct ranges inside the selected window.')}</p>}
    <button type="button" disabled={!nextManualRange(window, manual.map(row => ({ start: parseTime(row.start), end: parseTime(row.end) })))}
      onClick={props.onAdd}>{t('Add manual clip')}</button>
  </div>

  const seconds = Number(partDuration)
  const span = window.end - window.start
  const frame = 1 / 30
  const regularEnd = (index: number) => window.start + Math.round(index * seconds * 30) / 30
  const validPart = Number.isFinite(seconds) && seconds >= frame
  let size = boundaries ? boundaries.length + 1 : validPart ? Math.ceil(span / seconds) : 0
  if (!boundaries && size > 1 && window.end - regularEnd(size - 1) < frame / 2) size--
  const boundary = (index: number) => index === 0 ? window.start : index === size ? window.end :
    boundaries ? boundaries[index - 1] : regularEnd(index)
  const editable = () => Array.from({ length: Math.max(0, size - 1) }, (_, index) => boundary(index + 1))
  const pageSize = 12
  const current = Math.min(page, Math.max(0, Math.ceil(size / pageSize) - 1))
  const first = current * pageSize
  return <div className="gc-timing">
    <label>{t('Part duration (seconds)')} <input type="number" step="any" value={partDuration}
      onChange={event => { props.onPartDuration(event.target.value); setPage(0) }} /></label>
    {Array.from({ length: Math.min(pageSize, size - first) }, (_, n) => {
      const i = first + n
      const start = boundary(i), end = boundary(i + 1)
      return <div className="gc-time-row" key={i}>
        <span>{t('Part {{number}}', { number: i + 1 })} · {formatTime(start)}</span>
        {i + 1 < size ? <input aria-label={t('End time')} type="number" step=".001" min={start + frame} max={boundary(i + 2) - frame}
          key={end} defaultValue={Number(end.toFixed(3))} onBlur={event => {
            const next = event.target.valueAsNumber
            if (next >= start + frame && next <= boundary(i + 2) - frame) {
              const values = editable(); values[i] = next; onBoundaries(values)
            } else {
              event.target.value = String(Number(end.toFixed(3)))
            }
          }} /> : <span>{formatTime(end)}</span>}
        <button type="button" disabled={end - start < 2 * frame}
          onClick={() => { const values = editable(); values.splice(i, 0, (start + end) / 2); onBoundaries(values) }}>{t('Split')}</button>
        {i + 1 < size && <button type="button" onClick={() => {
          const values = editable(); values.splice(i, 1); onBoundaries(values)
        }}>{t('Merge with next')}</button>}
      </div>
    })}
    {!props.validParts && <p className="gc-error" role="alert">{t(validPart ? 'Each edited part needs one output frame. Merge short parts or change the duration to reset the boundaries.' : 'Enter a duration of at least 1/30 second.')}</p>}
    {size > pageSize && <div>
      <button type="button" disabled={!current} onClick={() => setPage(current - 1)}>{t('Previous parts')}</button>
      <button type="button" disabled={first + pageSize >= size} onClick={() => setPage(current + 1)}>{t('Next parts')}</button>
    </div>}
  </div>
}
