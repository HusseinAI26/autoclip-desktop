import { useState } from 'react'
import { t } from '../../i18n'
import type { Draft } from './types'
import { draftLook, readTemplates, studioTemplates, templateLimit, writeTemplates } from './studioTemplates'

export interface TemplateBatch {
  drafts: Draft[]
  save: (draft: Draft) => Promise<Draft>
}

export default function StudioTemplateLibrary({ draft, patch, batch }: {
  draft: Draft; patch: (changes: Partial<Draft>) => void; batch?: TemplateBatch
}) {
  const [custom, setCustom] = useState(() => readTemplates(window.localStorage))
  const [name, setName] = useState('')
  const [chosen, setChosen] = useState('')
  const [status, setStatus] = useState('')
  const [batchIds, setBatchIds] = useState<string[]>([])
  const [failed, setFailed] = useState<string[]>([])
  const [savedCount, setSavedCount] = useState<number>()
  const [applying, setApplying] = useState(false)
  const index = chosen === '' ? -1 : Number(chosen)
  const template = [...studioTemplates, ...custom][index]
  const update = (intent: 'save' | 'remove') => {
    const latest = readTemplates(window.localStorage)
    const selected = intent === 'save' ? name.trim() : template?.name
    if (!selected) return
    const remaining = latest.filter(item => item.name !== selected)
    if (intent === 'save' && remaining.length >= templateLimit) {
      setStatus(t("Template limit reached"))
      return
    }
    const next = intent === 'save' ? [...remaining, { name: selected, look: draftLook(draft) }] : remaining
    try {
      writeTemplates(window.localStorage, next)
      setCustom(next)
      setChosen(intent === 'save' ? String(studioTemplates.length + next.length - 1) : '')
      setStatus(t(intent === 'save' ? "Template saved" : "Template deleted"))
    } catch {
      setStatus(t("Could not save templates"))
    }
  }

  const targets = batch?.drafts.filter(item => item.id !== draft.id && !item.packaging) ?? []
  const selectedDrafts = targets.filter(item => batchIds.includes(item.id))
  const applyBatch = async () => {
    if (!template || !batch || applying || !selectedDrafts.length) return
    setApplying(true)
    setFailed([])
    setSavedCount(undefined)
    const failures: Draft[] = []
    for (const target of selectedDrafts) {
      try {
        await batch.save({ ...target, ...template.look })
      } catch {
        failures.push(target)
      }
    }
    setBatchIds(failures.map(item => item.id))
    setFailed(failures.map(item => item.title))
    setSavedCount(selectedDrafts.length - failures.length)
    setApplying(false)
  }

  return <details className="studio-details">
    <summary>{t("Style templates")}</summary>
    <label>
      {t("Choose a style template")}
      <select className="ac-input" value={chosen} onChange={event => { setChosen(event.target.value); setStatus('') }}>
        <option value="">—</option>
        <optgroup label={t("Built-in templates")}>
          {studioTemplates.map((item, i) => <option key={item.name} value={i}>{item.name}</option>)}
        </optgroup>
        {custom.length > 0 && <optgroup label={t("My templates")}>
          {custom.map((item, i) => <option key={item.name} value={studioTemplates.length + i}>{item.name}</option>)}
        </optgroup>}
      </select>
    </label>
    <div className="studio-actions">
      <button type="button" disabled={!template} onClick={() => { if (template) patch(template.look) }}>{t("Apply template")}</button>
      {index >= studioTemplates.length && <button type="button" onClick={() => update('remove')}>{t("Delete template")}</button>}
    </div>
    <label>
      {t("Template name")}
      <input className="ac-input" maxLength={60} value={name} onInput={event => setName(event.currentTarget.value)} />
    </label>
    <button type="button" disabled={!name.trim() || custom.some(item => item.name === name.trim())} onClick={() => update('save')}>{t("Save as template")}</button>
    <span role="status">{status}</span>
    {targets.length > 0 && <fieldset disabled={applying}>
      <legend>{t("Apply to other drafts")}</legend>
      {targets.map(item => <label key={item.id} className="studio-scene-row">
        <input type="checkbox" checked={batchIds.includes(item.id)} onChange={event => {
          setBatchIds(ids => event.target.checked ? [...ids, item.id] : ids.filter(id => id !== item.id))
        }} />
        {item.title}
      </label>)}
      <button type="button" disabled={!template || !selectedDrafts.length} onClick={() => void applyBatch()}>
        {t("Apply to selected drafts")}
      </button>
      {savedCount !== undefined && <p role="status">{t("Drafts saved: {{count}}", { count: savedCount })}</p>}
      {failed.length > 0 && <p role="alert">{t("Drafts not saved")}{' · '}{failed.join(', ')}</p>}
    </fieldset>}
  </details>
}
