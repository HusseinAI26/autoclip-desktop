import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { t } from '../i18n'
import api from '../services/api'
import { fmtDuration } from '../ui'
import { useProjectStore } from '../store/useProjectStore'
import { useProjectPolling } from '../hooks/useProjectPolling'
import { studioApi } from '../features/studio/api'
import { groupClips, platformButtonState, type ClipGroup } from '../features/studio/clipGroups'
import type { Workspace } from '../features/studio/types'
import { clipSetPath, newClipPath } from '../features/workspace/sections'
import { FilePick } from '../features/workspace/refui'

// Exact port of the app-zophous-ai reference src/workspace/HomePage.jsx, section by section and in
// the same order: head · set-up note · Getting started · feedback · latest set + Up next/Channels ·
// Recent posts · Brand Assets. AutoClip data and actions sit behind every element.
const CHECKLIST_HIDDEN_KEY = 'autoclip.home.checklistHidden'
const FEEDBACK_HIDDEN_KEY = 'autoclip.home.feedbackHidden'
const POSTED_KEY = 'autoclip.home.posted'

function greeting() {
  const hour = new Date().getHours()
  return hour < 12 ? t('Good morning') : hour < 18 ? t('Good afternoon') : t('Good evening')
}
const read = (key: string) => { try { return localStorage.getItem(key) === '1' } catch { return false } }
const write = (key: string) => { try { localStorage.setItem(key, '1') } catch { /* private mode */ } }

type Channels = { configured: boolean; platforms: string[] }
type BrandAssets = { logo: { updated: number } | null; banner: { updated: number } | null }

/** The checklist, in the reference order (DNA left out of AutoClip by the owner, 2026-11-24). */
export function checklist(state: { hasClips: boolean; connected: boolean; posted: boolean }) {
  return [
    { done: state.hasClips, title: t('Make your first clips'), text: t('Turn a long video into short clips in a few minutes.'), to: newClipPath(), cta: t('Create clips') },
    { done: state.connected, title: t('Connect TikTok or YouTube'), text: t('So you can post straight from here.'), to: '/settings?section=publish', cta: t('Connect') },
    { done: state.posted, title: t('Post or schedule a clip'), text: t('Post now or schedule a week ahead — TikTok and YouTube.'), to: '/clips', cta: t('Go to your clips') },
  ]
}

const publishPath = (projectId: string, jobId: string) => `/project/${projectId}/publish/studio-${jobId}`

export default function HomeDashboard() {
  useTranslation()
  const { projects, setProjects } = useProjectStore()
  const [checklistHidden, setChecklistHidden] = useState(() => read(CHECKLIST_HIDDEN_KEY))
  const [feedbackHidden, setFeedbackHidden] = useState(() => read(FEEDBACK_HIDDEN_KEY))
  const [workspace, setWorkspace] = useState<Workspace | null>(null)
  const [channels, setChannels] = useState<Channels>({ configured: false, platforms: [] })
  const [assets, setAssets] = useState<BrandAssets>({ logo: null, banner: null })
  const [assetError, setAssetError] = useState('')
  useProjectPolling({ onProjectsUpdate: list => setProjects(list || []), enabled: true, interval: 30000 })
  useEffect(() => {
    let live = true
    ;(async () => {
      try {
        const config = await api.get('/publish/upload-post/config') as unknown as { configured: boolean }
        if (!config.configured) { if (live) setChannels({ configured: false, platforms: [] }); return }
        const { profiles } = await api.get('/publish/upload-post/profiles') as unknown as { profiles: { connected_platforms?: string[] }[] }
        const platforms = [...new Set(profiles.flatMap(profile => profile.connected_platforms || []))]
        if (live) setChannels({ configured: true, platforms })
      } catch { if (live) setChannels({ configured: false, platforms: [] }) }
    })()
    api.get('/settings/brand-assets').then(value => { if (live) setAssets(value as unknown as BrandAssets) }).catch(() => undefined)
    return () => { live = false }
  }, [])
  const ordered = useMemo(() => [...(projects || [])]
    .filter(project => !project.settings?.import_staging && !project.processing_config?.import_staging)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)), [projects])
  const latest = ordered.find(project => project.status === 'completed')
  useEffect(() => {
    if (!latest) { setWorkspace(null); return }
    let live = true
    studioApi.get(latest.id).then(value => { if (live) setWorkspace(value) }).catch(() => { if (live) setWorkspace(null) })
    return () => { live = false }
  }, [latest?.id])
  const groups: ClipGroup[] = workspace ? groupClips(workspace.drafts, workspace.output_variants || []) : []
  const readyJob = (group: ClipGroup) => {
    for (const version of Object.values(group.versions)) {
      const state = platformButtonState(version, workspace!.drafts, workspace!.jobs)
      if (state.kind === 'ready') return state.jobId
    }
    return null
  }
  const best = groups.map(group => ({ group, job: readyJob(group) })).filter(item => item.job)
  const posted = read(POSTED_KEY)
  const steps = checklist({ hasClips: ordered.some(project => project.status === 'completed'), connected: channels.platforms.length > 0, posted })
  const done = steps.filter(step => step.done).length
  const sentence = latest
    ? (best.length === 1 ? t('Your latest video gave you 1 clip ready to post.') : t('Your latest video gave you {{count}} clips ready to post.', { count: best.length }))
    : t('Paste a link to a long video or stream and get graded clips back.')
  const top = best[0]
  const upload = async (kind: 'logo' | 'banner', file: File) => {
    setAssetError('')
    const form = new FormData()
    form.append('file', file)
    try { setAssets(await api.put(`/settings/brand-assets/${kind}`, form) as unknown as BrandAssets) } catch (error) {
      setAssetError(String((error as { response?: { data?: { detail?: string } } })?.response?.data?.detail || t('Could not save the image.')))
    }
  }
  const assetUrl = (kind: 'logo' | 'banner') => `${api.defaults.baseURL}/settings/brand-assets/${kind}/file?v=${assets[kind]?.updated || 0}`

  return <div className="ws-page pg-narrow ac-home">
    <div className="ws-head">
      <div className="ws-min0">
        <h1 className="ws-h1 pg-hello">{greeting()}</h1>
        <p className="ws-sub ws-sub--wide">{sentence}</p>
      </div>
      {top && latest ? <Link to={publishPath(latest.id, top.job!)} onClick={() => write(POSTED_KEY)} className="ws-btn ws-btn--fill">{t('Post the best clip')}</Link>
        : <Link to={newClipPath()} className="ws-btn ws-btn--fill">{t('Generate clips')}</Link>}
    </div>

    {done === steps.length && <p className="nw-created">{t("You're set up 🎉 — your clips are made and your channels are connected.")}</p>}
    {!checklistHidden && done < steps.length && <section className="ws-panel pg-stack-gap" aria-labelledby="gs-t">
      <header className="ws-panel__head">
        <div>
          <h2 id="gs-t" className="ws-panel__title pg-title-lg">{t('Getting started')}</h2>
          <p className="ws-panel__aside">{t('{{done}} of {{total}} done', { done, total: steps.length })}</p>
        </div>
        <button type="button" className="ws-btn ws-btn--ghost ws-btn--sm" onClick={() => { setChecklistHidden(true); write(CHECKLIST_HIDDEN_KEY) }}>{t('Hide checklist')}</button>
      </header>
      <ol className="pg-check">
        {steps.map((step, index) => <li key={step.title} className={`pg-check__item${step.done ? ' is-done' : ''}`}>
          <span className="pg-check__n">{step.done ? '✓' : index + 1}</span>
          <div className="ws-min0 pg-grow">
            <p className="pg-check__title">{step.title}</p>
            {!step.done && <p className="pg-check__text">{step.text}</p>}
          </div>
          {!step.done && <Link to={step.to} className="pg-btn-brand ws-btn ws-btn--sm">{step.cta}</Link>}
        </li>)}
      </ol>
    </section>}

    {!feedbackHidden && ordered.length > 0 && <section className="ws-panel pg-stack-gap fb-card" aria-labelledby="fb-t">
      <h2 id="fb-t" className="ws-panel__title pg-title-lg">{t("Tell us what's working.")}</h2>
      <p className="ws-panel__aside">{t('A few quick questions, about 2 minutes. Honest answers help most.')}</p>
      <div className="pg-row pg-mt-sm">
        <Link to="/settings?section=feedback" className="pg-btn-brand ws-btn ws-btn--sm">{t('Answer the questions')}</Link>
        <button type="button" className="ws-btn ws-btn--ghost ws-btn--sm" onClick={() => { setFeedbackHidden(true); write(FEEDBACK_HIDDEN_KEY) }}>{t('Not now')}</button>
      </div>
    </section>}

    <div className="pg-home-grid pg-stack-gap">
      <section className="ws-panel" aria-labelledby="set-t">
        {latest ? <>
          <header className="ws-panel__head">
            <div className="ws-panel__title-row ws-min0">
              <h2 id="set-t" className="ws-panel__title pg-ellipsis">{latest.name}</h2>
              <span className="ws-count">{t('{{count}} ready to post', { count: best.length })}</span>
            </div>
            <Link to={clipSetPath(latest.id)} className="pg-link">{t('All {{count}} clips ›', { count: groups.length })}</Link>
          </header>
          <p className="ws-panel__aside pg-mb">{t('Made {{date}}', { date: new Date(latest.created_at).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }) })}</p>
          <div className="pg-mini-grid">
            {groups.slice(0, 4).map(group => {
              const job = workspace ? readyJob(group) : null
              return <div key={group.key} className="pg-mini">
                <div className="pg-mini__frame">
                  {job && <video className="ac-mini-video" preload="metadata" muted src={studioApi.video(latest.id, job)} />}
                  <span className="pg-mini__grade"><b>{fmtDuration(group.duration)}</b></span>
                </div>
                <div className="pg-mini__bar" style={{ width: job ? '100%' : '30%' }} aria-hidden="true" />
                <h3 className="pg-mini__title">{group.title}</h3>
                {job ? <Link to={publishPath(latest.id, job)} onClick={() => write(POSTED_KEY)} className="ws-btn ws-btn--outline ws-btn--sm">{t('Post')}</Link>
                  : <Link to={clipSetPath(latest.id)} className="ws-btn ws-btn--ghost ws-btn--sm">{t('Make file')}</Link>}
              </div>
            })}
          </div>
        </> : <>
          <h2 id="set-t" className="ws-panel__title pg-mb">{t('Your clips')}</h2>
          <p className="ws-empty">{t("Your clips show up here, best first, once you've made some.")}</p>
        </>}
      </section>
      <div className="pg-side-stack">
        <section className="ws-panel" aria-labelledby="next-t">
          <header className="ws-panel__head">
            <h2 id="next-t" className="ws-panel__title">{t('Up next')}</h2>
            <Link to="/posts" className="pg-link">{t('Posts ›')}</Link>
          </header>
          {latest ? <ul className="pg-list"><li>
            <Link to={`/project/${latest.id}/publish/week`} className="pg-ellipsis pg-ink">{t('Plan the week for {{name}}', { name: latest.name })}</Link>
          </li></ul> : <p className="ws-panel__aside">{t('Nothing scheduled.')}</p>}
        </section>
        <section className="ws-panel" aria-labelledby="ch-t">
          <h2 id="ch-t" className="ws-panel__title pg-mb">{t('Channels')}</h2>
          {channels.platforms.length ? <ul className="pg-list">
            {channels.platforms.map(platform => <li key={platform} className="pg-row-between">
              <span className="pg-ink">{platform === 'tiktok' ? 'TikTok' : platform === 'youtube' ? 'YouTube' : platform}</span>
              <span className="ws-panel__aside">{t('Connected')}</span>
            </li>)}
          </ul> : <p className="ws-panel__aside">{t('Connect TikTok or YouTube to post from here.')}{' '}
            <Link to="/settings?section=publish" className="pg-link pg-underline">{t('Connect')}</Link></p>}
        </section>
      </div>
    </div>

    <h2 className="pg-kicker">{t('Brand Assets')}</h2>
    {assetError && <p className="ws-danger-soft" role="alert">{assetError}</p>}
    <div className="pg-assets">
      {([['logo', t('Square Logo'), t('Profile / watermark')], ['banner', t('Wide Banner'), t('YouTube / TikTok cover')]] as const).map(([kind, title, sub]) =>
        <section key={kind} className={`ws-panel pg-asset pg-asset--${kind}`}>
          <div className="pg-asset__img">
            {assets[kind] ? <img src={assetUrl(kind)} alt={title} /> : <span>{'A'}</span>}
          </div>
          <div className="pg-asset__foot">
            <div>
              <p className="pg-ink pg-strong">{title}</p>
              <p className="ws-panel__aside">{sub}</p>
            </div>
            <FilePick accept="image/png,image/jpeg,image/webp,image/gif" onFiles={([file]) => void upload(kind, file)}>
              {assets[kind] ? t('Change') : kind === 'logo' ? t('Add logo') : t('Add banner')}
            </FilePick>
          </div>
        </section>)}
    </div>
  </div>
}
