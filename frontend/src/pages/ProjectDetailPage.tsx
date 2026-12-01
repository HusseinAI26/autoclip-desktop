import { trackExperience } from '../analytics/experience'
import { workflow } from '../analytics/observer'
import { t } from '../i18n'
import { useTranslation } from 'react-i18next'
import React, { useState, useEffect, useRef } from 'react'
import { useParams, useNavigate, Navigate } from 'react-router-dom'
import { Modal } from '../features/workspace/refui'
import { message } from 'antd'
import dayjs from 'dayjs'
import { useProjectStore, Collection } from '../store/useProjectStore'
import { projectApi, speechApi } from '../services/api'
import { formatTime } from '../features/studio/GenerationTiming'
import type { ImportOptions } from '../features/studio/types'
import StudioResults from '../features/studio/StudioResults'
import { needsImportConfirmation } from '../features/studio/importRouting'
import { studioApi, errorText } from '../features/studio/api'
import LlmKeyFailureEmpty from '../components/LlmKeyFailureEmpty'
import { classifyLlmKeyFailure, llmFailureText } from '../utils/llmFailure'
import { classifyTimelineEmpty } from '../utils/timelineFailure'
import SubtitleFailureEmpty from '../components/SubtitleFailureEmpty'
import { classifySubtitleFailure, type SubtitleFailureKind } from '../utils/subtitleFailure'
import { failureAction, isTranscriptionInstall } from '../features/studio/failureAction'
import ClipCard from '../components/ClipCard'
import CollectionCard from '../components/CollectionCard'
import CollectionPreviewModal from '../components/CollectionPreviewModal'
import CreateCollectionModal from '../components/CreateCollectionModal'
import { useCollectionVideoDownload } from '../hooks/useCollectionVideoDownload'
import { ProjectTaskManager } from '../components/ProjectTaskManager'
import FeedbackDialog from '../components/FeedbackDialog'
import { Btn, Icon, parseTimecode, fmtDuration } from '../ui'
import { openExternalLink } from '../utils/externalLinks'
import { flagAssigned } from '../analytics/flags'
import { trackLegacyEntry } from '../analytics/studio'

const ProjectDetailPage: React.FC = () => {
  useTranslation()
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const {
    currentProject,
    setCurrentProject,
    upsertProject,
    updateCollection,
    addCollection,
    deleteCollection,
    removeClipFromCollection,
    reorderCollectionClips,
    addClipToCollection
  } = useProjectStore()

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const loadVersion = useRef(0)
  const exampleView = useRef('')
  const exampleVisible = !loading && !error && currentProject?.id === id && !!(currentProject?.settings?.example || currentProject?.processing_config?.example)
  useEffect(() => {
    if (!exampleVisible || !id) { exampleView.current = ''; return }
    if (exampleView.current === id) return
    exampleView.current = id
    trackExperience('example_project_viewed', { ...workflow.context(id), material_origin: 'sample' })
  }, [exampleVisible, id])
  const [statusLoading, setStatusLoading] = useState(false)
  const [showCreateCollection, setShowCreateCollection] = useState(false)
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [showCollectionDetail, setShowCollectionDetail] = useState(false)
  const [selectedCollection, setSelectedCollection] = useState<Collection | null>(null)
  const { generateAndDownloadCollectionVideo } = useCollectionVideoDownload()

  useEffect(() => {
    if (!id) return
    loadProject()
    loadProcessingStatus()
    return () => { loadVersion.current += 1 }
  }, [id])

  const timelineEmpty = classifyTimelineEmpty(currentProject?.error_message, currentProject?.error_code)
  const subtitleKind = timelineEmpty
    ? null
    : classifySubtitleFailure(currentProject?.error_message, currentProject?.error_code)
  const [refinedSubtitle, setRefinedSubtitle] = useState<{ id?: string; kind: SubtitleFailureKind } | null>(null)
  useEffect(() => {
    // 1.3.2 只留下一句「本地转写没有生成结果」。升级后按这台机器现在的 Whisper 状态说清楚下一步。
    if (subtitleKind !== 'subtitle_unknown' || !currentProject?.id) return
    const projectId = currentProject.id
    let cancelled = false
    speechApi.getRuntimeStatus()
      .then((rt) => {
        if (cancelled) return
        const kind: SubtitleFailureKind | null = rt.status === 'error'
          ? 'whisper_install_failed'
          : rt.status === 'installed'
            ? 'transcription_empty'
            : rt.status === 'not_installed'
              ? 'whisper_not_installed'
              : null
        if (kind) setRefinedSubtitle({ id: projectId, kind })
      })
      .catch(() => { /* 问不到状态时保留通用说明 */ })
    return () => { cancelled = true }
  }, [subtitleKind, currentProject?.id])
  const refinedKind = refinedSubtitle && refinedSubtitle.id === currentProject?.id ? refinedSubtitle.kind : null
  const shownSubtitleKind = subtitleKind === 'subtitle_unknown'
    ? (refinedKind || subtitleKind)
    : subtitleKind

  const loadProject = async () => {
    if (!id) return
    const version = ++loadVersion.current
    setError('')
    if (currentProject?.id !== id) setLoading(true)
    try {
      const project = await projectApi.getProject(id)
      if (version !== loadVersion.current) return
      if (project.status === 'completed') {
        try {
          const [clips, collections] = await Promise.all([
            projectApi.getClips(id),
            projectApi.getCollections(id)
          ])
          if (version !== loadVersion.current) return
          const projectWithData = { ...project, clips: clips || [], collections: collections || [] }
          setCurrentProject(projectWithData)
          // 同步更新项目列表，避免页面与列表状态漂移
          upsertProject(projectWithData)
        } catch (err) {
          if (version !== loadVersion.current) return
          console.error('Failed to load clips/collections:', err)
          setCurrentProject(project)
        }
      } else {
        setCurrentProject(project)
      }
    } catch (err) {
      if (version !== loadVersion.current) return
      setError(errorText(err))
    } finally {
      if (version === loadVersion.current) setLoading(false)
    }
  }

  const loadProcessingStatus = async () => {
    if (!id) return
    setStatusLoading(true)
    try {
      await projectApi.getProcessingStatus(id)
    } catch (err) {
      console.error('Failed to load processing status:', err)
    } finally {
      setStatusLoading(false)
    }
  }

  const handleStartProcessing = async () => {
    if (!id) return
    try {
      await projectApi.startProcessing(id)
      message.success(t("Start processing"))
      loadProcessingStatus()
    } catch (err) {
      console.error('Failed to start processing:', err)
      message.error(t("Could not start processing"))
    }
  }

  const handleRetryProcessing = async () => {
    if (!id) return
    setStatusLoading(true)
    try {
      await projectApi.retryProcessing(id)
      message.success(t("Processing restarted"))
      loadProcessingStatus()
      await loadProject()
    } catch (err) {
      console.error('Failed to retry processing:', err)
      message.error(t("Retry failed. Try again later."))
    } finally {
      setStatusLoading(false)
    }
  }

  const handleCreateCollection = async (title: string, summary: string, clipIds: string[]) => {
    if (!id) return
    try {
      await addCollection(id, {
        id: `collection_${Date.now()}`,
        collection_title: title,
        collection_summary: summary,
        clip_ids: clipIds,
        collection_type: 'manual',
        created_at: new Date().toISOString()
      })
      setShowCreateCollection(false)
      message.success(t("Collection created"))
    } catch (err) {
      console.error('Failed to create collection:', err)
      message.error(t("Could not create collection"))
    }
  }

  const handleViewCollection = (collection: Collection) => {
    setSelectedCollection(collection)
    setShowCollectionDetail(true)
  }

  const handleRemoveClipFromCollection = async (collectionId: string, clipId: string): Promise<void> => {
    if (!id) return
    try {
      await removeClipFromCollection(id, collectionId, clipId)
      message.success(t("Clip removed from collection"))
    } catch (err) {
      console.error('Failed to remove clip from collection:', err)
      message.error(t("Could not remove clip"))
    }
  }

  const handleDeleteCollection = async (collectionId: string) => {
    if (!id) return
    try {
      await deleteCollection(id, collectionId)
      setShowCollectionDetail(false)
      setSelectedCollection(null)
      message.success(t("Collection deleted"))
    } catch (err) {
      console.error('Failed to delete collection:', err)
      message.error(t("Could not delete collection"))
    }
  }

  const handleReorderCollectionClips = async (collectionId: string, newClipIds: string[]): Promise<void> => {
    if (!id) return
    try {
      await reorderCollectionClips(id, collectionId, newClipIds)
      message.success(t("Collection order updated"))
    } catch (err) {
      console.error('Failed to reorder collection clips:', err)
      message.error(t("Could not update collection order"))
    }
  }

  const handleAddClipToCollection = async (collectionId: string, clipIds: string[]): Promise<void> => {
    if (!id) return
    try {
      await addClipToCollection(id, collectionId, clipIds)
      message.success(t("Clip added to collection"))
    } catch (err) {
      console.error('Failed to add clip to collection:', err)
      message.error(t("Could not add clip"))
    }
  }

  const createDraft = async (clipIds: string[], title: string) => {
    try {
      const draft = await studioApi.create(id!, clipIds, title, true)
      navigate(`/project/${id}/studio/${draft.id}`)
    } catch (e) { message.error(errorText(e)) }
  }

  const getSortedClips = () => {
    if (!currentProject?.clips) return []
    const clips = [...currentProject.clips]
    return clips.sort((a, b) => b.final_score - a.final_score)
  }

  if (loading) {
    return (
      <div className="ac-page" style={{ display: 'flex', justifyContent: 'center', paddingTop: 120 }}>
        <span className="ac-btn ac-btn--text" style={{ color: 'var(--ac-muted)' }}><span className="spin" />{t("Loading")}</span>
      </div>
    )
  }

  if (error || !currentProject || currentProject.id !== id) {
    return (
      <div className="ac-page">
        <div className="ac-empty">
          <b>{t("Loading failed")}</b>
          {error || t("Project not found")}
          <div style={{ marginTop: 16 }}>
            <Btn size="sm" onClick={() => navigate('/clips')}>{t("Back to home")}</Btn>
          </div>
        </div>
      </div>
    )
  }

  if (needsImportConfirmation(currentProject)) return <Navigate to={`/import/${id}`} replace />

  const clips = currentProject.clips || []
  const collections = currentProject.collections || []
  const totalClipSec = clips.reduce((s, c) => s + Math.max(0, parseTimecode(c.end_time) - parseTimecode(c.start_time)), 0)
  const sortedCollections = [...collections].sort((a, b) => {
    const ta = a.created_at ? new Date(a.created_at).getTime() : 0
    const tb = b.created_at ? new Date(b.created_at).getTime() : 0
    return tb - ta
  })
  const generationSettings: ImportOptions | undefined = currentProject.processing_config?.smart_import ?? currentProject.settings?.smart_import
  const savedOptions = generationSettings?.generation_options
  const savedWindow = generationSettings?.source_window
  const isExample = !!(currentProject.settings?.example || currentProject.processing_config?.example)
  const sourceHost = (() => { try { return currentProject.source_url ? new URL(currentProject.source_url).hostname.replace(/^www\./, '') : '' } catch { return '' } })()
  const isVisual = !!currentProject.settings?.smart_import || !!currentProject.processing_config?.smart_import || ['highlight', 'promo'].includes(currentProject.settings?.creative?.goal || currentProject.processing_config?.creative?.goal)
  const isCompleted = currentProject.status === 'completed'
  const isFailed = currentProject.status === 'failed' || (currentProject.status as string) === 'error'
  const llmKeyFailure = !timelineEmpty && classifyLlmKeyFailure(currentProject.error_message, currentProject.error_code)
  const failureUpstream = currentProject.upstream_error_type || currentProject.processing_config?.upstream_error_type || currentProject.settings?.upstream_error_type
  const recoveryAction = failureAction(currentProject.error_code, typeof failureUpstream === 'string' ? failureUpstream : null)
  const installTranscription = isTranscriptionInstall(recoveryAction) ? recoveryAction : null
  const bodyOwnsInstall = shownSubtitleKind === 'whisper_not_installed' || shownSubtitleKind === 'whisper_install_failed'
  const failureContext = {
    source: 'failure' as const,
    project_id: currentProject.id,
    error_message: currentProject.error_message || undefined,
    error_code: currentProject.error_code || undefined,
  }

  return (
    <div className="ws-page ac-page ac-set-page">
      {isVisual ? <>
        {/* Reference SetDetail head (app-zophous-ai ClipsPage.jsx): All sets · kicker · title · sentence · actions */}
        <button type="button" onClick={() => navigate('/clips')} className="ws-back">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m15 6-6 6 6 6" /></svg>
          {t('All sets')}
        </button>
        <div className="ws-detail__head">
          <div className="ws-min0">
            {isExample && <p className="ws-detail__kicker">{t('Example set')}</p>}
            <h1 className="ws-h1 cl-h1">{currentProject.name}</h1>
            <p className="ws-sub">{isCompleted ? t('Each clip has a button per platform: make the file, then download or post it.') : isFailed ? t("This set couldn't be made. Try again below.") : t('Each clip appears here as soon as it’s ready.')}</p>
          </div>
          <div className="ws-detail__actions">
            {isExample ? <button type="button" className="ws-btn ws-btn--fill" onClick={() => navigate('/clips?newClip=1')}>{t('Make one like this')}</button> : <>
              <button type="button" className="ws-btn ws-btn--outline" onClick={() => navigate('/brand')}>{t('Banner')}</button>
              <button type="button" className="ws-btn ws-btn--ghost cl-danger" onClick={() => setConfirmDelete(true)}>{t('Delete')}</button>
              <button type="button" className="ws-btn ws-btn--outline" disabled={currentProject.status === 'processing' || currentProject.status === 'pending'} onClick={() => window.dispatchEvent(new CustomEvent('ac:download-all', { detail: { projectId: currentProject.id } }))}>{t('Download all')}</button>
              <button type="button" className="ws-btn ws-btn--fill" disabled={currentProject.status === 'processing' || currentProject.status === 'pending'} onClick={() => navigate(`/project/${currentProject.id}/publish/week`)}>{t('Schedule all')}</button>
            </>}
          </div>
        </div>
        {isFailed && <div className="ws-detail__actions pg-mb">
          <button type="button" className="ws-btn" onClick={() => setFeedbackOpen(true)}>{t("Report a problem")}</button>
          {installTranscription && !bodyOwnsInstall && <button type="button" className="ws-btn ws-btn--fill" onClick={() => navigate(installTranscription.destination)}>{t(installTranscription.label)}</button>}
        </div>}
      </> :       <header>
        <button className="ac-back" onClick={() => navigate('/clips')}>
          <Icon.Back />{t('Clips')}</button>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 24 }}>
          <div style={{ minWidth: 0 }}>
            <h1 className="ws-h1 ac-title">{currentProject.name}</h1>
            <div className="ac-meta">
              {isVisual ? <span>{t("Smart production")}</span> : isCompleted ? (
                <>
                  <span>{t("Clips: {{count}}", { count: clips.length })}</span>
                  <span className="dot" />
                  <span>{t("Collections: {{count}}", { count: collections.length })}</span>
                  {totalClipSec > 0 && (
                    <>
                      <span className="dot" />
                      <span>{t("Total")} <span className="ac-mono">{fmtDuration(totalClipSec)}</span></span>
                    </>
                  )}
                </>
              ) : (
                <span>{currentProject.status === 'pending' ? t("Awaiting processing") : isFailed ? t("Processing failed") : t("Processing")}</span>
              )}
              {currentProject.created_at && (
                <>
                  <span className="dot" />
                  <span>{dayjs(currentProject.created_at).fromNow()}</span>
                </>
              )}
              {sourceHost && (
                <>
                  <span className="dot" />
                  <a className="ac-link" href={currentProject.source_url} onClick={e => { e.preventDefault(); openExternalLink(currentProject.source_url!) }}>
                    {t("Source")} {sourceHost} ↗
                  </a>
                </>
              )}
              {isExample && (
                <>
                  <span className="dot" />
                  <span>{t("Example project · source keeps only the three passages")}</span>
                </>
              )}
            </div>
          </div>
          {isCompleted && clips.length > 0 && (
            <Btn onClick={() => navigate(`/project/${currentProject.id}/publish`)}>{t("Publish")}</Btn>
          )}
          {!isVisual && currentProject.status === 'pending' && (
            <Btn variant="cta" onClick={() => { trackLegacyEntry({ legacy_action: 'start_processing' }, flagAssigned('hide_legacy_entrypoints')); void handleStartProcessing() }} loading={statusLoading}>{t("Start processing")}</Btn>
          )}
          {!isVisual && isFailed && (
            <div style={{ display: 'flex', gap: 8, flex: '0 0 auto', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
              <Btn onClick={() => setFeedbackOpen(true)}>{t("Report a problem")}</Btn>
              {installTranscription && !bodyOwnsInstall && <Btn variant="cta" onClick={() => navigate(installTranscription.destination)}>{t(installTranscription.label)}</Btn>}
              <Btn variant={llmKeyFailure || shownSubtitleKind || installTranscription ? undefined : 'cta'} onClick={handleRetryProcessing} loading={statusLoading}>{t("Retry")}</Btn>
            </div>
          )}
        </div>
      </header>}

      {savedOptions && <details className="studio-details">
        <summary>{t('Saved generation settings')}</summary>
        <dl>
          <dt>{t('CLIP TYPE')}</dt><dd>{t({ default: 'Default clips', auto: 'Auto Detection', speaker: 'Speaker Detection', gaming: 'Gaming', stream: 'Stream', commentary: 'Commentary (floating cam)' }[savedOptions.clip_type] || 'Default clips')}</dd>
          {savedWindow?.end != null && <><dt>{t('Selected time window')}</dt><dd>{formatTime(savedWindow.start ?? 0)} – {formatTime(savedWindow.end)}</dd></>}
          {savedOptions.clip_type === 'stream' && <><dt>{t('Camera height')}</dt><dd>{Math.round((savedOptions.stream_camera_share ?? .46) * 100)}%</dd>
            {savedOptions.stream_gameplay_region && <><dt>{t('Manual gameplay crop (%)')}</dt><dd>{savedOptions.stream_gameplay_region.map(value => Math.round(value * 1000) / 10).join(' / ')}</dd></>}
            {savedOptions.stream_camera_region && <><dt>{t('Manual camera crop (%)')}</dt><dd>{savedOptions.stream_camera_region.map(value => Math.round(value * 1000) / 10).join(' / ')}</dd></>}
          </>}
          {savedOptions.parts_mode && <><dt>{t('Part duration (seconds)')}</dt><dd>{savedOptions.part_duration}</dd>
            {savedOptions.part_boundaries != null && <><dt>{t('Edited parts')}</dt><dd>{savedOptions.part_boundaries.length + 1}</dd></>}
          </>}
        </dl>
      </details>}

      {isCompleted || isVisual ? (
        <StudioResults key={currentProject.id} project={currentProject} onCreateCollection={() => setShowCreateCollection(true)} onReload={loadProject}>
          {sortedCollections.map(collection => <CollectionCard key={collection.id} collection={collection} clips={clips}
            onView={handleViewCollection}
            onEdit={() => createDraft(collection.clip_ids, collection.collection_title)}
            onUpdate={(collectionId, updates) => updateCollection(currentProject.id, collectionId, updates)}
            onGenerateVideo={async collectionId => { const c = collections.find(x => x.id === collectionId); if(c) await generateAndDownloadCollectionVideo(currentProject.id, collectionId, c.collection_title) }}
            onDelete={handleDeleteCollection} />)}
          {getSortedClips().map(clip => <ClipCard key={clip.id} clip={clip} projectId={currentProject.id}
            onEdit={() => createDraft([clip.id], clip.generated_title || clip.title || t("New video"))}
            videoUrl={projectApi.getClipVideoUrl(currentProject.id, clip.id, clip.title || clip.generated_title)}
            onDownload={clipId => projectApi.downloadVideo(currentProject.id, clipId)}
            onClipUpdate={(clipId, updates) => setCurrentProject({...currentProject, clips: clips.map(c => c.id === clipId ? {...c, ...updates} : c)})} />)}
        </StudioResults>
      ) : isFailed && shownSubtitleKind ? (
        <SubtitleFailureEmpty
          kind={shownSubtitleKind}
          errorMessage={currentProject.error_message}
          onOpenSettings={() => navigate('/settings?section=speech')}
        />
      ) : isFailed && llmKeyFailure ? (
        <LlmKeyFailureEmpty
          errorMessage={currentProject.error_message}
          onOpenSettings={() => navigate('/settings?section=model')}
        />
      ) : isFailed ? (
        <div className="ac-empty" style={{ marginTop: 32 }}>
          <b>{t("Processing was unsuccessful")}</b>
          {currentProject.error_message ? (
            <span className="ac-mono" style={{ display: 'block', marginTop: 6, color: 'var(--ac-muted)', wordBreak: 'break-word' }}>
              {t(llmFailureText(currentProject.error_message, currentProject.error_code, failureUpstream))}
            </span>
          ) : (
            t("Retry, or report a recurring problem. Error and runtime details will be attached.")
          )}
        </div>
      ) : (
        <div style={{ marginTop: 32 }}>
          <ProjectTaskManager projectId={currentProject.id} projectName={currentProject.name} />
          <div className="ac-empty" style={{ marginTop: 24 }}>
            <b>{t("Still processing")}</b>{t("Clips and collections will appear here when ready.")}</div>
        </div>
      )}

      {confirmDelete && <Modal title={t('Delete clip set')} onClose={() => !deleting && setConfirmDelete(false)} foot={<>
        <button type="button" className="ws-btn ws-btn--ghost" disabled={deleting} onClick={() => setConfirmDelete(false)}>{t('Cancel')}</button>
        <button type="button" className="ws-btn ws-btn--danger" disabled={deleting} onClick={async () => {
          setDeleting(true)
          try { await projectApi.deleteProject(currentProject.id); navigate('/clips') } catch { message.error(t("Could not delete project")) } finally { setDeleting(false) }
        }}>{t('Delete')}</button>
      </>}>
        <p className="ws-panel__aside">{t('“{{title}}” and its clips are deleted from this computer. This can’t be undone.', { title: currentProject.name })}</p>
      </Modal>}
      <FeedbackDialog open={feedbackOpen} onClose={() => setFeedbackOpen(false)} context={failureContext} />

      <CreateCollectionModal
        visible={showCreateCollection}
        clips={clips}
        onCancel={() => setShowCreateCollection(false)}
        onCreate={handleCreateCollection}
      />

      <CollectionPreviewModal
        visible={showCollectionDetail}
        collection={selectedCollection}
        clips={clips}
        projectId={currentProject.id}
        onClose={() => {
          setShowCollectionDetail(false)
          setSelectedCollection(null)
        }}
        onUpdateCollection={(collectionId, updates) => updateCollection(currentProject.id, collectionId, updates)}
        onRemoveClip={handleRemoveClipFromCollection}
        onReorderClips={handleReorderCollectionClips}
        onDelete={handleDeleteCollection}
        onAddClip={handleAddClipToCollection}
      />
    </div>
  )
}

export default ProjectDetailPage
