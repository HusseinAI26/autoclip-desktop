import { useEffect, useRef, useState } from 'react'
import { t } from '../../i18n'
import { Btn } from '../../ui'
import { errorText, studioApi } from './api'
import { effectiveSubtitles } from './subtitleState'
import type { Draft, GenerationOptions } from './types'

export interface QuickEdit {
  subtitles: boolean
  title_visible?: boolean
  stock_footage?: boolean
  cut_silence?: boolean
  caption_mode?: GenerationOptions['caption_mode']
}

const templateKey = 'autoclip.studio.edit-template.v1'
export function styleOf(draft: Draft): QuickEdit {
  const options = draft.generation_options
  return { subtitles: effectiveSubtitles(draft),
    ...(draft.packaging ? {} : {
      title_visible: draft.title_visible !== false && (!options?.processing_configured || options.text_hook),
      stock_footage: !!(options?.processing_configured && options.stock_footage),
      ...(options?.caption_style_configured ? { caption_mode: options.caption_mode } : {}),
    }) }
}

function readStyle(): QuickEdit | undefined {
  try {
    const item = JSON.parse(localStorage.getItem(templateKey) || 'null')
    if (!item || typeof item.subtitles !== 'boolean') return
    return { subtitles: item.subtitles,
      ...(typeof item.title_visible === 'boolean' ? { title_visible: item.title_visible } : {}),
      ...(typeof item.stock_footage === 'boolean' ? { stock_footage: item.stock_footage } : {}),
      ...(item.caption_mode === 'karaoke' || item.caption_mode === 'word_pop' ? { caption_mode: item.caption_mode } : {}),
    }
  } catch { return undefined }
}

export default function StudioEditTools({ projectId, draft, onApply, bare, runRequest }: {
  projectId: string; draft: Draft; onApply: (draft: Draft) => void
  /** Render as an open editor pane (no disclosure). */ bare?: boolean
  /** Bumping this runs One Click Edit with the current switches (timeline button). */ runRequest?: number
}) {
  const [instruction, setInstruction] = useState('')
  const [switches, setSwitches] = useState<QuickEdit>(() => styleOf(draft))
  const [template, setTemplate] = useState(readStyle)
  const [proposal, setProposal] = useState<{ base: Draft; candidate: Draft }>()
  const [requesting, setRequesting] = useState(false)
  const [failure, setFailure] = useState('')
  const active = useRef<AbortController>()
  useEffect(() => () => active.current?.abort(), [])
  useEffect(() => {
    if (runRequest) void request(signal => studioApi.oneClickEdit(projectId, draft, switches, signal))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runRequest])
  useEffect(() => {
    active.current?.abort()
    active.current = undefined
    setRequesting(false)
    setProposal(undefined)
    setSwitches(styleOf(draft))
  }, [draft])
  const request = async (fetch: (signal: AbortSignal) => Promise<Draft>) => {
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    setFailure('')
    setProposal(undefined)
    setRequesting(true)
    try {
      const candidate = await fetch(controller.signal)
      if (!controller.signal.aborted) setProposal({ base: draft, candidate })
    } catch (error) {
      if (!controller.signal.aborted) setFailure(errorText(error))
    } finally {
      if (active.current === controller) {
        active.current = undefined
        setRequesting(false)
      }
    }
  }
  const cancel = () => {
    active.current?.abort()
    active.current = undefined
    setRequesting(false)
    setProposal(undefined)
  }
  const validProposal = proposal?.base === draft ? proposal.candidate : undefined
  const snapshot = (value: Draft) => {
    const options = styleOf(value)
    const duration = value.scenes.reduce((sum, scene) => sum + (scene.end - scene.start) / (scene.speed ?? 1), 0)
    return [value.title, value.hook, t('Captions') + ': ' + (options.subtitles ? '✓' : '—'),
      t('Hook') + ': ' + (options.title_visible ? '✓' : '—'),
      t('Stock footage') + ': ' + (options.stock_footage ? '✓' : '—'),
      t('Caption animation') + ': ' + (options.caption_mode ?? '—'),
      t('Original audio') + ': ' + (value.original_audio ? '✓' : '—'), duration.toFixed(2) + ' s']
  }
  const Wrap = bare ? 'div' : 'details'
  return <Wrap className={bare ? 'ed-pane ac-ed-ai' : 'studio-details'}>
    {bare ? <p className="ed-note">{t('Describe an edit in plain English and AutoClip proposes it. Nothing changes until you press Apply edits; Undo reverses it.')}</p>
      : <summary>{t('One Click Edit')}</summary>}
    {bare && <p className="ed-h">{t('One Click Edit')}</p>}
    <div className="studio-actions">
      <label><input type="checkbox" checked={switches.subtitles}
        onChange={event => setSwitches({ ...switches, subtitles: event.target.checked })}/>{t('Captions')}</label>
      {!draft.packaging && <>
        <label><input type="checkbox" checked={switches.title_visible ?? false}
          onChange={event => setSwitches({ ...switches, title_visible: event.target.checked })}/>{t('Hook')}</label>
        <label><input type="checkbox" checked={switches.stock_footage ?? false}
          onChange={event => setSwitches({ ...switches, stock_footage: event.target.checked })}/>{t('Stock footage')}</label>
        <label><input type="checkbox" checked={switches.cut_silence ?? false}
          onChange={event => setSwitches({ ...switches, cut_silence: event.target.checked })}/>{t('Cut silence')}</label>
      </>}
      <Btn size="sm" disabled={requesting} onClick={() => void request(signal =>
        studioApi.oneClickEdit(projectId, draft, switches, signal))}>{t('Preview edits')}</Btn>
    </div>
    <div className="studio-actions">
      <Btn size="sm" disabled={requesting} onClick={() => {
        const style = styleOf(draft)
        try { localStorage.setItem(templateKey, JSON.stringify(style)); setTemplate(style) }
        catch { setFailure(t('Cannot save local template')) }
      }}>{t('Save style template')}</Btn>
      <Btn size="sm" disabled={requesting || !template} onClick={() => {
        if (!template) return
        const edit = draft.packaging ? { subtitles: template.subtitles } : template
        void request(signal => studioApi.oneClickEdit(projectId, draft, edit, signal))
      }}>{t('Load style template')}</Btn>
    </div>
    <div className="studio-prompt">
      <input aria-label={t('Ask AI')} value={instruction} maxLength={2000} onChange={event => setInstruction(event.target.value)}/>
      <Btn disabled={!instruction.trim() || requesting} onClick={() => void request(signal =>
        studioApi.proposeEdit(projectId, draft, instruction.trim(), signal))}>{t('Ask AI')}</Btn>
      {requesting && <Btn onClick={cancel}>{t('Cancel')}</Btn>}
    </div>
    {requesting && <p role="status">{t('Preparing edit preview')}</p>}
    {failure && <p role="alert">{failure}</p>}
    {validProposal && <div className="studio-details">
      <ul>{snapshot(validProposal).map((after, index) => {
        const before = snapshot(draft)[index]
        return after === before ? null : <li key={index}><del>{before}</del> → {after}</li>
      })}</ul>
      <Btn onClick={cancel}>{t('Cancel')}</Btn>
      <Btn variant="cta" onClick={() => { onApply(validProposal); setProposal(undefined) }}>{t('Apply edits')}</Btn>
    </div>}
  </Wrap>
}
