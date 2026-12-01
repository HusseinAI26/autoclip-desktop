import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { message } from 'antd'
import { t } from '../../i18n'
import { Btn, Dialog, fmtDuration } from '../../ui'
import { studioApi, errorText, type OriginalityReport } from './api'
import { isDesktopDownload, saveStudioExport } from './nativeDownload'
import { groupClips, platformButtonState, readyFileCount, type ClipGroup } from './clipGroups'
import { platformLabel } from './platformLabel'
import { useFlag } from '../../analytics/flags'
import type { BatchState, OutputVariant, Workspace } from './types'
import { Modal } from '../workspace/refui'

const shortLabel = (id: string) => id === 'youtube_long' ? 'YouTube' : id === 'youtube_shorts' ? 'Shorts' : platformLabel(id)
/** Source position: h:mm:ss once a stream passes an hour (fmtDuration counts minutes only). */
export const fmtClock = (seconds: number) => {
  const total = Math.max(0, Math.floor(seconds))
  const h = Math.floor(total / 3600), m = Math.floor(total % 3600 / 60), s = total % 60
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`
}
const pendingKey = (projectId: string) => `autoclip.clips.pendingDownloads.${projectId}`

function loadPending(projectId: string): string[] {
  try { return JSON.parse(sessionStorage.getItem(pendingKey(projectId)) || '[]') } catch { return [] }
}

async function deliver(projectId: string, jobId: string) {
  if (isDesktopDownload()) {
    let saved = ''
    await saveStudioExport(projectId, jobId, path => { saved = path })
    message.success(saved ? `${t('Saved to')} ${saved}` : t("Saved to your Downloads folder"))
    return
  }
  const link = document.createElement('a')
  link.href = studioApi.video(projectId, jobId, true)
  link.download = ''
  document.body.appendChild(link)
  link.click()
  link.remove()
}

export function BatchBar({ projectId, batch, onChanged }: { projectId: string; batch?: BatchState; onChanged: () => void }) {
  const [busy, setBusy] = useState('')
  const [confirmCancel, setConfirmCancel] = useState(false)
  const sending = useRef(false)  // a double click fires before React re-renders: guard synchronously
  const [error, setError] = useState('')
  if (!batch || batch.counts.total === 0) return null
  const { phase, counts } = batch
  const run = async (action: 'pause' | 'resume' | 'finish' | 'cancel' | 'remake') => {
    if (busy || sending.current) return  // repeated clicks while a command is in flight are ignored
    sending.current = true
    setBusy(action); setError('')
    try { await studioApi.batchCommand(projectId, action) } catch (failure) { setError(t(errorText(failure))) } finally { sending.current = false; setBusy(''); onChanged() }
  }
  const active = phase === 'exporting' || phase === 'pausing' || phase === 'paused' || phase === 'interrupted'
  const phaseText: Record<BatchState['phase'], string> = {
    extracting: t('Finding clips in the source'), exporting: t('Exporting platform files'),
    pausing: t('Pause requested: the current file finishes first'), paused: t('Paused: no new file starts'),
    finishing: t('Finishing with ready files: the current file finishes first'), cancelling: t('Cancelling the remaining files'),
    interrupted: t('Stopped by an app restart'), idle: batch.outcome ? (batch.outcome.kind === 'cancelling' ? t('Remaining files cancelled') : t('Finished with ready files')) : t('Export batch finished'),
  }
  const last = batch.last_progress_at ? new Date(batch.last_progress_at).toLocaleTimeString() : ''
  return <div className="studio-batch-bar" role="region" aria-label={t('Export batch')} data-phase={phase}>
    <div className="studio-batch-status">
      <b role="status">{phaseText[phase]}</b>
      <span className="studio-muted" data-testid="batch-counts">
        {t('{{ready}} ready · {{running}} running · {{queued}} waiting', { ready: counts.ready, running: counts.running, queued: counts.queued })}
        {counts.outdated ? ` · ${t('{{count}} need a 16:9/9:16 remake', { count: counts.outdated })}` : ''}
        {counts.failed ? ` · ${t('{{count}} failed', { count: counts.failed })}` : ''}
        {counts.on_demand ? ` · ${t('{{count}} on request', { count: counts.on_demand })}` : ''}
      </span>
      {batch.current && <span className="studio-muted">{t('Now: {{title}} · {{percent}}%', { title: (batch.current.title || '').slice(0, 60), percent: batch.current.percent })}{last ? ` · ${t('last progress {{time}}', { time: last })}` : ''}</span>}
      {batch.stalled && <span className="studio-error" role="alert">{t('No progress for over 5 minutes. A long clip can take a while; if it stays stuck, cancel the rest and retry it from its button.')}</span>}
      {batch.outcome && phase === 'idle' && <span className="studio-muted">{t('{{ready}} ready, {{left}} left for later (use the platform buttons)', { ready: batch.outcome.ready ?? counts.ready, left: batch.outcome.left })}</span>}
    </div>
    {!!counts.outdated && phase !== 'finishing' && phase !== 'cancelling' && <div className="studio-actions">
      <Btn size="sm" variant="cta" loading={busy === 'remake'} disabled={!!busy} data-testid="remake-all" onClick={() => run('remake')}>{t('Remake {{count}} files in the right size', { count: counts.outdated })}</Btn>
    </div>}
    {active && <div className="studio-actions">
      {(phase === 'exporting') && <Btn size="sm" loading={busy === 'pause'} disabled={!!busy} onClick={() => run('pause')}>{t('Pause')}</Btn>}
      {(phase === 'paused' || phase === 'pausing' || phase === 'interrupted') && <Btn size="sm" variant="cta" loading={busy === 'resume'} disabled={!!busy} onClick={() => run('resume')}>{t('Resume')}</Btn>}
      <Btn size="sm" loading={busy === 'finish'} disabled={!!busy} onClick={() => run('finish')}>{t('Keep ready files only')}</Btn>
      <Btn size="sm" variant="danger" disabled={!!busy} onClick={() => setConfirmCancel(true)}>{t('Cancel the rest')}</Btn>
    </div>}
    {error && <p className="studio-error" role="alert">{error}</p>}
    <Dialog open={confirmCancel} title={t('Cancel the remaining files?')} onClose={() => setConfirmCancel(false)}
      description={t('The file being made now stops. Ready files stay and can be downloaded. Remaining versions stay available from their platform buttons.')}
      footer={<div className="studio-actions"><Btn onClick={() => setConfirmCancel(false)}>{t('Keep going')}</Btn>
        <Btn variant="danger" loading={busy === 'cancel'} disabled={!!busy} onClick={async () => { await run('cancel'); setConfirmCancel(false) }}>{t('Cancel the rest')}</Btn></div>} />
  </div>
}

export default function ClipsBoard({ projectId, workspace, onChanged }: { projectId: string; workspace: Workspace; onChanged: () => void }) {
  const navigate = useNavigate()
  // Plan 7: clips the user removed ("Not for me") stay hidden on this computer.
  const hiddenKey = `autoclip.hidden-clips.${projectId}`
  const [hidden, setHidden] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem(hiddenKey) || '[]') as string[] } catch { return [] } })
  const groups = useMemo(() => groupClips(workspace.drafts, workspace.output_variants || []).filter(group => !hidden.includes(group.key)), [workspace.drafts, workspace.output_variants, hidden])
  // Plan 7: originality checks (YouTube / Meta reuse rules), refreshed when the drafts change.
  const [originality, setOriginality] = useState<Record<string, OriginalityReport>>({})
  const draftStamp = workspace.drafts.map(draft => `${draft.id}:${draft.revision}`).join(',')
  useEffect(() => {
    if (!studioApi.originality) return
    let live = true
    const timer = window.setTimeout(() => { Promise.resolve().then(() => studioApi.originality(projectId)).then(report => { if (live && report) setOriginality(report) }).catch(() => undefined) }, 600)
    return () => { live = false; window.clearTimeout(timer) }
  }, [projectId, draftStamp])
  const reportFor = (group: ClipGroup) => hookDrafts(group, workspace.drafts).map(draft => originality[draft.id]).find(Boolean)
  const feedback = (group: ClipGroup, action: 'kept' | 'removed') => {
    const ids = hookDrafts(group, workspace.drafts).map(draft => draft.id)
    if (ids.length && studioApi.clipFeedback) void Promise.resolve().then(() => studioApi.clipFeedback(projectId, ids, action)).catch(() => undefined)
  }
  const notForMe = (group: ClipGroup) => {
    feedback(group, 'removed')
    const next = [...hidden, group.key]
    setHidden(next)
    try { localStorage.setItem(hiddenKey, JSON.stringify(next)) } catch { /* private mode */ }
    setNote(t('Clip hidden. AutoClip will pick fewer clips like it next time.'))
  }
  const kept = useRef(new Set<string>())
  const markKept = (group: ClipGroup | undefined) => {
    if (!group || kept.current.has(group.key)) return
    kept.current.add(group.key)
    feedback(group, 'kept')
  }
  // Plan 4: say why each clip was chosen (the clip picker's reason on the source scene).
  const showReasons = useFlag('clip_reasons') === true
  const platforms = workspace.generation?.requested_platforms?.length ? workspace.generation.requested_platforms
    : [...new Set((workspace.output_variants || []).map(variant => variant.strategy_id))]
  const [busy, setBusy] = useState<Record<string, boolean>>({})
  const inFlight = useRef(new Set<string>())
  const [pending, setPending] = useState<string[]>(() => loadPending(projectId))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [range, setRange] = useState<{ group: ClipGroup; variant: OutputVariant; limit: number } | null>(null)
  const ready = readyFileCount(groups, workspace.drafts, workspace.jobs)
  useEffect(() => { try { sessionStorage.setItem(pendingKey(projectId), JSON.stringify(pending)) } catch { /* private mode */ } }, [pending, projectId])

  const awaitRevision = useRef<Record<string, number>>({})
  // A requested platform file is delivered once it becomes ready, then forgotten.
  useEffect(() => {
    for (const key of pending) {
      const [groupKey, strategy] = key.split('::')
      const group = groups.find(item => item.key === groupKey)
      const state = platformButtonState(group?.versions[strategy], workspace.drafts, workspace.jobs)
      // Plan 6: a file asked for at another quality waits for that new revision, not the old file.
      const needed = awaitRevision.current[key]
      if (state.kind === 'ready' && needed && (workspace.jobs.find(job => job.job_id === state.jobId)?.revision ?? 0) < needed) continue
      if (state.kind === 'ready') {
        delete awaitRevision.current[key]
        setPending(list => list.filter(item => item !== key))
        markKept(group)
        void deliver(projectId, state.jobId).catch(() => setErrors(map => ({ ...map, [key]: t("Download failed. Try again later.") })))
      } else if (state.kind === 'failed') {
        setPending(list => list.filter(item => item !== key))
      }
    }
  }, [pending, groups, workspace.drafts, workspace.jobs, projectId])

  const press = async (group: ClipGroup, strategy: string) => {
    const key = `${group.key}::${strategy}`
    if (inFlight.current.has(key)) return  // double click: one request
    const state = platformButtonState(group.versions[strategy], workspace.drafts, workspace.jobs)
    if (state.kind === 'working' || state.kind === 'missing') return
    if (state.kind === 'range') { setRange({ group, variant: state.variant, limit: state.limit }); return }
    inFlight.current.add(key)
    setBusy(map => ({ ...map, [key]: true }))
    setErrors(map => { const next = { ...map }; delete next[key]; return next })
    try {
      if (state.kind === 'ready') { await deliver(projectId, state.jobId); markKept(group); return }
      if (state.kind === 'prepare') await studioApi.produceOutputVariant(projectId, state.variant.id, strategy)
      else if (state.kind === 'failed') await studioApi.retryOutputVariant(projectId, state.variant.id)
      else if (state.kind === 'outdated') await studioApi.refreshOutputVariant(projectId, state.variant.id)
      else if (state.kind === 'stale') {
        const draft = workspace.drafts.find(item => item.id === state.variant.draft_id)
        if (draft) await studioApi.export(projectId, draft.id, draft.revision, draft)
      }
      setPending(list => list.includes(key) ? list : [...list, key])
    } catch (failure) {
      setErrors(map => ({ ...map, [key]: t(errorText(failure)) }))
    } finally {
      inFlight.current.delete(key)
      setBusy(map => ({ ...map, [key]: false }))
      onChanged()
    }
  }

  const [details, setDetails] = useState<{ group: ClipGroup; index: number } | null>(null)
  const [copied, setCopied] = useState(false)
  const [note, setNote] = useState('')
  const firstReady = (group: ClipGroup) => {
    for (const id of platforms) {
      const state = platformButtonState(group.versions[id], workspace.drafts, workspace.jobs)
      if (state.kind === 'ready') return state.jobId
    }
    return null
  }
  // Plan 6: "Download all" opens one dialog: pick the clips, a format and a quality for each (or for all).
  const [bulk, setBulk] = useState<Record<string, BulkChoice> | null>(null)
  const verticalId = platforms.find(id => VERTICAL_IDS.includes(id))
  const landscapeId = platforms.find(id => LANDSCAPE_IDS.includes(id))
  const defaultFormat: BulkFormat = verticalId ? 'vertical' : 'landscape'
  useEffect(() => {
    const onAll = (event: Event) => {
      if ((event as CustomEvent).detail?.projectId !== projectId) return
      setBulk(Object.fromEntries(groups.map(group => {
        const draft = workspace.drafts.find(item => item.id === (verticalId && group.versions[verticalId]?.draft_id || landscapeId && group.versions[landscapeId]?.draft_id))
        return [group.key, { on: true, format: defaultFormat, quality: draft?.export_quality || 'standard' }]
      })))
    }
    window.addEventListener('ac:download-all', onAll)
    return () => window.removeEventListener('ac:download-all', onAll)
  }, [groups, projectId, workspace.drafts, verticalId, landscapeId, defaultFormat])
  const [bulkBusy, setBulkBusy] = useState(false)
  const runBulk = async () => {
    if (!bulk) return
    setBulkBusy(true)
    let started = 0
    try {
      for (const group of groups) {
        const choice = bulk[group.key]
        if (!choice?.on) continue
        const ids = [choice.format !== 'landscape' && verticalId, choice.format !== 'vertical' && landscapeId].filter(Boolean) as string[]
        for (const strategy of ids) {
          const version = group.versions[strategy]
          const draft = version?.draft_id ? workspace.drafts.find(item => item.id === version.draft_id) : undefined
          if (draft && (draft.export_quality || 'standard') !== choice.quality) {
            // A new quality is a new file: save it on the clip, render, and the file downloads when ready.
            const saved = await studioApi.save(projectId, { ...draft, export_quality: choice.quality })
            await studioApi.export(projectId, saved.id, saved.revision, saved)
            const key = `${group.key}::${strategy}`
            awaitRevision.current[key] = saved.revision
            setPending(list => list.includes(key) ? list : [...list, key])
          } else {
            await press(group, strategy)
          }
          started += 1
        }
      }
      setNote(t('Files being prepared: {{count}}. Each one is saved to your Downloads folder when it is ready.', { count: started }))
      setBulk(null)
    } catch (failure) {
      setNote(t(errorText(failure)))
    } finally {
      setBulkBusy(false)
      onChanged()
    }
  }
  const setAll = (patch: Partial<BulkChoice>) => setBulk(current => current && Object.fromEntries(Object.entries(current).map(([key, value]) => [key, { ...value, ...patch }])))

  const editDraft = (group: ClipGroup, panel?: 'hook') => {
    const first = platforms.map(id => group.versions[id]).find(Boolean)
    const id = first?.draft_id || group.candidate?.id
    // The editor keeps the platform file it was opened from, so a new render replaces that download.
    const query = [first?.draft_id ? `variant=${encodeURIComponent(first.id)}` : '', panel ? `panel=${panel}` : ''].filter(Boolean).join('&')
    if (id) navigate(`/project/${projectId}/studio/${id}${query ? `?${query}` : ''}`)
  }

  // Hook text on/off for one clip: every platform version of it, re-rendering the files that were made.
  const [hookBusy, setHookBusy] = useState<Record<string, boolean>>({})
  const toggleHook = async (group: ClipGroup, on: boolean) => {
    setHookBusy(map => ({ ...map, [group.key]: true }))
    try {
      for (const draft of hookDrafts(group, workspace.drafts)) {
        const hadFile = workspace.jobs.some(job => job.draft_id === draft.id)
        const saved = await studioApi.save(projectId, {
          ...draft, title_visible: on, hook: draft.hook?.trim() ? draft.hook : (on ? draft.title.slice(0, 120) : draft.hook),
          ...(draft.generation_options ? { generation_options: { ...draft.generation_options, text_hook: on || draft.generation_options.text_hook } } : {}),
        })
        if (hadFile && draft.origin !== 'analysis-candidate') await studioApi.export(projectId, saved.id, saved.revision, saved)
      }
      setNote(on ? t('Hook turned on. The files are being remade.') : t('Hook turned off. The files are being remade.'))
    } catch (failure) {
      setNote(t(errorText(failure)))
    } finally {
      setHookBusy(map => ({ ...map, [group.key]: false }))
      onChanged()
    }
  }

  return <div className="studio-clips-board">
    <BatchBar projectId={projectId} batch={workspace.batch} onChanged={onChanged} />
    {note && <p className="ws-success pg-mb" role="status">{note}</p>}
    {bulk && <Modal size="md" title={t('Download clips')} onClose={() => !bulkBusy && setBulk(null)} foot={<>
      <button type="button" className="ws-btn" disabled={bulkBusy} onClick={() => setBulk(null)}>{t('Cancel')}</button>
      <button type="button" className="ws-btn ws-btn--fill" disabled={bulkBusy || !Object.values(bulk).some(choice => choice.on)} onClick={() => void runBulk()}>{t('Download selected')}</button>
    </>}>
      <p className="ws-sub">{t('Pick the clips, then a format and a quality for each one, or set them for all at once. Files that are already made download right away; the rest are made first.')}</p>
      {!landscapeId && <p className="ws-faint" role="note">{t('This set has no landscape (16:9) files. Choose Landscape or Both in the wizard to get them.')}</p>}
      {!verticalId && <p className="ws-faint" role="note">{t('This set has no vertical (9:16) files.')}</p>}
      <div className="cl-bulk__row cl-bulk__row--all">
        <label><input type="checkbox" checked={Object.values(bulk).every(choice => choice.on)} onChange={event => setAll({ on: event.target.checked })} /> {t('All clips')}</label>
        <BulkSelects format={undefined} quality={undefined} vertical={!!verticalId} landscape={!!landscapeId} onFormat={format => setAll({ format })} onQuality={quality => setAll({ quality })} />
      </div>
      {groups.map((group, index) => { const choice = bulk[group.key]; if (!choice) return null
        return <div className="cl-bulk__row" key={group.key}>
          <label><input type="checkbox" checked={choice.on} onChange={event => setBulk(current => current && { ...current, [group.key]: { ...choice, on: event.target.checked } })} /> {t('Clip {{n}}', { n: index + 1 })} · {group.title}</label>
          <BulkSelects format={choice.format} quality={choice.quality} vertical={!!verticalId} landscape={!!landscapeId}
            onFormat={format => setBulk(current => current && { ...current, [group.key]: { ...choice, format } })}
            onQuality={quality => setBulk(current => current && { ...current, [group.key]: { ...choice, quality } })} />
        </div> })}
    </Modal>}
    <p className="ws-panel__aside pg-mb" data-testid="clips-summary">{t('{{clips}} clips · {{files}} files ready', { clips: groups.length, files: ready })} · {t('Videos stay on this computer. Download the ones you want to keep.')}</p>
    <div className="cl-grid studio-result-grid">
      {groups.map((group, index) => {
        const preview = platforms.map(id => platformButtonState(group.versions[id], workspace.drafts, workspace.jobs)).find(state => state.kind === 'ready')
        return <article key={group.key} className="cl-card studio-clip-card" data-clip-key={group.key} aria-label={group.title}>
          <div className="cl-card__frame ac-clip-frame">
            {preview?.kind === 'ready' ? <video className="cl-card__video" controls preload="metadata" src={studioApi.video(projectId, preview.jobId)} /> : <span className="cl-card__play" aria-hidden="true">▶</span>}
            <span className="cl-card__dur">{fmtDuration(group.duration)}</span>
          </div>
          <div className="ac-clip-body">
            <h3 className="cl-card__title"><button type="button" onClick={() => { setCopied(false); setDetails({ group, index }) }}>{group.title}</button></h3>
            <p className="cl-card__n">{t('Clip {{n}}', { n: index + 1 })} · {fmtClock(group.start)}–{fmtClock(group.end)}</p>
            {(() => { const drafts = hookDrafts(group, workspace.drafts); if (!drafts.length) return null
              const on = drafts.some(draft => draft.title_visible !== false && !!draft.hook?.trim() && draft.generation_options?.text_hook !== false)
              return <div className="cl-card__hook">
                <label><input type="checkbox" checked={on} disabled={!!hookBusy[group.key]} aria-label={t('Hook text on this clip')}
                  onChange={event => void toggleHook(group, event.target.checked)} /> {t('Hook')}</label>
                <button type="button" className="studio-link" data-action="edit-hook" onClick={() => editDraft(group, 'hook')}>{t('Edit hook')}</button>
              </div> })()}
            {(() => { const report = reportFor(group); if (!report) return null
              return <button type="button" className={`cl-card__orig cl-card__orig--${report.level}`} onClick={() => { setCopied(false); setDetails({ group, index }) }}
                title={t('Originality check before posting')}>{report.level === 'good' ? t('✓ Original enough to post') : report.level === 'check' ? t('⚠ Check before posting ({{passed}}/{{total}})', { passed: report.passed, total: report.total }) : t('⚠ Looks like a repost ({{passed}}/{{total}})', { passed: report.passed, total: report.total })}</button> })()}
            <button type="button" className="studio-link cl-card__nope" onClick={() => notForMe(group)} title={t('Hide this clip and teach AutoClip to pick fewer like it')}>{t('Not for me')}</button>
            {showReasons && clipEvidence(group, workspace.drafts) && <p className="cl-card__reason studio-clip-reason" title={t('Why this clip was chosen')}>{clipEvidence(group, workspace.drafts)}</p>}
            <div className="studio-platform-buttons" role="group" aria-label={t('Platform files')}>
              {platforms.map(strategy => {
                const key = `${group.key}::${strategy}`
                const state = platformButtonState(group.versions[strategy], workspace.drafts, workspace.jobs)
                const name = shortLabel(strategy)
                const label = state.kind === 'ready' ? `⬇ ${name}`
                  : state.kind === 'working' ? `${name} · ${state.label === 'preparing' ? t('preparing') : state.label === 'queued' ? t('waiting') : `${state.percent}%`}`
                  : state.kind === 'range' ? `${name} · ${t('over {{limit}}s', { limit: state.limit })}`
                  : state.kind === 'failed' ? `${name} · ${t('retry')}`
                  : state.kind === 'missing' ? `${name} · ${t('not in this batch')}`
                  : state.kind === 'stale' ? `${name} · ${t('update file')}`
                  : state.kind === 'outdated' ? `${name} · ${t('remake {{size}}', { size: state.expected === 'landscape' ? '16:9' : '9:16' })}`
                  : `${name} · ${t('make file')}`
                return <span key={strategy} className="studio-platform-button-wrap">
                  <Btn size="sm" variant={state.kind === 'ready' ? 'cta' : 'default'} data-platform={strategy} data-state={state.kind}
                    loading={!!busy[key] || pending.includes(key) && state.kind !== 'ready'}
                    disabled={state.kind === 'working' || state.kind === 'missing' || !!busy[key]}
                    title={state.kind === 'range' ? t('{{platform}} allows up to {{limit}} seconds. Choose a shorter range for this version; the clip keeps its full range.', { platform: name, limit: state.limit }) : state.kind === 'failed' ? state.error : undefined}
                    onClick={() => void press(group, strategy)}>{label}</Btn>
                  {state.kind === 'ready' && state.overLimit && group.versions[strategy] && <button type="button" className="studio-link studio-error" onClick={() => setRange({ group, variant: group.versions[strategy], limit: state.overLimit! })}>{t('over {{limit}}s', { limit: state.overLimit })} · {t('Use this range')}…</button>}
                  {errors[key] && <span className="studio-error" role="alert">{errors[key]}</span>}
                </span>
              })}
            </div>
            <div className="cl-card__actions">
              {(() => { const job = firstReady(group); return job
                ? <button type="button" className="ws-btn ws-btn--outline ws-btn--sm" onClick={() => navigate(`/project/${projectId}/publish/studio-${job}`)}>{t('Post')}</button>
                : <span className="ws-btn ws-btn--ghost ws-btn--sm" aria-disabled="true">{t('Make a file to post')}</span> })()}
              <span className="pg-grow" />
              <button type="button" className="ws-icon-btn" aria-label={t('Download')} title={t('Download the first ready platform file')} disabled={!firstReady(group)}
                onClick={() => { const job = firstReady(group); if (job) void deliver(projectId, job).catch(() => setNote(t("Download failed. Try again later."))) }}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M12 4v12M7 11l5 5 5-5M5 20h14" /></svg>
              </button>
              <button type="button" className="ws-icon-btn" aria-label={t('Edit clip')} title={t('Edit clip')} data-action="edit" onClick={() => editDraft(group)}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z" /></svg>
              </button>
            </div>
          </div>
        </article>
      })}
    </div>
    {details && (() => {
      const versions = Object.values(details.group.versions)
      const post = versions.find(version => version.post)?.post
      const caption = [post?.title || details.group.title, post?.description].filter(Boolean).join(String.fromCharCode(10, 10))
      return <Modal size="md" title={t('Clip {{n}}: {{title}}', { n: details.index + 1, title: details.group.title })} onClose={() => setDetails(null)} foot={<>
        <button type="button" className="ws-btn ws-btn--ghost" onClick={() => { void navigator.clipboard?.writeText(caption).catch(() => undefined); setCopied(true) }}>{copied ? t('Copied') : t('Copy caption')}</button>
        <button type="button" className="ws-btn ws-btn--fill" onClick={() => setDetails(null)}>{t('Close')}</button>
      </>}>
        <dl className="cl-grades">
          <div><dt>{t('Length')}</dt><dd><b>{fmtDuration(details.group.duration)}</b></dd></div>
          <div><dt>{t('Source')}</dt><dd>{fmtClock(details.group.start)}–{fmtClock(details.group.end)}</dd></div>
          {platforms.map(id => { const state = platformButtonState(details.group.versions[id], workspace.drafts, workspace.jobs)
            return <div key={id}><dt>{shortLabel(id)}</dt><dd>{state.kind === 'ready' ? t('Ready') : state.kind === 'working' ? t('Being made') : state.kind === 'missing' ? t('Not in this set') : t('Not made yet')}</dd></div> })}
        </dl>
        {(() => { const report = reportFor(details.group); if (!report) return null
          return <section className="cl-orig" aria-label={t('Originality check')}>
            <p className="cl-why__h">{t('Originality check')} <span className="ws-faint">{t('{{passed}} of {{total}} OK', { passed: report.passed, total: report.total })}</span></p>
            <ul>{report.checks.map(item => <li key={item.id} className={item.ok ? 'is-ok' : 'is-warn'}><b>{item.ok ? '✓' : '⚠'} {t(item.title)}</b> <span>{t(item.detail)}</span></li>)}</ul>
            <p className="ws-faint">{t('Based on YouTube\'s reused-content and Meta\'s unoriginal-content rules: show yourself, add your voice and real edits.')}{' '}
              <a href={report.rules.youtube} target="_blank" rel="noreferrer">YouTube</a> · <a href={report.rules.meta} target="_blank" rel="noreferrer">Meta</a></p>
          </section> })()}
        <p className="cl-why__h">{t('Caption')}</p>
        <p className="cl-caption" style={{ whiteSpace: 'pre-wrap' }}>{caption}</p>
      </Modal>
    })()}
    {range && <RangeDialog projectId={projectId} target={range} onClose={() => setRange(null)} onSaved={() => { setRange(null); onChanged() }} />}
  </div>
}

function RangeDialog({ projectId, target, onClose, onSaved }: { projectId: string; target: { group: ClipGroup; variant: OutputVariant; limit: number }; onClose: () => void; onSaved: () => void }) {
  const clipStart = target.variant.clip_range?.[0] ?? target.group.start
  const clipEnd = target.variant.clip_range?.[1] ?? target.group.end
  const [start, setStart] = useState(clipStart)
  const [end, setEnd] = useState(Math.min(clipEnd, clipStart + target.limit))
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const length = end - start
  const valid = start >= clipStart && end <= clipEnd && length > 0 && length <= target.limit
  return <Dialog open title={t('Shorter range for {{platform}}', { platform: shortLabel(target.variant.strategy_id) })} onClose={onClose}
    description={t('{{platform}} allows up to {{limit}} seconds. Choose a shorter range for this version; the clip keeps its full range.', { platform: shortLabel(target.variant.strategy_id), limit: target.limit })}
    footer={<div className="studio-actions"><Btn onClick={onClose}>{t("Close")}</Btn><Btn variant="cta" loading={saving} disabled={!valid || saving} onClick={async () => {
      setSaving(true); setError('')
      try { await studioApi.setVariantRange(projectId, target.variant.id, start, end); onSaved() } catch (failure) { setError(t(errorText(failure))) } finally { setSaving(false) }
    }}>{t('Use this range')}</Btn></div>}>
    <p className="studio-muted">{t('Clip range')}: {fmtClock(clipStart)}–{fmtClock(clipEnd)} ({Math.round(clipEnd - clipStart)} s)</p>
    <label>{t('Start (seconds)')} <input type="number" step="0.1" min={clipStart} max={clipEnd} value={start} onChange={event => setStart(Number(event.target.value))} /></label>
    <label>{t('End (seconds)')} <input type="number" step="0.1" min={clipStart} max={clipEnd} value={end} onChange={event => setEnd(Number(event.target.value))} /></label>
    <p className={valid ? 'studio-muted' : 'studio-error'} role="status">{t('Length {{seconds}} s of {{limit}} s', { seconds: Math.round(length * 10) / 10, limit: target.limit })}</p>
    {error && <p className="studio-error" role="alert">{error}</p>}
  </Dialog>
}

/** The picker's reason for a clip: its candidate draft first, else the draft of any platform version. */
export function clipEvidence(group: ClipGroup, drafts: Workspace['drafts']): string {
  const ids = Object.values(group.versions).map(version => version.draft_id)
  const draft = group.candidate || drafts.find(item => ids.includes(item.id))
  return (draft?.scenes?.[0]?.evidence || '').replace(/\s+/g, ' ').trim()
}

/** Drafts that make this clip's files (one per platform version), without duplicates. */
export function hookDrafts(group: ClipGroup, drafts: Workspace['drafts']): Workspace['drafts'] {
  const ids = new Set(Object.values(group.versions).map(version => version.draft_id).filter(Boolean))
  const found = drafts.filter(item => ids.has(item.id))
  return found.length ? found : group.candidate ? [group.candidate] : []
}

/** Plan 6: bulk download choices. */
type BulkFormat = 'vertical' | 'landscape' | 'both'
type BulkQuality = 'compact' | 'standard' | 'high'
type BulkChoice = { on: boolean; format: BulkFormat; quality: BulkQuality }
const VERTICAL_IDS = ['tiktok', 'youtube_shorts', 'instagram_reels', 'douyin', 'xiaohongshu']
const LANDSCAPE_IDS = ['original', 'youtube_long', 'bilibili']

function BulkSelects({ format, quality, vertical, landscape, onFormat, onQuality }: {
  format?: BulkFormat; quality?: BulkQuality; vertical: boolean; landscape: boolean
  onFormat: (value: BulkFormat) => void; onQuality: (value: BulkQuality) => void
}) {
  return <span className="cl-bulk__selects">
    <select aria-label={t('Format')} value={format ?? ''} onChange={event => event.target.value && onFormat(event.target.value as BulkFormat)}>
      {format === undefined && <option value="">{t('Format for all…')}</option>}
      {vertical && <option value="vertical">{t('Vertical 9:16')}</option>}
      {landscape && <option value="landscape">{t('Landscape 16:9')}</option>}
      {vertical && landscape && <option value="both">{t('Both')}</option>}
    </select>
    <select aria-label={t('Quality')} value={quality ?? ''} onChange={event => event.target.value && onQuality(event.target.value as BulkQuality)}>
      {quality === undefined && <option value="">{t('Quality for all…')}</option>}
      <option value="compact">{t('Light')}</option><option value="standard">{t('Standard')}</option><option value="high">{t('High')}</option>
    </select>
  </span>
}
