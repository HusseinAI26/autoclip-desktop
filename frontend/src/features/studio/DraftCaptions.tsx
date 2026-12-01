import { useRef } from 'react'
import { t } from '../../i18n'
import { Btn } from '../../ui'
import { timedWords } from './captionTiming'
import type { CaptionWord, Scene, SubtitleCue } from './types'

export default function DraftCaptions({ cues, timed, edited, scene, currentTime, onChange, onSeek, canSeek }: {
  cues: SubtitleCue[]
  timed: SubtitleCue[]
  edited: boolean
  scene: Scene
  currentTime: number
  onChange: (cues: SubtitleCue[] | null) => void
  onSeek: (time: number) => void
  canSeek: boolean
}) {
  const fields = useRef(new Map<number, HTMLTextAreaElement>())
  const cut = Math.round(currentTime * 1000) / 1000
  const visible = cues.map((cue, index) => ({ cue, index }))
    .filter(({ cue }) => cue.end > scene.start && cue.start < scene.end)
    .sort((a, b) => a.cue.start - b.cue.start)
  const update = (index: number, cue: SubtitleCue) =>
    onChange(cues.map((item, position) => position === index ? cue : item))
  const start = Math.round(Math.max(scene.start, Math.min(scene.end - .01, currentTime)) * 1000) / 1000
  const end = Math.min(scene.end, start + 2)
  return <details className="studio-details studio-source-details">
    <summary>{t("Edit draft captions")}</summary>
    <div className="studio-actions">
      <Btn size="sm" disabled={cues.length >= 20000 || end - start < .009999}
        onClick={() => onChange([...cues, { start, end, text: '' }])}>{t("Add caption")}</Btn>
      {edited && <Btn size="sm" onClick={() => onChange(null)}>{t("Restore source captions")}</Btn>}
    </div>
    {visible.map(({ cue, index }, row) => {
      const cueWords = timedWords(cue, timed)
      const updateWord = (position: number, key: 'start' | 'end', input: HTMLInputElement) => {
        const word = cueWords[position]
        const value = input.valueAsNumber
        const changed: CaptionWord = { ...word, [key]: value }
        const minimum = cueWords[position - 1]?.end ?? cue.start
        const maximum = cueWords[position + 1]?.start ?? cue.end
        if (!Number.isFinite(value) || changed.start < minimum || changed.end > maximum || changed.start >= changed.end) {
          input.value = String(word[key])
          return
        }
        update(index, { ...cue, words: cueWords.map((item, i) => i === position ? changed : item) })
      }
      const next = visible[row + 1]
      const mergedText = next ? [cue.text.trim(), next.cue.text.trim()].filter(Boolean).join(' ') : ''
      return <div className="studio-details" key={index}>
          <div className="studio-actions">
            <Btn size="sm" disabled={!canSeek} onClick={() => onSeek(Math.max(scene.start, cue.start))}>
              {t("Jump to caption")} {cue.start.toFixed(2)} s
            </Btn>
            <label>{t("Caption start (s)")} <input type="number" min={0} max={86400} step={.01} key={cue.start} defaultValue={cue.start}
              onBlur={event => {
                if (event.target.value === "") event.target.value = String(cue.start)
                else if (Number(event.target.value) !== cue.start) update(index, { ...cue, start: Number(event.target.value), words: null })
              }} /></label>
            <label>{t("Caption end (s)")} <input type="number" min={0} max={86400} step={.01} key={cue.end} defaultValue={cue.end}
              onBlur={event => {
                if (event.target.value === "") event.target.value = String(cue.end)
                else if (Number(event.target.value) !== cue.end) update(index, { ...cue, end: Number(event.target.value), words: null })
              }} /></label>
            <Btn size="sm" disabled={!canSeek || cut < scene.start || cut >= scene.end ||
              cut - cue.start < .009999 || cue.end - cut < .009999 || cues.length >= 20000}
              onClick={() => {
                const field = fields.current.get(index)
                const cursor = field?.selectionStart ?? 0
                const left = cue.text.slice(0, cursor).trim()
                const right = cue.text.slice(cursor).trim()
                if (!left || !right) {
                  field?.focus()
                  return
                }
                onChange(cues.flatMap((item, position) => position === index
                  ? [{ ...cue, end: cut, text: left, words: null }, { ...cue, start: cut, text: right, words: null }] : [item]))
              }}>{t("Split at playhead and cursor")}</Btn>
            <Btn size="sm" disabled={!next || !mergedText || mergedText.length > 4000}
              onClick={() => {
                if (!next) return
                onChange(cues.map((item, position) => position === index
                  ? { ...cue, end: Math.max(cue.end, next.cue.end), text: mergedText, words: null } : item)
                  .filter((_, position) => position !== next.index))
              }}>{t("Merge with next caption")}</Btn>
            <Btn size="sm" onClick={() => onChange(cues.filter((_, position) => position !== index))}>{t("Delete caption")}</Btn>
          </div>
          <textarea ref={field => {
            if (field) fields.current.set(index, field)
            else fields.current.delete(index)
          }} className="ac-input" aria-label={t("Caption text")} dir="auto" maxLength={4000} value={cue.text}
            onChange={event => update(index, { ...cue, text: event.target.value, words: null })} />
        {cueWords.length > 0 && <details>
          <summary>{t('Caption word timing')}</summary>
          {cueWords.map((word, position) => <div key={position} className="studio-actions">
            <b dir="auto">{word.text}</b>
            <label>{t('Word start')} <input key={word.start} type="number" step=".001" defaultValue={word.start}
              onBlur={event => updateWord(position, 'start', event.currentTarget)} /></label>
            <label>{t('Word end')} <input key={word.end} type="number" step=".001" defaultValue={word.end}
              onBlur={event => updateWord(position, 'end', event.currentTarget)} /></label>
          </div>)}
        </details>}
      </div>
    })}
  </details>
}
