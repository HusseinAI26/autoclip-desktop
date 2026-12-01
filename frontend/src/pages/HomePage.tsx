import { t } from '../i18n'
import { useTranslation } from 'react-i18next'
import { useState, useEffect } from 'react'
import { Select, Input, message } from 'antd'
import { useLocation, useNavigate } from 'react-router-dom'
import ProjectCard from '../components/ProjectCard'
import CreativeImport, { type WizardRequest } from '../features/studio/GenerateClipsEntry'
import { clipSetPath } from '../features/workspace/sections'
import FirstRunSetup from '../features/settings/FirstRunSetup'


import { projectApi } from '../services/api'
import { openExample as startExampleProject } from '../features/studio/openExample'
import { modelSettingsApi, type ModelSettings } from '../features/settings/modelSettingsApi'
import { forSave } from '../features/settings/modelSettingsLogic'
import { syncFollowingCover } from '../features/settings/modelDefaults'
import { recommendTimelineReplacement } from '../features/settings/timelineReplacement'
import { analysisProviderId, listSwitchModelOptions, usableConnectionCount } from '../features/studio/switchModelOptions'
import { studioApi } from '../features/studio/api'
import { Btn } from '../ui'
import { useSimpleProgressStore } from '../stores/useSimpleProgressStore'
import { Project, useProjectStore } from '../store/useProjectStore'
import { useProjectPolling } from '../hooks/useProjectPolling'
import { errorText } from '../features/studio/api'
import './home-library.css'
import { apiConfigManager } from '../utils/apiConfig'

const { Option } = Select

/** Stable identity for useProjectPolling restart binding (avoids resubscribe churn). */
function subscribeBackendRestart(onRestart: () => void) {
  return apiConfigManager.addListener(config => {
    if (config.isReady) onRestart()
  })
}

const HOWTO_KEY = 'autoclip.clips.howtoHidden'

export default function HomePage({ library = false, publishing = false }: { library?: boolean; publishing?: boolean }) {
  useTranslation()
  const navigate = useNavigate()
  const { projects, setProjects, deleteProject, loading, setLoading } = useProjectStore()
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState('newest')
  const [loadError, setLoadError] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [statusFilter, setStatusFilter] = useState<string>('all')
  // null until the model document has loaded; true blocks import until the first AI service is saved.
  const [setupNeeded, setSetupNeeded] = useState<boolean | null>(null)
  const [setupRequest, setSetupRequest] = useState(0)
  const [exampleBusy, setExampleBusy] = useState(false)
  const [aiSettings, setAiSettings] = useState<ModelSettings | null>(null)

  // 使用项目轮询Hook
  const { refreshNow } = useProjectPolling({
    onProjectsUpdate: (updatedProjects) => {
      setProjects(updatedProjects || [])
      setLoaded(true)
      setLoadError('')
    },
    onError: error => setLoadError(t(errorText(error))),
    enabled: true,
    interval: 30000, // 30秒轮询一次，减少频繁请求
    // Mirror studio useWorkspace (#502): shell backend-started → refresh list now.
    // Module fn keeps the subscribe identity stable across HomePage re-renders.
    subscribeRestart: subscribeBackendRestart,
  })

  // 全局保险：当没有运行中的项目时，强制停止进度轮询并清空缓存
  useEffect(() => {
    const hasActive = projects.some(p => p.status === 'processing' || p.status === 'pending')
    if (!hasActive) {
      try {
        const { stopPolling, clearAllProgress } = useSimpleProgressStore.getState()
        stopPolling()
        clearAllProgress()
        console.log('无运行项目，已全局停止进度轮询并清空进度缓存')
      } catch (e) {
        console.warn('停止全局进度轮询时出现问题:', e)
      }
    }
  }, [projects])

  const loadProjects = async () => {
    setLoading(true)
    try {
      await refreshNow()
    } catch (error) {
      setLoadError(t(errorText(error)))
    } finally {
      setLoading(false)
    }
  }

  const handleDeleteProject = async (id: string) => {
    try {
      await projectApi.deleteProject(id)
      deleteProject(id)
      message.success(t("Project deleted"))
    } catch (error) {
      message.error(t("Could not delete project"))
      console.error('Delete project error:', error)
    }
  }

  // 由 ProjectCard 在「用户手动点重试」且重试请求已成功后调用。
  // ProjectCard.handleRetry 已经发过 start/retryProcessing 请求，这里只负责
  // 提示 + 刷新列表，绝不能再发一次重试请求（会和卡片自身的请求叠加，并制造
  // loadProjects→重挂载→自动启动 的循环）。
  useEffect(() => {
    let live = true
    modelSettingsApi.get().then(value => { if (live) setAiSettings(value) }).catch(() => { if (live) setAiSettings(null) })
    return () => { live = false }
  }, [])

  const replacement = recommendTimelineReplacement(aiSettings)

  const switchOptions = listSwitchModelOptions(aiSettings, {
    connectionId: aiSettings?.analysis?.connection_id,
    model: aiSettings?.analysis?.model,
  })

  /** X2: accept the dialog's connectionId/model; fall back to timeline replacement only when omitted. */
  const handleSwitchModelAndRetry = async (
    projectId: string,
    choice?: { connectionId: string; model: string },
  ) => {
    const nextModel = choice || recommendTimelineReplacement(aiSettings)
    const project = projects.find(item => item.id === projectId)
    if (!aiSettings || !nextModel || !project) {
      message.error(t("Retry failed. Try again later."))
      return
    }
    const managed = !!(project.settings?.smart_import || project.processing_config?.smart_import)
      || ['highlight', 'promo'].includes(project.settings?.creative?.goal || project.processing_config?.creative?.goal)
    try {
      const saved = await modelSettingsApi.save(forSave(syncFollowingCover(aiSettings, {
        ...aiSettings,
        analysis: {
          connection_id: nextModel.connectionId,
          model: nextModel.model,
          capability: aiSettings.analysis?.capability || 'auto',
          model_source: 'user',
        },
      })))
      setAiSettings(saved)
      if (managed) await studioApi.retry(projectId, { retry_kind: 'switch_model' })
      else await projectApi.retryProcessing(projectId)
      message.success(t("Retry started"))
      await loadProjects()
    } catch (error) {
      message.error(t("Retry failed. Try again later."))
      console.error('Switch model and retry error:', error)
    }
  }

  const handleRetryProject = async () => {
    message.success(t("Retry started"))
    try {
      await loadProjects()
    } catch (error) {
      console.error('Refresh after retry error:', error)
    }
  }

  const openExample = async () => {
    setExampleBusy(true)
    try {
      await startExampleProject(navigate)
      void loadProjects().catch(() => undefined)
    } catch (error) {
      message.error(t("The example project is unavailable right now"))
      console.error('Example project error:', error)
    } finally {
      setExampleBusy(false)
    }
  }

  const handleProjectCardClick = (project: Project) => {
    // 导入中状态的项目不能点击进入详情页
    if (project.status === 'pending' && !project.settings?.smart_import && !project.processing_config?.smart_import) {
      message.warning(t("Importing project. Please wait before opening details."))
      return
    }
    
    // 其他状态可以正常进入详情页
    navigate(publishing ? `/project/${project.id}/publish` : clipSetPath(project.id))
  }

  const pendingImports = projects.filter(p => p.settings?.import_staging || p.processing_config?.import_staging)
  const search = query.trim().toLocaleLowerCase()
  const filteredProjects = (projects || [])
    .filter(p => !p.settings?.import_staging && !p.processing_config?.import_staging)
    .filter(project => {
      const matchesStatus = !library || !statusFilter || statusFilter === 'all' || project.status === statusFilter || (statusFilter === 'error' && project.status === 'failed')
      return matchesStatus && (!library || !search || [project.name, project.source_url]
        .some(value => value?.toLocaleLowerCase().includes(search)))
    })
    .sort((a, b) => {
      // 按创建时间倒序排列，最新的在前面
      const newestFirst = Date.parse(b.created_at) - Date.parse(a.created_at)
      if (library && sort === 'name') return a.name.localeCompare(b.name) || newestFirst
      return library && sort === 'oldest' ? -newestFirst : newestFirst
    })

  const visibleProjects = library ? filteredProjects : filteredProjects.slice(0, 6)

  // /clips?newClip=1[&url=…][&upload=1] (top bar, Home, Studio) opens the wizard once, then the query is cleared.
  const location = useLocation()
  const [wizardRequest, setWizardRequest] = useState<WizardRequest | null>(null)
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    if (publishing || params.get('newClip') !== '1') return
    setWizardRequest({ key: `${Date.now()}`, url: params.get('url') || '', upload: params.get('upload') === '1' })
    params.delete('newClip'); params.delete('url'); params.delete('upload')
    navigate({ pathname: location.pathname, search: params.toString() ? `?${params}` : '' }, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.search, publishing])
  useEffect(() => { if (publishing) { try { localStorage.setItem('autoclip.posts.visited', '1') } catch { /* private mode */ } } }, [publishing])
  const [howtoHidden, setHowtoHidden] = useState(() => { try { return localStorage.getItem(HOWTO_KEY) === '1' } catch { return false } })
  const hideHowto = () => { setHowtoHidden(true); try { localStorage.setItem(HOWTO_KEY, '1') } catch { /* private mode */ } }
  const listTitle = t(publishing ? 'Choose a project to view its posts' : 'Your sets')

  // Reference layout (app-zophous-ai ClipsPage / PostsPage): page head, how-it-works, sets panel.
  return (
    <div className="ws-page ac-clips-page">
      <div className="ws-head">
        <div className="ws-min0">
          <h1 className="ws-h1">{publishing ? t('Posts') : t('Clips')}</h1>
          <p className="ws-sub ws-sub--wide">{publishing ? t('Pick a project to publish its clips or plan the week.') : t('Paste a link to a long video or stream and get graded clips back.')}</p>
          {!publishing && <div className="pg-row pg-mt-sm">
            <span className="ws-dim">{t('Runs on this computer')}</span>
            <button type="button" className="ws-btn ws-btn--fill" onClick={() => setWizardRequest({ key: `${Date.now()}` })}>{t('Generate clips')}</button>
          </div>}
        </div>
      </div>
      {!publishing && <FirstRunSetup onStatus={setSetupNeeded} openRequest={setupRequest} />}
      {!publishing && !howtoHidden && <section className="ws-panel pg-stack-gap ac-howto" aria-labelledby="howto-t">
        <header className="ws-panel__head">
          <h2 id="howto-t" className="ws-panel__title">{t('How Clips works')}</h2>
          <button type="button" className="ws-icon-btn" aria-label={t('Close')} onClick={hideHowto}>×</button>
        </header>
        <ol className="ws-panel__aside">
          <li>{t('Paste a link or upload a video.')}</li>
          <li>{t('Pick the part to clip, the clip type and the caption style.')}</li>
          <li>{t('Your clips appear here; each card has a button per platform.')}</li>
          <li>{t('Open a clip in Studio to edit it, or download it for each platform.')}</li>
        </ol>
        <p className="ws-panel__aside ac-howto__tip"><b>{t('Tip:')}</b> {t('Parts mode splits long videos into equal chapters.')}</p>
        <div className="pg-row pg-mt-sm"><button type="button" className="ws-btn ws-btn--sm pg-btn-brand" onClick={hideHowto}>{t('Got it')}</button></div>
      </section>}
      {!publishing && <CreativeImport showTrigger={false} openRequest={wizardRequest} onImported={loadProjects} blocked={setupNeeded === true} onBlocked={() => setSetupRequest(n => n + 1)} onExample={() => void openExample()} exampleBusy={exampleBusy} />}
      {!publishing && pendingImports.length > 0 && <section className="ws-panel pg-stack-gap studio-import-resume">
        <h2 className="ws-panel__title">{t("Unfinished imports")}</h2>
        {pendingImports.map(p => <button key={p.id} className="pg-link" onClick={() => navigate(`/import/${p.id}`)}>{p.name} · {t("Continue import confirmation")}</button>)}
      </section>}
      <section className="ws-panel pg-stack-gap" aria-labelledby="sets-t">
        <header className="ws-panel__head">
          <h2 id="sets-t" className="ws-panel__title">{listTitle}</h2>
          <span className="ws-panel__aside">{t('{{count}} projects', { count: filteredProjects.length })}</span>
        </header>
        <div className="ac-library-controls">
          <Input allowClear aria-label={t('Search projects')} placeholder={t('Search projects')} value={query} onChange={event => setQuery(event.target.value)} />
          <Select aria-label={t('Sort projects')} value={sort} onChange={setSort} options={[
            { value: 'newest', label: t('Newest first') },
            { value: 'oldest', label: t('Oldest first') },
            { value: 'name', label: t('Name A–Z') },
          ]} />
          <Select aria-label={t('Project status')} placeholder={t("All statuses")} value={statusFilter} onChange={setStatusFilter}>
            <Option value="all">{t("All statuses")}</Option>
            <Option value="completed">{t("Completed")}</Option>
            <Option value="processing">{t("Processing")}</Option>
            <Option value="error">{t("Processing failed")}</Option>
          </Select>
        </div>
        {loadError && <div className="ac-library-error" role="alert">
          <span>{t('Could not load projects')} · {loadError}</span>
          <Btn size="sm" loading={loading} onClick={() => void loadProjects()}>{t('Retry')}</Btn>
        </div>}
        {(!loaded && loading) ? <p className="ws-empty">{t("Loading projects…")}</p>
          : visibleProjects.length === 0 ? (search || statusFilter !== 'all'
            ? <p className="ws-empty">{t("No matching projects")}</p>
            : <div className="ws-empty">
              <p>{t('No clip sets yet. Press Generate clips and paste a link to a long video or stream.')}</p>
              {!publishing && <div className="pg-row pg-mt-sm"><Btn size="sm" loading={exampleBusy} onClick={() => void openExample()}>{t("Open the example project")}</Btn></div>}
            </div>)
          : <div className="ac-sets-grid">
            {visibleProjects.map((project: Project) => <div key={project.id} className="ac-set">
              <ProjectCard
                project={project}
                onDelete={handleDeleteProject}
                onRetry={() => handleRetryProject()}
                onClick={() => handleProjectCardClick(project)}
                replacement={replacement}
                switchOptions={switchOptions}
                connectionCount={usableConnectionCount(aiSettings)}
                analysisProvider={analysisProviderId(aiSettings)}
                onSwitchAndRetry={handleSwitchModelAndRetry}
              />
            </div>)}
          </div>}
      </section>
    </div>
  )
}
