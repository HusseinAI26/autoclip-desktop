import { useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { t } from '../i18n'
import api, { projectApi } from '../services/api'
import { useProjectStore, type Project } from '../store/useProjectStore'
import { useProjectPolling } from '../hooks/useProjectPolling'
import FirstRunSetup from '../features/settings/FirstRunSetup'
import GenerateClipsEntry, { type WizardRequest } from '../features/studio/GenerateClipsEntry'
import { studioApi } from '../features/studio/api'
import { groupClips } from '../features/studio/clipGroups'
import { openExample } from '../features/studio/openExample'
import { clipSetPath } from '../features/workspace/sections'
import { Guide, Modal } from '../features/workspace/refui'

// Exact port of the app-zophous-ai reference src/workspace/ClipsPage.jsx (list view): head with the
// summary sentence and the create bar · How Clips works · Your sets table (Set, Clips, Posted, Kept
// until, delete) · example set when empty · delete confirmation. The set view is /clips/:id.
type SetFacts = { clips: number | null; posted: number }

function Thumb({ project, className = '' }: { project: Project; className?: string }) {
  let image = project.thumbnail || ''
  if (!image) { try { image = localStorage.getItem(`thumbnail_${project.id}`) || '' } catch { /* private mode */ } }
  return <span className={`ws-thumb ${className}`} style={image ? { backgroundImage: `url(${image})`, backgroundSize: 'cover', backgroundPosition: 'center' } : { background: 'linear-gradient(160deg,#2a2a2a,#444)' }} aria-hidden="true" />
}

const working = (project: Project) => project.status === 'processing' || project.status === 'pending'
const failed = (project: Project) => project.status === 'failed' || (project.status as string) === 'error'

function summary(sets: Project[], facts: Record<string, SetFacts>) {
  if (sets.length === 0) return { sentence: t('Paste a link to a long video or stream and get graded clips back.') }
  const waiting = sets.find(set => (facts[set.id]?.clips ?? 0) > (facts[set.id]?.posted ?? 0))
  if (waiting) {
    const count = (facts[waiting.id]?.clips ?? 0) - (facts[waiting.id]?.posted ?? 0)
    return { sentence: count === 1 ? t('{{title}} has 1 clip ready to post.', { title: waiting.name }) : t('{{title}} has {{count}} clips ready to post.', { title: waiting.name, count }), open: waiting }
  }
  const cutting = sets.find(working)
  if (cutting) return { sentence: t('{{title}} is still being cut.', { title: cutting.name }), open: cutting }
  return { sentence: t("Everything you've made is posted. Paste a link to make more.") }
}

export default function ClipsPage() {
  useTranslation()
  const navigate = useNavigate()
  const location = useLocation()
  const { projects, setProjects, deleteProject } = useProjectStore()
  const [setupNeeded, setSetupNeeded] = useState<boolean | null>(null)
  const [setupRequest, setSetupRequest] = useState(0)
  const [wizard, setWizard] = useState<WizardRequest | null>(null)
  const [submitted, setSubmitted] = useState(false)
  const [toDelete, setToDelete] = useState<Project | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [exampleBusy, setExampleBusy] = useState(false)
  const [error, setError] = useState('')
  const [facts, setFacts] = useState<Record<string, SetFacts>>({})
  const { refreshNow } = useProjectPolling({ onProjectsUpdate: list => setProjects(list || []), enabled: true, interval: 30000 })

  // The top bar's / Home's / Studio's "Generate clips" open the wizard here (?newClip=1&url=…&upload=1).
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    if (params.get('newClip') !== '1') return
    setWizard({ key: `${Date.now()}`, url: params.get('url') || '', upload: params.get('upload') === '1' })
    navigate({ pathname: '/clips', search: '' }, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.search])

  const sets = useMemo(() => [...(projects || [])]
    .filter(project => !project.settings?.import_staging && !project.processing_config?.import_staging)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)), [projects])
  const pendingImports = (projects || []).filter(project => project.settings?.import_staging || project.processing_config?.import_staging)
  // Counts come from the clips themselves: a set whose run later failed can still hold ready clips.
  const ids = sets.filter(set => !working(set)).map(set => set.id).join(',')
  useEffect(() => {
    let live = true
    for (const set of sets.filter(item => !working(item))) {
      Promise.all([
        studioApi.get(set.id).then(workspace => groupClips(workspace.drafts, workspace.output_variants || []).length).catch(() => set.total_clips ?? null),
        api.get(`/publish/upload-post/${encodeURIComponent(set.id)}/records`).then(value => ((value as unknown as { records?: { status?: string }[] }).records || [])
          .filter(record => record.status && !['cancelled', 'failed'].includes(record.status)).length).catch(() => 0),
      ]).then(([clips, posted]) => { if (live) setFacts(map => ({ ...map, [set.id]: { clips, posted } })) })
    }
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids])
  const info = summary(sets, facts)
  const openSet = (project: Project) => navigate(clipSetPath(project.id))
  const showExample = async () => {
    setExampleBusy(true); setError('')
    try { await openExample(navigate) } catch { setError(t("The example project is unavailable right now")) } finally { setExampleBusy(false) }
  }

  return <div className="ws-page ac-clips-page">
    <div className="ws-head">
      <div className="ws-min0">
        <h1 className="ws-h1">{t('Clips')}</h1>
        <p className="ws-sub ws-sub--wide">{info.sentence}</p>
      </div>
      <div className="ws-create">
        <div className="ws-create__bar">
          <p className="ws-create__minutes">{t('Runs on this computer')}</p>
          {info.open && <button type="button" className="ws-btn ws-btn--outline" onClick={() => openSet(info.open!)}>
            {info.open.status === 'completed' ? t('Post them') : t('Open it')}
          </button>}
          <button type="button" className="ws-btn ws-btn--fill" onClick={() => setWizard({ key: `${Date.now()}` })}>{t('Generate clips')}</button>
        </div>
        {submitted && <p className="ws-success">{t('Job submitted. Your clip set opens as soon as it starts.')}</p>}
      </div>
    </div>

    <FirstRunSetup onStatus={setSetupNeeded} openRequest={setupRequest} />
    <Guide id="clips" title={t('How Clips works')}
      steps={[t('Paste a link or upload a video.'), t('Pick the part to clip and the clip type.'), t('Your clips appear here in a few minutes.'), t('Open a clip to edit it, or press Post.')]}
      tip={t('Parts mode splits long videos into ~1:00 chapters.')} />
    <GenerateClipsEntry showTrigger={false} openRequest={wizard} blocked={setupNeeded === true} onBlocked={() => setSetupRequest(n => n + 1)}
      onExample={() => void showExample()} exampleBusy={exampleBusy}
      onImported={async () => { setSubmitted(true); await refreshNow() }} />
    {pendingImports.length > 0 && <p className="ws-warning-soft">{t("Unfinished imports")}: {pendingImports.map(project =>
      <button key={project.id} type="button" className="pg-link pg-underline" onClick={() => navigate(`/import/${project.id}`)}>{project.name} · {t("Continue import confirmation")}</button>)}</p>}
    {error && <p className="ws-danger-soft" role="alert">{error}</p>}

    <section aria-labelledby="sets-title" className="ws-panel">
      <header className="ws-panel__head">
        <div className="ws-panel__title-row">
          <h2 id="sets-title" className="ws-panel__title">{t('Your sets')}</h2>
          {sets.length > 0 && <span className="ws-count">{sets.length}</span>}
        </div>
        <span className="ws-panel__aside">{t('Each set is kept until you delete it')}</span>
      </header>
      {sets.length === 0 ? <>
        <p className="ws-empty">{t('No clip sets yet. Press Generate clips and paste a link to a long video or stream, and your graded clips show up here.')}</p>
        <section aria-labelledby="examples-title" className="ws-examples">
          <h3 id="examples-title" className="ws-examples__title">{t('Or watch an example set first')}</h3>
          <ul>
            <li className="ws-row">
              <button type="button" onClick={() => void showExample()} className="ws-row__open" disabled={exampleBusy}>
                <span className="ws-thumb ws-thumb--row" style={{ background: 'linear-gradient(160deg,#1f3b52,#8acff3)' }} aria-hidden="true" />
                <span className="ws-min0">
                  <span className="ws-row__title">{t('Example project')}</span>
                  <span className="ws-row__meta ws-faint">{exampleBusy ? t('Opening…') : t('3 clips · see how each one is made')}</span>
                </span>
              </button>
            </li>
          </ul>
        </section>
      </> : <div className="cl-table" role="table" aria-label={t('Your sets')}>
        <div className="cl-table__head" role="row">
          <span role="columnheader">{t('Set')}</span>
          <span role="columnheader">{t('Clips')}</span>
          <span role="columnheader">{t('Posted')}</span>
          <span role="columnheader">{t('Kept until')}</span>
          <span />
        </div>
        {sets.map(set => {
          const fact = facts[set.id]
          const ready = set.status === 'completed' || (fact?.clips ?? 0) > 0
          return <div key={set.id} className="cl-table__row" role="row" data-project={set.id}>
            <button type="button" className="cl-table__set" onClick={() => openSet(set)}>
              <Thumb project={set} className="cl-table__thumb" />
              <span className="ws-min0">
                <span className="cl-table__title">{set.name}</span>
                <span className="cl-table__meta">
                  {ready ? t('Made {{date}}', { date: new Date(set.created_at).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }) })
                    : failed(set) ? <span className="ws-danger-soft">{t("This set couldn't be made. Open it to try again.")}</span>
                    : <span className="ws-row__cutting"><span className="ws-spinner" aria-hidden="true" />{t('Cutting your clips…')}</span>}
                </span>
              </span>
            </button>
            <span className="cl-table__num">{ready && fact?.clips != null ? fact.clips : '–'}</span>
            <span className="cl-table__num">{ready ? fact?.posted ?? 0 : '–'}{ready && fact?.clips != null && <small>{t('{{count}} to post', { count: Math.max(0, fact.clips - (fact.posted ?? 0)) })}</small>}</span>
            <span className="cl-table__num">{t('Until deleted')}<small>{t('Stays on this computer')}</small></span>
            <button type="button" className="ws-icon-btn" aria-label={t('Delete clip set')} title={t('Delete clip set')} onClick={() => setToDelete(set)}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14" /></svg>
            </button>
          </div>
        })}
      </div>}
    </section>

    {toDelete && <Modal title={t('Delete clip set')} onClose={() => !deleting && setToDelete(null)} foot={<>
      <button type="button" className="ws-btn ws-btn--ghost" disabled={deleting} onClick={() => setToDelete(null)}>{t('Cancel')}</button>
      <button type="button" className="ws-btn ws-btn--danger" disabled={deleting} onClick={async () => {
        setDeleting(true); setError('')
        try { await projectApi.deleteProject(toDelete.id); deleteProject(toDelete.id); setToDelete(null) }
        catch { setError(t("Could not delete project")) } finally { setDeleting(false) }
      }}>{t('Delete')}</button>
    </>}>
      <p className="ws-panel__aside">{t('“{{title}}” and its clips are deleted from this computer. This can’t be undone.', { title: toDelete.name })}</p>
    </Modal>}
  </div>
}
