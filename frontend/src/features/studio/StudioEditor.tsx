import { useTranslation } from 'react-i18next'
import { t } from '../../i18n'
import StudioDownloadLink from './StudioDownloadLink'
import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Btn, Dialog, ProgressLine, Row, fmtDuration } from '../../ui'
import { studioApi, errorText, type SourcePreview } from './api'
import { useWorkspace } from './useWorkspace'
import { frameTimecode } from './PlayerBar'
import { isDesktopDownload, saveLocalFile, saveStudioExport } from './nativeDownload'
import { markOutputTaken } from './overrides'
import { clipSetPath } from '../workspace/sections'
import { EdIcon, TABS, type EdTab } from './editor/EdIcon'
import EdTimeline, { type EdSel } from './editor/EdTimeline'
import EdProps from './editor/EdProps'
import { CardsPane, EffectsPane, StickersPane, TextPane, TransitionsPane } from './editor/EdPanels'
import '../workspace/ref/editor.css'
import './editor/editor-glue.css'
import { useProjectStore } from '../../store/useProjectStore'
import { CropPoint, Draft, Scene, SubtitleCue, languages, draftDuration, draftError, moveScene, splitScene, canSplitScene, applyCandidate, portraitDesign, cropAt, frameModeAt, patchShot, zoomAt, fitSceneAudioKeyframes } from './types'
import { evaluateScalarKeyframes } from './keyframes'
import CandidatePicker from './CandidatePicker'
import TitleArtwork from './TitleArtwork'
import DraftCaptions from './DraftCaptions'
import StudioEditTools from './StudioEditTools'
import { captionFrame, timedWords } from './captionTiming'
import type { GenerationOptions } from './types'
import DraftVariantDialog from './DraftVariantDialog'
import { titlePresets, isArtworkStyle } from './titlePresets'
import DraftSettingsPanel, { type FramingState } from './DraftSettingsPanel'
import { draftExportState } from './draftExportState'
import { savedDraftOverrides } from './overrides'
import { flagAssigned } from '../../analytics/flags'
import { trackAutoChoiceOverridden } from '../../analytics/studio'
import './studio.css'
import { effectiveSubtitles } from './subtitleState'
import { mediaApi, type MediaAsset } from './studioMedia'
import { timelineMap, timelineSeek as timelineSeekAt } from './timelineMap'
import MediaLibraryPanel from './MediaLibraryPanel'
import MediaLayerPreview from './MediaLayerPreview'
import { LayoutPanel, SplitVideo, editorSplit } from './editor/SplitStage'
import { CommentaryStage, useCommentaryPlan } from './editor/CommentaryStage'
import { beatSummary } from './commentaryPlan'
import WipePreview, { wipeAt } from './WipePreview'
import { TextLayerPreview } from './TextLayerPanel'
import { publishTitleOnly } from './clipGroups'
import { lookCss, usesCustomCaptions } from './looks'
import { stickerAsset, stickerLayer } from './stickerImages'
import { remainingMinutes } from './etaModel'

/** Plan 5: "42% · about 1 min left" while the light preview proxy is encoded. */
function proxyProgressText(percent: number, etaSeconds?: number | null): string {
  const minutes = remainingMinutes(etaSeconds)
  const left = minutes === undefined ? '' : minutes === null ? t('Less than a minute left') : t('About {{minutes}} min left', { minutes })
  return [`${percent}%`, left].filter(Boolean).join(' · ')
}

export default function StudioEditor() {
  const { id, draftId } = useParams()
  return <Editor key={`${id}:${draftId}`} projectId={id!} draftId={draftId!} />
}
function Editor({ projectId, draftId }: { projectId: string; draftId: string }) {
  useTranslation()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const variantId = searchParams.get('variant') || undefined
  const projectName = useProjectStore(state => state.currentProject?.id === projectId ? state.currentProject.name :
    state.projects.find(item => item.id === projectId)?.name)
  const { workspace, error: loadError, loading, refresh } = useWorkspace(projectId)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [saved, setSaved] = useState('')
  const [mediaOpen, setMediaOpen] = useState(false)
  const [assets, setAssets] = useState<MediaAsset[]>([])
  const [catalogError, setCatalogError] = useState('')
  const [catalogRevision, setCatalogRevision] = useState(0)
  const [assetVersions, setAssetVersions] = useState<Record<string, number>>({})
  const hasLayers = !!draft?.media_layers?.length
  useEffect(() => {
    if (!mediaOpen && !hasLayers) return
    const controller = new AbortController()
    setCatalogError('')
    void mediaApi.list(projectId, controller.signal).then(items => {
      if (!controller.signal.aborted) setAssets(items)
    }).catch(error => {
      if (!controller.signal.aborted) setCatalogError(errorText(error))
    })
    return () => controller.abort()
  }, [projectId, hasLayers, mediaOpen, catalogRevision])
  const assetFile = (id: string) => mediaApi.file(projectId, id, assetVersions[id])
  const updateAsset = (asset: MediaAsset) => {
    setAssets(items => [...items.filter(item => item.id !== asset.id), asset])
    setAssetVersions(versions => ({ ...versions, [asset.id]: (versions[asset.id] ?? 0) + 1 }))
  }
  const [saveProblem, setSaveProblem] = useState('')
  const [restoreOpen, setRestoreOpen] = useState(false)
  const [previewZoom, setPreviewZoom] = useState('fit')
  // Plan 3: "Exact frame" = this moment rendered by the exporter; looks preview a frame through the export chain.
  const [exact, setExact] = useState<{ url?: string; at: number; error?: string } | null>(null)
  const [lookAt, setLookAt] = useState(0)
  const [previewError, setPreviewError] = useState('')
  const original = useRef<Draft | null>(null)
  const actionInFlight = useRef(false)
  const viewport = useRef<HTMLDivElement>(null)
  const titleDrag = useRef<{ pointer: number; start: number; y: number; height: number } | null>(null)
  const [titleGuide, setTitleGuide] = useState<number | null>(null)
  const [titleLocked, setTitleLocked] = useState(false)
  const captionDrag = useRef<{ id: number; x: number; y: number; width: number; height: number; position: [number, number] } | null>(null)
  const [captionGuide, setCaptionGuide] = useState<[number, number] | null>(null)
  const [captionLocked, setCaptionLocked] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [selected, setSelected] = useState(0)
  const [picker, setPicker] = useState<number | 'append' | null>(null)
  const [sourceDuration, setSourceDuration] = useState<number>()
  const [showVariant, setShowVariant] = useState(false)
  const [showExport, setShowExport] = useState(false)
  const [showRendered, setShowRendered] = useState(false)
  const [playbackError, setPlaybackError] = useState(false)
  const [sourcePreview, setSourcePreview] = useState<SourcePreview>({status: 'idle'})
  const [captionFonts, setCaptionFonts] = useState<import('./CaptionStylePage').CaptionFont[]>([])
  const [timedCues, setTimedCues] = useState<SubtitleCue[]>([])
  const [words, setWords] = useState<SubtitleCue[]>([])
  const [cues, setCues] = useState<SubtitleCue[]>([])
  const [currentTime, setCurrentTime] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [playSequence] = useState(true)
  const [muted, setMuted] = useState(false)
  const [renderedDuration, setRenderedDuration] = useState(0)
  const [framing, setFraming] = useState<FramingState>({ busy: false })
  const [tab, setTab] = useState<EdTab>('Media')
  const [leftW, setLeftW] = useState(300)
  const [sel, setSel] = useState<EdSel>('main')
  const [oneClick, setOneClick] = useState(0)
  const [settingsTab, setSettingsTab] = useState('Project info')
  // "Edit hook" on a clip card opens straight to the hook settings.
  const openPanel = searchParams.get('panel')
  useEffect(() => {
    if (openPanel !== 'hook') return
    setTab('Settings')
    setSettingsTab('Framing & style')
    const timer = window.setTimeout(() => {
      const target = document.querySelector('.studio-hook-settings') as HTMLDetailsElement | null
      if (target) { target.open = true; target.scrollIntoView({ block: 'start', behavior: 'smooth' }) }
    }, 600)
    return () => window.clearTimeout(timer)
  }, [openPanel])
  const [tcEdit, setTcEdit] = useState(false)
  const [srcRatio, setSrcRatio] = useState<number>()
  const [srcSize, setSrcSize] = useState<[number, number]>([1920, 1080])
  const [layoutOpen, setLayoutOpen] = useState(false)
  const after = useRef<'' | 'download' | 'post'>('')
  useEffect(() => {
    const controller = new AbortController()
    studioApi.subtitles(projectId, controller.signal).then(v => { setCues(v.cues); setWords(v.words ?? []); setTimedCues(v.timed ?? []) }).catch(() => { setCues([]); setWords([]); setTimedCues([]) })
    studioApi.framingStatus().then(status => setFraming(f => ({ ...f, status }))).catch(() => undefined)
    return () => controller.abort()
  }, [projectId])
  useEffect(() => {
    if (framing.status?.status !== 'installing') return
    const timer = window.setInterval(() => {
      studioApi.framingStatus().then(status => setFraming(f => ({ ...f, status }))).catch(() => undefined)
    }, 2000)
    return () => window.clearInterval(timer)
  }, [framing.status?.status])
  useEffect(() => {
    if (!['queued', 'running'].includes(sourcePreview.status)) return
    let cancelled = false
    const timer = window.setInterval(() => {
      studioApi.previewStatus(projectId).then(state => {
        if (cancelled) return
        setSourcePreview(state)
        if (state.status === 'completed') setPlaybackError(false)
      }).catch(error => { if (!cancelled) setSourcePreview({status:'failed', error:errorText(error)}) })
    }, 1500)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [projectId, sourcePreview.status])
  // Plan 5: heavy sources (AV1/HEVC, >1080p, >30 fps) get a light 720p proxy on their own.
  useEffect(() => {
    let cancelled = false
    // Optional: an older backend (or a stubbed API) without the status call keeps the original source.
    Promise.resolve().then(() => studioApi.previewStatus(projectId)).then(state => {
      if (cancelled || !state) return
      setSourcePreview(state)
      if (state.status === 'idle' && state.recommended) void preparePreview()
    }).catch(() => undefined)
    return () => { cancelled = true }
   
  }, [projectId])
  const preparePreview = async () => {
    setSourcePreview({status:'queued'})
    try {
      const state = await studioApi.preparePreview(projectId)
      setSourcePreview(state)
      if (state.status === 'completed') setPlaybackError(false)
    } catch(error) { setSourcePreview({status:'failed', error:errorText(error)}) }
  }

  /** Centre every scene's crop window on the speaker; scenes without a face keep their value. */
  const autoFrame = async (target?: Draft, trigger: 'auto' | 'manual' | 'portrait_preset' = 'manual') => {
    const base = target || draft
    if (!base || framing.status?.status !== 'installed' || base.scenes.every(scene => scene.framing_locked)) return
    const requested = new Map(base.scenes.map(scene => [scene.id, scene]))
    setFraming(f => ({ ...f, busy: true, error: undefined }))
    try {
      const result = await studioApi.autoFrame(projectId, base, trigger)
      const found = new Map(result.scenes.filter(s => s.crop_x !== null).map(s => [s.id, s]))
      setDraft(current => current ? { ...current, scenes: current.scenes.map(sc => { const f = found.get(sc.id); const original = requested.get(sc.id); return f && !sc.framing_locked && original?.start === sc.start && original?.end === sc.end ? { ...sc, crop_x: f.crop_x, crop_track: f.crop_track, framing_source: 'auto' as const, framing_adjusted: false } : sc }) } : current)
      setShowRendered(false)
      setFraming(f => ({ ...f, busy: false, result: { framed: found.size, total: result.scenes.length, shots: result.scenes.reduce((n, s) => n + (s.crop_track?.length ?? 0), 0), fit: result.scenes.reduce((n, s) => n + s.fit_shots, 0) } }))
    } catch (e) { setFraming(f => ({ ...f, busy: false, error: t(errorText(e)) })) }
  }
  const installFraming = async () => {
    try { const status = await studioApi.framingInstall(); setFraming(f => ({ ...f, status })) }
    catch (e) { setFraming(f => ({ ...f, error: t(errorText(e)) })) }
  }
  // Once the runtime lands (or the user switches to a cropped layout), frame automatically the first time.
  const cropping = !!draft && (draft.aspect !== 'original' || !!draft.canvas_size) && draft.layout === 'crop'
  useEffect(() => {
    if (!cropping || framing.busy || framing.result || framing.status?.status !== 'installed') return
    if (draft?.scenes.some(s => !s.framing_locked && (s.crop_x != null || s.crop_track?.length))) return
    void autoFrame(undefined, 'auto')
  }, [cropping, framing.status?.status])
  /** Edit only the shot under the playhead; the rest of the scene's track stays as detected. */
  const setShot = (sceneId: string, changes: Partial<CropPoint>) => {
    if (draft) patch({ scenes: draft.scenes.map(sc => sc.id === sceneId ? { ...patchShot(sc, currentTime, changes, draft.crop_x ?? .5), framing_source: sc.framing_source || 'manual', framing_adjusted: true } : sc) })
  }
  const applyPortrait = () => {
    if (!draft) return
    const next = portraitDesign(draft)
    patch(next)
    setFraming(f => ({ ...f, result: undefined }))
    void autoFrame(next, 'portrait_preset')
  }

  const [history, setHistory] = useState<{ past: Draft[]; future: Draft[] }>({ past: [], future: [] })
  const video = useRef<HTMLVideoElement>(null)
  const timelineSeek = useRef<{ sceneId: string; time: number } | null>(null)
  const localKey = `autoclip.studio.${projectId}.${draftId}`
  const dirty = !!draft && JSON.stringify(draft) !== saved
  const artworkStyle = isArtworkStyle(draft?.title_style)
  const scene = draft?.scenes[selected] || draft?.scenes[0]
  // The preview transport runs on the clip's own timeline: 0 = scene start (or rendered clip start).
  useEffect(() => {
    if (video.current) video.current.playbackRate = showRendered ? 1 : scene?.speed ?? 1
  }, [showRendered, scene?.speed])
  const mediaSegments = timelineMap(draft?.scenes ?? [])
  const mediaSegment = mediaSegments[selected] ?? mediaSegments[0]
  const mediaDuration = mediaSegments[mediaSegments.length - 1]?.end ?? 0
  const mediaPlayhead = showRendered ? currentTime : mediaSegment ? Math.min(mediaSegment.mediaEnd,
    mediaSegment.mediaStart + Math.max(0, (currentTime - mediaSegment.scene.start) / (mediaSegment.scene.speed ?? 1))) : 0
  const wipe = draft && !showRendered ? wipeAt(mediaSegments, mediaPlayhead, draft.output_fps ?? 30) : undefined
  const cutOverlay = showRendered ? undefined : mediaSegments.slice(1).map((segment, index) => {
    const previous = mediaSegments[index]
    const type = segment.scene.cut_transition ?? 'black'
    if (type === 'wipe_left' || type === 'wipe_up') return undefined
    const duration = segment.scene.cut_transition_duration ?? 0
    const before = Math.min(duration * (type === 'flash' ? .25 : .5), (previous.end - previous.start) / 2)
    const after = Math.min(duration * (type === 'flash' ? .75 : .5), (segment.end - segment.start) / 2)
    const delta = mediaPlayhead - segment.start
    if (before < 1 / 30 || after < 1 / 30 || delta < -before || delta >= after) return undefined
    return { color: type === 'black' ? 'black' : 'white', opacity: 1 - Math.abs(delta) / (delta < 0 ? before : after) }
  }).find(Boolean)
  const showExactFrame = async () => {
    if (!draft) return
    video.current?.pause()
    const at = mediaPlayhead
    setExact(previous => { if (previous?.url) URL.revokeObjectURL(previous.url); return { at } })
    try {
      const blob = await studioApi.exactFrame(projectId, draft, at)
      setExact({ at, url: URL.createObjectURL(blob) })
    } catch (error) {
      setExact({ at, error: errorText(error) })
    }
  }
  useEffect(() => {
    if (tab === 'Effects') setLookAt(Math.round((scene?.start ?? 0) + Math.min(2, Math.max(0, currentTime - (scene?.start ?? 0)))))
  }, [tab, scene?.id])   
  const togglePlay = () => {
    const player = video.current
    if (!player) return
    if (!player.paused) { player.pause(); return }
    if (!showRendered && scene && player.currentTime >= scene.end) player.currentTime = scene.start
    void player.play().catch(() => setPreviewError(t('Video playback could not start.')))
  }
  const updatePlayhead = () => {
    const player = video.current
    if (!player) return
    if (scene && !showRendered) {
      const next = draft?.scenes[selected + 1]
      if (player.currentTime >= scene.end && !player.paused && playSequence && next) {
        player.currentTime = next.start
        setSelected(selected + 1)
        setCurrentTime(next.start)
        return
      }
      if (player.currentTime > scene.end) player.currentTime = scene.end
      if (player.currentTime >= scene.end && !player.paused) player.pause()
      if (player.currentTime < scene.start - .25) player.currentTime = scene.start
    }
    setCurrentTime(player.currentTime)
  }
  const jobs = workspace.jobs.filter(j => j.draft_id === draftId)
  const exportState = draft ? draftExportState(draft, jobs) : undefined
  const currentJob = !dirty ? exportState?.completed || exportState?.failure : undefined
  const active = jobs.find(j => j.status === 'queued' || j.status === 'running')

  useEffect(() => {
    if (draft) return
    const server = workspace.drafts.find(d => d.id === draftId)
    if (!server) return
    setSaved(JSON.stringify(server))
    original.current = server
    try {
      const originalKey = localKey + '.original'
      const snapshot = JSON.parse(localStorage.getItem(originalKey) || 'null') as Draft | null
      if (snapshot?.id === server.id && !draftError(snapshot)) original.current = snapshot
      else localStorage.setItem(originalKey, JSON.stringify(server))
    } catch { /* The first loaded revision is still available in this session. */ }
    try {
      const cached = JSON.parse(localStorage.getItem(localKey) || 'null') as Draft | null
      if (cached && cached.revision === server.revision && cached.id === server.id && !draftError(cached)) {
        setDraft(cached); setNotice("Local edits restored. Save before exporting."); return
      }
    } catch { /* A damaged local cache must never hide the server draft. */ }
    setDraft(server)
  }, [workspace, draftId, draft])
  useEffect(() => {
    if (!draft) return
    try { if (dirty) localStorage.setItem(localKey, JSON.stringify(draft)); else localStorage.removeItem(localKey) } catch { setNotice("Local recovery is unavailable. Save your draft soon.") }
    const warn = (e: BeforeUnloadEvent) => { if (dirty) { e.preventDefault(); e.returnValue = '' } }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [draft, dirty])
  useEffect(() => {
    if (video.current && scene && !showRendered) {
      const seek = timelineSeek.current
      const time = seek?.sceneId === scene.id ? seek.time : scene.start
      video.current.currentTime = time
      setCurrentTime(time)
      if (!seek || video.current.readyState > 0) timelineSeek.current = null
    }
  }, [scene?.id, scene?.start, showRendered])
  useEffect(() => { if (draft) setMuted(!draft.original_audio) }, [draft?.original_audio])
  useEffect(() => {
    if (!video.current) return
    if (showRendered || !scene) { video.current.volume = 1; return }
    const localTime = Math.max(0, (currentTime - scene.start) / (scene.speed ?? 1) + (scene.gap_before_frames ?? 0) / 30)
    video.current.volume = scene.audio_muted ? 0 : evaluateScalarKeyframes(scene.audio_gain_keyframes ?? [], localTime, scene.audio_gain ?? 1)
  }, [scene?.id, scene?.start, scene?.speed, scene?.gap_before_frames, scene?.audio_gain, scene?.audio_gain_keyframes, scene?.audio_muted, currentTime, showRendered])
  const patch = (changes: Partial<Draft>) => {
    if (!draft) return
    setSaveProblem('')
    setHistory(history => ({ past: [...history.past.slice(-49), draft], future: [] }))
    setDraft({ ...draft, ...changes })
    setShowRendered(false)
    setError('')
  }
  const restoreEdit = (direction: 'undo' | 'redo') => {
    if (!draft) return
    const stack = direction === 'undo' ? history.past : history.future
    const previous = stack[stack.length - 1]
    if (!previous) return
    setHistory(direction === 'undo'
      ? { past: history.past.slice(0, -1), future: [...history.future, draft] }
      : { past: [...history.past, draft], future: history.future.slice(0, -1) })
    setSaveProblem('')
    setDraft({ ...previous, revision: draft.revision })
    const position = previous.scenes.findIndex(item => item.id === scene?.id)
    setSelected(position < 0 ? Math.min(selected, previous.scenes.length - 1) : position)
    setShowRendered(false)
    setError('')
  }
  const save = async (): Promise<Draft> => {
    if (!draft) throw new Error(t("Draft not found"))
    const invalid = draftError(draft, sourceDuration)
    if (invalid) throw new Error(t(invalid))
    if (!dirty) return draft
    let fields: ReturnType<typeof savedDraftOverrides> = []
    if (flagAssigned('track_overrides')) {
      try { fields = savedDraftOverrides(JSON.parse(saved) as Draft, draft) } catch { fields = [] }
    }
    const result = await studioApi.save(projectId, draft)
    for (const field of fields) trackAutoChoiceOverridden({ field, stage: 'editor' }, true)
    setDraft(current => current === draft ? result : current && { ...current, revision: result.revision })
    setSaved(JSON.stringify(result)); setNotice("Draft saved"); refresh()
    return result
  }
  const perform = async (kind: string, action: () => Promise<void>) => {
    if (actionInFlight.current) return
    actionInFlight.current = true
    setBusy(kind); setError('')
    if (kind === 'save') setSaveProblem('')
    try {
      await action()
    } catch (e) {
      const message = t(errorText(e))
      if (kind === 'save') setSaveProblem(message)
      else setError(message)
    } finally {
      actionInFlight.current = false
      setBusy('')
    }
  }
  useEffect(() => {
    if (!draft || !dirty || busy || saveProblem || titleGuide != null || captionGuide != null || draftError(draft, sourceDuration)) return
    const timer = window.setTimeout(() => void perform('save', async () => { await save() }), 900)
    return () => window.clearTimeout(timer)
  }, [draft, dirty, busy, saveProblem, sourceDuration, titleGuide, captionGuide])

  const toggleFullscreen = async () => {
    setPreviewError('')
    try {
      if (document.fullscreenElement === viewport.current) await document.exitFullscreen()
      else await viewport.current?.requestFullscreen()
    } catch { setPreviewError(t('Fullscreen is unavailable here.')) }
  }

  const captureFrame = () => {
    const player = video.current
    if (!player?.videoWidth || player.readyState < 2) {
      setPreviewError(t('Wait for the video frame to load.')); return
    }
    setPreviewError('')
    try {
      const frame = document.createElement('canvas')
      frame.width = player.videoWidth
      frame.height = player.videoHeight
      const context = frame.getContext('2d')
      if (!context) throw new Error()
      context.drawImage(player, 0, 0)
      frame.toBlob(blob => {
        if (!blob) { setPreviewError(t('Could not capture the video frame.')); return }
        const url = URL.createObjectURL(blob)
        const link = document.createElement('a')
        link.href = url
        link.download = 'autoclip-frame.png'
        link.click()
        window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      }, 'image/png')
    } catch { setPreviewError(t('Could not capture the video frame.')) }
  }

  const render = async () => {
    await perform('render', async () => {
      const savedDraft = await save()
      await studioApi.export(projectId, savedDraft.id, savedDraft.revision, savedDraft, variantId)
      refresh(); setNotice("Rendering started. You can leave and check export history later.")
    })
  }

  const seekTimeline = (index: number, time: number) => {
    if (!draft?.scenes[index]) return
    const player = video.current
    if (player) { player.pause(); if (!showRendered) player.currentTime = time }
    setShowRendered(false)
    setSelected(index)
    setCurrentTime(time)
    timelineSeek.current = (showRendered || index !== selected) ? { sceneId: draft.scenes[index].id, time } : null
  }
  const seekMedia = (time: number) => {
    if (showRendered) {
      const player = video.current
      if (!player) return
      player.currentTime = Math.max(0, Math.min(renderedDuration || 0, time))
      setCurrentTime(player.currentTime)
      return
    }
    const point = timelineSeekAt(mediaSegments, time)
    if (point) seekTimeline(point.index, point.time)
  }
  const downloadJob = async (jobId: string) => {
    if (!isDesktopDownload()) {
      const link = document.createElement('a')
      link.href = studioApi.video(projectId, jobId, true); link.download = ''; link.click()
      markOutputTaken(projectId)
      return
    }
    await perform('download', async () => {
      await saveStudioExport(projectId, jobId, path => setNotice(t('Saved to') + ' ' + path))
      markOutputTaken(projectId)
      setNotice(t("Saved to your Downloads folder"))
    })
  }
  useEffect(() => {
    document.documentElement.classList.add('in-editor')
    return () => document.documentElement.classList.remove('in-editor')
  }, [])
  useEffect(() => { if (['Media', 'B-roll', 'Brand', 'Sounds'].includes(tab)) setMediaOpen(true) }, [tab])
  useEffect(() => {
    if (tab === 'Captions' && draft && !captionFonts.length) void studioApi.captionFonts?.().then(setCaptionFonts).catch(() => {})
     
  }, [tab])
  useEffect(() => {
    if (!after.current || !currentJob) return
    if (currentJob.status === 'failed') { after.current = ''; return }
    if (currentJob.status !== 'completed') return
    const what = after.current
    after.current = ''
    if (what === 'post') navigate(`/project/${projectId}/publish/studio-${currentJob.job_id}`)
    else void downloadJob(currentJob.job_id)
     
  }, [currentJob?.job_id, currentJob?.status])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (!draft || (target && (/INPUT|TEXTAREA|SELECT/.test(target.tagName) || target.isContentEditable))) return
      const key = event.key.toLowerCase()
      const mod = event.ctrlKey || event.metaKey
      if (key === ' ') { event.preventDefault(); togglePlay() }
      else if (key === 's' && mod) { event.preventDefault(); void perform('save', async () => { await save() }) }
      else if (key === 'z' && mod) { event.preventDefault(); restoreEdit(event.shiftKey ? 'redo' : 'undo') }
      else if (key === 'y' && mod) { event.preventDefault(); restoreEdit('redo') }
      else if (key === 'arrowleft' || key === 'arrowright') {
        event.preventDefault()
        seekMedia(mediaPlayhead + (key === 'arrowleft' ? -1 : 1) * (event.shiftKey ? 1 : 1 / (draft.output_fps ?? 30)))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // 1.7.0: Commentary clips preview their floating camera, beats, zoom, arrow and flash from the export's plan.
  const commentary = useCommentaryPlan(projectId, draft, !showRendered)

  if (!draft) return <div className="ws-page">
    <h1 className="ws-h1">{loading ? t('Opening your edit…') : t('Your edit couldn’t be opened')}</h1>
    {!loading && <p className="ws-sub" role="alert">{loadError || t("Draft missing or removed")}</p>}
    <div className="ws-row-actions pg-mt">
      <button type="button" className="ws-btn ws-btn--outline" onClick={() => navigate(clipSetPath(projectId))}>{t('Back to clips')}</button>
      {!loading && <button type="button" className="ws-btn ws-btn--fill" onClick={refresh}>{t("Retry")}</button>}
    </div>
  </div>
  const subtitlesOn = effectiveSubtitles(draft)
  const previewUrl = currentJob?.status === 'completed' ? studioApi.video(projectId, currentJob.job_id) : ''
  const cueList = draft.caption_cues ?? cues
  const activeCue = !showRendered && scene && scene.start <= currentTime && currentTime < scene.end
    ? cueList.filter(cue => cue.start <= currentTime && currentTime < cue.end)
      .sort((a, b) => a.start - b.start)[0]
    : undefined
  const generation = draft.generation_options
  // Plan 2: Stream / Gaming clips preview their camera/gameplay split exactly like the file.
  const split = editorSplit(draft, srcSize)
  const commentaryPlan = !split && !showRendered ? commentary.plan : null
  // Plan 3: template (packaging) clips are restyled the same way; a styled caption replaces the template's.
  const positionedCaptions = !!generation &&
    (generation.caption_style_configured || generation.processing_configured || generation.caption_position != null || generation.clip_type === 'stream')
  const resolvedCaptionFont = captionFonts.find(font => font.id === generation?.caption_font)
  const matchedWords = activeCue ? timedWords(activeCue, timedCues) : []
  const wordPreview = positionedCaptions && generation?.caption_style_configured && matchedWords.length
    ? captionFrame(matchedWords, currentTime, generation.caption_mode) : undefined
  const changeCaptionStyle = (style: Partial<GenerationOptions>) => patch({
    generation_options: {
      version: 1, clip_type: 'default', parts_mode: false, part_duration: 60, clip_count: null,
      manual_clips: [], stock_footage: false, cut_silence: false, captions: true, text_hook: true,
      social_banner: false, social_handle: '', title_style: 'clickbait', caption_mode: 'karaoke',
      caption_font: 'burbank', highlight_color: '#FFD700', ...generation, ...style, caption_style_configured: true,
    },
  })
  const capYMax = generation?.processing_configured && generation.social_banner ? .82 : .95
  const storedCaption = generation?.caption_position ?? [.5, .76]
  // Same rule as the exporter (packaging_render.caption_anchor): the stored point, inside the safe margin.
  const captionPosition: [number, number] = [Math.min(.95, Math.max(.05, storedCaption[0])),
    capYMax === .82 && storedCaption[1] > .82 ? .79 : Math.min(.95, Math.max(.05, storedCaption[1]))]
  const boundedCaption = (x: number, y: number): [number, number] =>
    [Math.max(.05, Math.min(.95, Math.round(x * 100) / 100)), Math.max(.05, Math.min(capYMax, Math.round(y * 100) / 100))]
  const changeCaptionPosition = (position: [number, number]) => {
    if (generation) patch({ generation_options: { ...generation, caption_position: position } })
    else changeCaptionStyle({ caption_position: position })
  }
  const captionAnchor = captionGuide ?? captionPosition
  const captionLayerTransform = `${positionedCaptions ? 'translate(-50%, -50%) ' : ''}rotate(${draft.caption_rotation ?? 0}deg) scale(${draft.caption_scale ?? 1})`
  const showOpeningTitle = !showRendered && !draft.packaging && draft.title_visible !== false && selected === 0 && !!draft.hook && !publishTitleOnly(draft) && !!scene &&
    currentTime >= scene.start && currentTime < Math.min(scene.end, scene.start + (draft.title_duration ?? 4))
  const move = (index: number, delta: number) => {
    const next = moveScene(draft, index, delta)
    if (next === draft) return
    patch({ scenes: next.scenes })
    setSelected(next.scenes.findIndex(item => item.id === scene?.id))
  }
  const addFramingPoint = () => {
    if (!scene || showRendered || currentTime < scene.start || currentTime >= scene.end) return
    const start = Math.round((currentTime - scene.start) * 1000) / 1000
    const track = scene.crop_track?.length ? scene.crop_track : [{ start: 0, crop_x: scene.crop_x ?? draft.crop_x ?? .5 }]
    if (track.length >= 400 || track.some(point => Math.abs(point.start - start) < .001)) return
    const point = { start, crop_x: cropAt(scene, currentTime, draft.crop_x ?? .5),
      mode: frameModeAt(scene, currentTime), zoom: zoomAt(scene, currentTime) }
    patch({ scenes: draft.scenes.map(item => item.id === scene.id
      ? { ...item, crop_track: [...track, point].sort((a, b) => a.start - b.start), framing_adjusted: true }
      : item) })
  }
  const updateScene = (i: number, update: Partial<Scene>) => patch({
    scenes: draft.scenes.map((item, index) => index === i ? fitSceneAudioKeyframes({ ...item, ...update }) : item),
  })
  const background = draft.canvas_background ?? '#000000'
  const mask = showRendered ? 'none' : scene?.video_mask
  const band = mask === 'cinema' ? '12%' : '8%'
  const previewBackground = mask && mask !== 'none'
    ? [
        `linear-gradient(${background}, ${background}) top / 100% ${band} no-repeat`,
        `linear-gradient(${background}, ${background}) bottom / 100% ${band} no-repeat`,
        ...(mask === 'inset' ? ['left', 'right'].map(side =>
          `linear-gradient(${background}, ${background}) ${side} / 8% 100% no-repeat`) : []),
      ].join(', ')
    : undefined
  // Plan 3: every clip type is graded, template clips too (live approximation; "Exact frame" shows the file).
  const grade = lookCss(draft.color_filter)
  const effectActive = scene && currentTime - scene.start >= (scene.video_effect_start ?? 0)
    && currentTime - scene.start < (scene.video_effect_end ?? scene.end - scene.start)
  const sceneEffect = scene?.video_effect === 'negative' ? 'invert(1)' : effectActive && scene.video_effect === 'blur'
    ? `blur(${scene.video_blur ?? 1}cqmin)` : effectActive && scene.video_effect === 'saturation'
      ? `saturate(${scene.video_saturation ?? 1})` : undefined
  const editableSource = sourcePreview.status === 'completed' && sourcePreview.version ? studioApi.compatibleSource(projectId, sourcePreview.version) : studioApi.source(projectId)
  const sourceFilter = [sceneEffect, grade].filter(Boolean).join(' ') || undefined
  const crop = cropAt(scene, currentTime, draft.crop_x ?? .5)
  const zoom = draft.layout === 'crop' && frameModeAt(scene, currentTime) === 'crop' ? zoomAt(scene, currentTime) : 1
  const scaleX = scene?.video_scale_x ?? scene?.video_scale ?? 1
  const scaleY = scene?.video_scale_y ?? scene?.video_scale ?? 1
  const pictureTransform = `translate(${(scene?.video_x ?? 0) * 100}%, ${(scene?.video_y ?? 0) * 100}%) rotate(${scene?.video_rotation ?? 0}deg) scale(${scaleX}, ${scaleY}) translateX(${(crop - .5) * (1 - zoom) * 100}%) scale(${zoom})`
  const canvasRatio = draft.canvas_size ? draft.canvas_size[0] / draft.canvas_size[1]
    : draft.aspect === 'portrait' ? 9 / 16 : draft.aspect === 'landscape' ? 16 / 9 : undefined
  const graphic = showRendered || draft.packaging ? null : scene?.graphic
  const textLayers = draft.text_layers ?? []
  const pickText = (id: string) => setSel(`text:${id}`)
  const onScene = (fields: Partial<Scene>) => updateScene(selected, fields)
  const ratio = canvasRatio ?? srcRatio ?? 16 / 9
  const total = showRendered ? renderedDuration : mediaDuration
  const fps = draft.output_fps ?? 30
  const status = busy === 'save' ? t('Saving changes') : saveProblem ? t('Save failed') + ' — ' + saveProblem
    : error ? error : loadError ? t("Task status could not be updated:") + t(loadError) : active ? t('Rendering your edit… {{percent}}%', { percent: active.percent })
      : currentJob?.status === 'failed' ? t(currentJob.error || '') : notice ? t(notice) : dirty ? t('Unsaved changes') : t('Changes saved')
  const statusBad = !!(saveProblem || error || loadError || currentJob?.status === 'failed')
  const finish = (what: 'download' | 'post') => {
    if (previewUrl && currentJob) {
      if (what === 'post') navigate(`/project/${projectId}/publish/studio-${currentJob.job_id}`)
      else void downloadJob(currentJob.job_id)
      return
    }
    after.current = what
    if (!active) void render()
  }
  const mediaTab = tab === 'Media' || tab === 'B-roll' || tab === 'Brand' || tab === 'Sounds'
  const templateCaptions = !!draft.packaging && !usesCustomCaptions(draft.generation_options)
  const captionsShown = templateCaptions ? draft.packaging!.captions_enabled !== false : subtitlesOn
  const outlineValue = generation?.caption_style_configured ? generation.caption_outline ?? 6 : null

  return <div className="ed ac-ed">
    <header className="ed-top">
      <button type="button" className="ed-btn ed-btn--ghost" aria-label={t('Back to clips')} onClick={() => navigate(clipSetPath(projectId))}>
        <EdIcon name="back" /> {t('Back')}
      </button>
      <span className="ed-top__title" title={projectName || draft.title}>{draft.title}</span>
      <span className={`ed-top__note${statusBad ? ' ac-ed-bad' : ''}`} role="status">{status}</span>
      <button type="button" className="ed-btn" title={t('Copy the original video back over your saved edits')} disabled={!!busy || !original.current}
        onClick={() => setRestoreOpen(true)}><EdIcon name="restore" size={14} /> {t('Restore original')}</button>
      <button type="button" className="ed-btn" title={t('Post this clip')} disabled={!!busy} onClick={() => finish('post')}>
        <EdIcon name="send" size={14} /> {t('Post')}</button>
      <button type="button" className="ed-btn" title={t('Render the current edit and save the MP4 to your computer')} disabled={!!active || busy === 'download'}
        onClick={() => finish('download')}><EdIcon name="download" size={14} /> {active ? t('Rendering… {{percent}}%', { percent: active.percent }) : busy === 'download' ? t('Saving…') : t('Download')}</button>
      <button type="button" className="ed-btn ed-btn--brand" title={t('Save your edits (Ctrl+S)')} disabled={busy === 'save'}
        onClick={() => void perform('save', async () => { await save() })}>{dirty ? t('Save') : t('Saved ✓')}</button>
    </header>

    <div className="ed-body" style={{ ['--left' as string]: `${leftW}px` }}>
      <nav className="ed-rail" aria-label={t('Editor tools')}>
        {TABS.map(name => <button key={name} type="button" aria-label={t(name)} title={t(name)} aria-pressed={tab === name}
          className={tab === name ? 'is-on' : ''} onClick={() => setTab(name)}><EdIcon name={name} size={18} /></button>)}
      </nav>
      <aside className="ed-left" aria-label={t(tab)}>
        {mediaTab && <div className="ed-pane ac-ed-legacy">
          <div className="ed-pane__head"><span>{t(tab)}</span></div>
          {tab === 'Brand' && <p className="ed-note">{t('Logo, banner, intro and outro come from your library. Brand colors apply to title artwork.')} <button type="button" className="ed-link" onClick={() => navigate('/brand')}>{t('Brand library')}</button></p>}
          {tab === 'B-roll' && <p className="ed-note">{t('Search free stock footage (Pexels) or use your own clips. B-roll inserts at the playhead over your video.')}</p>}
          <MediaLibraryPanel key={tab} fixedTab={tab} project={projectId} draft={draft} assets={assets} file={assetFile}
            playhead={mediaPlayhead} length={mediaDuration} patch={patch} onAsset={updateAsset}
            refresh={() => setCatalogRevision(revision => revision + 1)} catalogError={catalogError} />
        </div>}
        {tab === 'Cards' && <CardsPane layers={textLayers} playhead={mediaPlayhead} length={mediaDuration} onChange={text_layers => patch({ text_layers })} onPick={pickText} />}
        {tab === 'Stickers' && <StickersPane layers={textLayers} playhead={mediaPlayhead} length={mediaDuration} onChange={text_layers => patch({ text_layers })} onPick={pickText}
          onImageSticker={async (label, emoji) => {
            if ((draft.media_layers ?? []).length >= 12) throw new Error(t('This clip already has 12 media layers. Delete one to add more.'))
            const asset = await stickerAsset(projectId, label, emoji, assets)
            if (!assets.some(item => item.id === asset.id)) setAssets(items => [...items, asset])
            const layer = stickerLayer(asset, mediaPlayhead, mediaDuration)
            if (!layer) return
            patch({ media_layers: [...(draft.media_layers ?? []), layer] })
            setSel(`media:${layer.id}`)
          }} />}
        {tab === 'Text' && <TextPane layers={textLayers} playhead={mediaPlayhead} length={mediaDuration} onChange={text_layers => patch({ text_layers })} onPick={pickText}
          selected={sel.startsWith('text:') ? sel.slice(5) : undefined} />}
        {tab === 'Effects' && <EffectsPane draft={draft} scene={showRendered ? undefined : scene} onScene={onScene} patch={patch}
          lookFrame={look => studioApi.sourceFrame(projectId, lookAt || scene?.start || 0, look)} />}
        {tab === 'Transitions' && <TransitionsPane draft={draft} selected={selected} onCut={(index, fields) => updateScene(index, fields)}
          onSplit={canSplitScene(scene, currentTime) && !showRendered ? () => {
            const next = splitScene(draft, selected, currentTime, crypto.randomUUID())
            if (next !== draft) { patch({ scenes: next.scenes }); setSelected(selected + 1) }
          } : undefined} />}
        {tab === 'Transitions' && draft.scenes.some(item => item.cut_transition === 'wipe_left' || item.cut_transition === 'wipe_up') &&
          <div className="ed-pane"><button type="button" className="ed-btn" disabled={!!active} onClick={render}>{t('Render transition preview')}</button></div>}
        <div hidden={tab !== 'AI edit'}>
          <StudioEditTools bare runRequest={oneClick} projectId={projectId} draft={draft} onApply={candidate => {
            patch(candidate); setSelected(Math.min(selected, candidate.scenes.length - 1))
          }} />
        </div>
        {tab === 'Captions' && <div className="ed-pane">
          <label className="ed-check"><input type="checkbox" checked={captionsShown}
            onChange={() => patch(templateCaptions ? { packaging: { ...draft.packaging!, captions_enabled: !captionsShown } } : { subtitles: !subtitlesOn })} /> {t('Show captions')}</label>
          <p className="ed-note">{t('Restyle every caption at once ({{count}} on the timeline). Each change is one undo step.', { count: cueList.length })}</p>
          {templateCaptions && <p className="ed-note">{t('This clip uses a template caption look. Any change below replaces it with your own caption style.')}</p>}
          {<>
            <p className="ed-h">{t('Style')}</p>
            <div className="ed-chips">
              {(['karaoke', 'word_pop'] as const).map(mode => <button key={mode} type="button"
                className={generation?.caption_style_configured && generation.caption_mode === mode ? 'is-on' : ''}
                onClick={() => changeCaptionStyle({ caption_mode: mode })}>{mode === 'karaoke' ? '🎤 Karaoke' : 'Word Pop'}</button>)}
            </div>
            <p className="ed-h">{t('Look')}</p>
            <div className="ed-chips">
              {(['clean', 'bold', 'box', 'accent'] as const).map(value => <button key={value} type="button"
                className={(draft.subtitle_style || 'clean') === value ? 'is-on' : ''} onClick={() => patch({ subtitle_style: value })}>{t(value)}</button>)}
            </div>
            {<>
              <p className="ed-h">{t('Position')}</p>
              <div className="ed-chips">
                {([['Top', .2], ['Middle', .5], ['Bottom', .76]] as const).map(([name, y]) => <button key={name} type="button"
                  className={Math.abs(captionPosition[1] - Math.min(capYMax, y)) < .02 ? 'is-on' : ''}
                  onClick={() => changeCaptionPosition(boundedCaption(captionPosition[0], y))}>{t(name)}</button>)}
              </div>
              <label className="ed-check"><input type="checkbox" checked={captionLocked} onChange={event => setCaptionLocked(event.target.checked)} /> {t('Lock caption drag')}</label>
            </>}
            <p className="ed-h">{t('Outline')}</p>
            <div className="ed-chips">
              {([['None', 0], ['Thin', 3], ['Bold', 6], ['Heavy', 10]] as const).map(([name, value]) => <button key={name} type="button"
                className={outlineValue === value ? 'is-on' : ''} onClick={() => changeCaptionStyle({ caption_outline: value })}>{t(name)}</button>)}
            </div>
            {captionFonts.length > 0 && <>
              <p className="ed-h">{t('Font')}</p>
              <div className="ed-fonts">{captionFonts.map(font => <button key={font.id} type="button" disabled={!font.available}
                className={generation?.caption_style_configured && generation.caption_font === font.id ? 'is-on' : ''}
                style={{ fontFamily: font.family }} title={font.available ? font.label : `${font.label} (${font.family})`}
                onClick={() => changeCaptionStyle({ caption_font: font.id })}>{font.label}</button>)}</div>
            </>}
            <p className="ed-h">{t('Highlight (karaoke)')}</p>
            <div className="ed-swatches">
              {['#FFE600', '#00E5FF', '#7C3AED', '#10B981', '#FF3B30', '#FFD700'].map(color => <button key={color} type="button"
                aria-label={t('Highlight color {{color}}', { color })} className={`ed-sw${generation?.caption_style_configured && generation.highlight_color?.toUpperCase() === color ? ' is-on' : ''}`}
                style={{ background: color }} onClick={() => changeCaptionStyle({ highlight_color: color })} />)}
              <label title={t('Custom highlight')} className="ed-sw ed-sw--add">+<input type="color" aria-label={t('Custom highlight')}
                value={generation?.highlight_color ?? '#FFD700'} onChange={event => changeCaptionStyle({ highlight_color: event.target.value })} /></label>
            </div>
            <p className="ed-h">{t('Size')} <output className="ed-note">{Math.round((draft.caption_scale ?? 1) * 100)}%</output></p>
            <div className="ed-chips">
              <button type="button" onClick={() => patch({ caption_scale: Math.max(.5, Math.round(((draft.caption_scale ?? 1) - .1) * 10) / 10) })}>{t('Smaller')}</button>
              <button type="button" onClick={() => patch({ caption_scale: Math.min(2, Math.round(((draft.caption_scale ?? 1) + .1) * 10) / 10) })}>{t('Bigger')}</button>
            </div>
            <label className="ed-label">{t('Caption shadow')}<input type="range" min="0" max="12" value={generation?.caption_shadow ?? 2}
              onChange={event => changeCaptionStyle({ caption_shadow: Number(event.target.value) })} /></label>
            <label className="ed-check"><input type="checkbox" checked={generation?.caption_background ?? false}
              onChange={event => changeCaptionStyle({ caption_background: event.target.checked })} /> {t('Caption background')}</label>
            {generation?.caption_style_configured && activeCue && !matchedWords.length && <p className="ed-note" role="status">{t('Word timing unavailable. Showing plain captions.')}</p>}
            <p className="ed-h">{t('Words')}</p>
            {scene && <DraftCaptions cues={cueList} edited={draft.caption_cues != null} timed={timedCues}
              scene={scene} currentTime={showRendered ? scene.start : currentTime}
              onChange={caption_cues => patch({ caption_cues, subtitles: true })}
              onSeek={time => {
                if (showRendered || !video.current) return
                video.current.currentTime = time
                setCurrentTime(time)
              }} canSeek={!showRendered} />}
          </>}
        </div>}
        {tab === 'Settings' && <div className="ed-pane">
          <div role="tablist" className="ed-tabs">
            {['Project info', 'Background', 'Framing & style', 'Export'].map(name => <button key={name} type="button" role="tab"
              aria-selected={settingsTab === name} className={settingsTab === name ? 'is-on' : ''} onClick={() => setSettingsTab(name)}>{t(name)}</button>)}
          </div>
          {settingsTab === 'Project info' && <>
            <label className="ed-label">{t('Name')}
              <input key={draft.title} className="ed-input" maxLength={120} defaultValue={draft.title}
                onBlur={event => { const value = event.currentTarget.value.trim(); if (value && value !== draft.title) patch({ title: value }) }} /></label>
            <label className="ed-label">{t('Frame rate')}
              <select className="ed-input" value={fps} onChange={event => patch({ output_fps: Number(event.target.value) as Draft['output_fps'] })}>
                {[24, 25, 30, 50, 60].map(value => <option key={value} value={value}>{value} fps</option>)}
              </select></label>
            <p className="ed-h">{t('Aspect ratio')}</p>
            <div className="ed-chips">
              {([['original', 'Original'], ['portrait', '9:16'], ['landscape', '16:9']] as const).map(([value, name]) => <button key={value} type="button"
                className={!draft.canvas_size && draft.aspect === value ? 'is-on' : ''} onClick={() => patch({ aspect: value, canvas_size: null })}>{t(name)}</button>)}
              {(['1080x1080', '1080x1350'] as const).map(size => <button key={size} type="button"
                className={draft.canvas_size?.join('x') === size ? 'is-on' : ''}
                onClick={() => patch({ canvas_size: size.split('x').map(Number) as [number, number] })}>{size === '1080x1080' ? '1:1' : '4:5'}</button>)}
            </div>
            <p className="ed-note">{t('Duration')} {fmtDuration(draftDuration(draft))} · V{draft.revision}{projectName && projectName !== draft.title ? ` · ${projectName}` : ''}</p>
          </>}
          {settingsTab === 'Background' && <>
            <p className="ed-h">{t('Fill behind the video')}</p>
            <div className="ed-chips">
              <button type="button" className={draft.layout === 'blur' ? 'is-on' : ''} onClick={() => patch({ layout: 'blur' })}>{t('blur')}</button>
              <button type="button" className={draft.layout !== 'blur' ? 'is-on' : ''} onClick={() => patch({ layout: draft.layout === 'blur' ? 'fit' : draft.layout })}>{t('color')}</button>
            </div>
            <label className="ed-label">{t('Color')}
              <input type="color" className="ed-color" value={background} onChange={event => patch({ canvas_background: event.target.value })} /></label>
          </>}
          {settingsTab === 'Framing & style' && <div className="ac-ed-legacy">
            <DraftSettingsPanel draft={draft} patch={patch}
              templateBatch={{ drafts: workspace?.drafts ?? [], save: async target => {
                try {
                  return await studioApi.save(projectId, target)
                } finally {
                  void refresh()
                }
              } }} scene={scene} currentTime={currentTime} onShot={setShot} onAddFramingPoint={!showRendered ? addFramingPoint : undefined}
              framing={framing} onAutoFrame={() => void autoFrame()} onInstallFraming={() => void installFraming()} onPortrait={applyPortrait}
              coverHref={previewUrl && currentJob ? `/project/${projectId}/publish/studio-${currentJob.job_id}` : undefined}
              onOpenCover={href => navigate(href)} />
          </div>}
          {settingsTab === 'Export' && <>
            <label className="ed-label">{t('Export quality')}
              <select className="ed-input" value={draft.export_quality ?? 'standard'} onChange={event => patch({ export_quality: event.target.value as Draft['export_quality'] })}>
                <option value="standard">{t('Standard')}</option><option value="compact">{t('Compact')}</option><option value="high">{t('High')}</option>
              </select></label>
            <label className="ed-check"><input type="checkbox" checked={draft.original_audio} onChange={event => patch({ original_audio: event.target.checked })} /> {t('Original audio')}</label>
            {draft.original_audio && <>
              <label className="ed-label">{t('Noise removal')}
                <select className="ed-input" value={draft.audio_denoise ?? 'default'} onChange={event => patch({ audio_denoise: event.target.value as Draft['audio_denoise'] })}>
                  <option value="default">{t('Use my default')}</option><option value="off">{t('Off')}</option><option value="light">{t('Light')}</option><option value="strong">{t('Strong (DeepFilterNet3)')}</option>
                </select></label>
              <label className="ed-label">{t('Game music')}
                <select className="ed-input" value={draft.game_music ?? 'default'} onChange={event => patch({ game_music: event.target.value as Draft['game_music'] })}>
                  <option value="default">{t('Use my default')}</option><option value="keep">{t('Keep as is')}</option><option value="lower">{t('Lower under the voice (Demucs)')}</option>
                </select></label>
              <p className="ed-note">{t('Every export is levelled to -14 LUFS with peaks at or below -1 dBTP.')}</p>
            </>}
            <div className="ed-list">
              <button type="button" className="ed-list__btn" onClick={() => setShowExport(true)}>{t('Export options')}</button>
              <button type="button" className="ed-list__btn" disabled={!!busy} onClick={() => setShowVariant(true)}>{t("Save as new version")}</button>
              <button type="button" className="ed-list__btn" onClick={captureFrame}>{t(showRendered ? 'Capture rendered frame' : 'Capture source frame')}</button>
              {previewUrl && currentJob && <button type="button" className="ed-list__btn" disabled={!!busy} onClick={() => void perform('audio', async () => {
                if (isDesktopDownload()) { await saveLocalFile(studioApi.exportAudioPath(projectId, currentJob.job_id)); setNotice('Audio saved to Downloads') }
                else window.open(studioApi.video(projectId, currentJob.job_id).replace(/\/video$/, '/audio'))
              })}>{t('Extract audio')}</button>}
              {previewUrl && currentJob && <button type="button" className="ed-list__btn" onClick={() => navigate(`/project/${projectId}/publish/studio-${currentJob.job_id}`)}>{t('Make cover and post')}</button>}
            </div>
            {currentJob?.result?.warnings?.map(w => <p className="ed-note" key={w}>{t(w)}</p>)}
          </>}
        </div>}
      </aside>
      <div className="ed-sep" role="separator" aria-label={t('Resize panel')} aria-orientation="vertical" aria-valuenow={leftW} aria-valuemin={220} aria-valuemax={480} tabIndex={0}
        onKeyDown={event => { if (event.key === 'ArrowLeft') setLeftW(w => Math.max(220, w - 20)); if (event.key === 'ArrowRight') setLeftW(w => Math.min(480, w + 20)) }}
        onPointerDown={event => {
          const x0 = event.clientX
          const w0 = leftW
          const move = (ev: PointerEvent) => setLeftW(Math.max(220, Math.min(480, w0 + ev.clientX - x0)))
          const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up) }
          window.addEventListener('pointermove', move)
          window.addEventListener('pointerup', up)
        }} />
      <div className="ed-preview">
        {!showRendered && (sourcePreview.status !== 'completed' || playbackError) && (playbackError || ['queued', 'running', 'failed'].includes(sourcePreview.status)) && <div className="ac-ed-banner" role="status">
          <span>{sourcePreview.error ? t(sourcePreview.error) : !playbackError && ['queued', 'running'].includes(sourcePreview.status) ? t("Making a light preview copy so scrubbing stays smooth. The original stays unchanged; no AI is used.") : t("If the source cannot play, create a compatible preview. The original stays unchanged; no AI is used.")}</span>
          <button type="button" className="ed-btn" disabled={['queued', 'running'].includes(sourcePreview.status)} onClick={preparePreview}>
            {t(['queued', 'running'].includes(sourcePreview.status) ? "Preparing preview; long videos may take a few minutes…" : "Create compatible preview")}</button>
          {sourcePreview.status === 'running' && typeof sourcePreview.percent === 'number' && <span className="ac-mono">{proxyProgressText(sourcePreview.percent, sourcePreview.eta_seconds)}</span>}
        </div>}
        {split && !showRendered && <button type="button" className="ed-btn ac-ed-layout-btn" aria-pressed={layoutOpen}
          title={t('Move the camera and gameplay boxes, or change the split')} onClick={() => setLayoutOpen(open => !open)}>
          {t('Layout')} · {Math.round(split.share * 100)}/{100 - Math.round(split.share * 100)}</button>}
        {split && layoutOpen && !showRendered && <LayoutPanel projectId={projectId} draft={draft} time={currentTime} source={srcSize}
          onPatch={patch} onClose={() => setLayoutOpen(false)} />}
        {commentaryPlan && <span className="ac-ed-commentary-chip" role="status" title={commentaryPlan.beats.map(b => `${b.t.toFixed(1)} s ${b.reason}${b.word ? ' “' + b.word + '”' : ''}`).join('\n')}>
          {t('Live effects')} · {beatSummary(commentaryPlan)}</span>}
        {!split && !showRendered && commentary.error && <span className="ac-ed-commentary-chip" role="status">{commentary.error}</span>}
        <div className="ed-stage">
          <div ref={viewport} className="ac-ed-fit">
            <div className={`studio-video-frame studio-video-frame--sized ac-ed-frame${sel === 'main' ? ' is-sel' : ''}`} role="application" aria-label={t('Preview canvas')} style={{
              zoom: previewZoom === 'fit' ? 1 : Number(previewZoom) / 100,
              backgroundColor: background, isolation: 'isolate', aspectRatio: canvasRatio ?? ratio,
              width: `min(100cqw, calc(100cqh * ${ratio}))`,
            }}>
          {!showRendered && draft.layout === 'blur' && !split && !commentaryPlan && <BlurBackdrop src={editableSource} time={currentTime} />}
          {!showRendered && split && <SplitVideo src={editableSource} time={currentTime} playing={playing} plan={split} region={split.region} filter={sourceFilter} />}
          {commentaryPlan && <CommentaryStage src={editableSource} media={video} draft={draft} selected={selected} playing={playing} time={currentTime} filter={sourceFilter} plan={commentaryPlan} />}
          <video ref={video} preload="metadata" playsInline muted={muted} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onError={() => setPlaybackError(true)} onLoadedData={() => setPlaybackError(false)} src={showRendered && previewUrl ? previewUrl : editableSource} style={{
            transform: showRendered ? undefined : pictureTransform,
            filter: showRendered ? undefined : sourceFilter,
            opacity: showRendered ? 1 : split || commentaryPlan ? 0 : scene?.video_opacity ?? 1,
            mixBlendMode: showRendered ? 'normal' : scene?.video_blend ?? 'normal',
            objectFit: showRendered || draft.layout !== 'crop' || frameModeAt(scene, currentTime) === 'fit' ? 'contain' : 'cover',
            objectPosition: `${crop * 100}% 50%`,
          }} onClick={togglePlay} onLoadedMetadata={() => { const v = video.current; if (!v) return; if (v.videoWidth && v.videoHeight && !showRendered) { setSrcRatio(v.videoWidth / v.videoHeight); setSrcSize([v.videoWidth, v.videoHeight]) } if (showRendered) setRenderedDuration(v.duration); else if (scene) { setSourceDuration(v.duration); v.currentTime = timelineSeek.current?.sceneId === scene.id ? timelineSeek.current.time : scene.start; timelineSeek.current = null } }} onTimeUpdate={updatePlayhead} />
          {wipe && <WipePreview wipe={wipe} time={mediaPlayhead} src={editableSource} draft={draft} />}
          {previewBackground && <div aria-hidden="true" style={{position: 'absolute', inset: 0, background: previewBackground, pointerEvents: 'none'}} />}
          {graphic && <div aria-hidden="true" style={{
            position: 'absolute', pointerEvents: 'none', boxSizing: 'border-box',
            left: `${graphic.x * 100}%`, top: `${graphic.y * 100}%`, width: `${graphic.width * 100}%`,
            height: `${graphic.height * 100}%`, backgroundColor: graphic.fill,
            boxShadow: graphic.stroke_width ? `inset 0 0 0 ${graphic.stroke_width * 100}cqw ${graphic.stroke}` : undefined,
          }} />}
          {!showRendered && subtitlesOn && activeCue && <div className={`studio-caption-overlay studio-caption studio-caption--${draft.subtitle_style || 'clean'}`}
            style={positionedCaptions ? { left: captionAnchor[0] * 100 + '%', top: captionAnchor[1] * 100 + '%',
              bottom: 'auto', right: 'auto', transform: captionLayerTransform, transformOrigin: 'center', width: 'max-content', maxWidth: '88%',
              fontFamily: resolvedCaptionFont?.family, fontStyle: resolvedCaptionFont?.italic ? 'italic' : undefined,
              backgroundColor: generation?.caption_background ? 'rgba(0,0,0,.8)' : undefined,
              paintOrder: 'stroke fill', WebkitTextStroke: generation?.caption_style_configured
                ? (generation.caption_outline ?? 6) / 10 + 'cqw black' : undefined,
              textShadow: generation?.caption_style_configured
                ? '0 ' + (generation.caption_shadow ?? 2) / 10 + 'cqw .2cqw black' : undefined }
              : { transform: captionLayerTransform, transformOrigin: 'center' }}><span dir="auto">
                {wordPreview ? wordPreview.group.map((word, index) => <span key={index}>
                  {index ? ' ' : ''}<span style={{ color: index === wordPreview.active ? generation?.highlight_color : undefined,
                    display: wordPreview.group.length === 1 ? 'inline-block' : undefined,
                    transform: wordPreview.group.length === 1 ? 'scale(' + wordPreview.scale + ')' : undefined }}>
                    {word.text.trim()}</span>
                </span>) : positionedCaptions && generation?.caption_style_configured && matchedWords.length ? null : activeCue.text}
              </span></div>}
          {!showRendered && subtitlesOn && activeCue && positionedCaptions && !captionLocked &&
            <button type="button" className="studio-title-position studio-caption-position"
              aria-label={t('Move caption')} style={{ left: captionAnchor[0] * 100 + '%', top: captionAnchor[1] * 100 + '%' }}
              onPointerDown={event => {
                if (event.button !== 0) return
                const rect = event.currentTarget.parentElement?.getBoundingClientRect()
                if (!rect?.width || !rect.height) return
                video.current?.pause()
                captionDrag.current = { id: event.pointerId, x: event.clientX, y: event.clientY,
                  width: rect.width, height: rect.height, position: captionPosition }
                setCaptionGuide(captionPosition)
                event.currentTarget.setPointerCapture(event.pointerId)
              }}
              onPointerMove={event => {
                const drag = captionDrag.current
                if (drag?.id === event.pointerId) setCaptionGuide(boundedCaption(
                  drag.position[0] + (event.clientX - drag.x) / drag.width, drag.position[1] + (event.clientY - drag.y) / drag.height))
              }}
              onPointerUp={event => {
                const drag = captionDrag.current
                if (drag?.id !== event.pointerId) return
                captionDrag.current = null
                setCaptionGuide(null)
                const next = boundedCaption(drag.position[0] + (event.clientX - drag.x) / drag.width,
                  drag.position[1] + (event.clientY - drag.y) / drag.height)
                if (next[0] !== drag.position[0] || next[1] !== drag.position[1]) changeCaptionPosition(next)
              }}
              onLostPointerCapture={() => { captionDrag.current = null; setCaptionGuide(null) }}
              onKeyDown={event => {
                const dx = event.key === 'ArrowLeft' ? -.01 : event.key === 'ArrowRight' ? .01 : 0
                const dy = event.key === 'ArrowUp' ? -.01 : event.key === 'ArrowDown' ? .01 : 0
                if (!dx && !dy) return
                event.preventDefault()
                changeCaptionPosition(boundedCaption(captionPosition[0] + dx, captionPosition[1] + dy))
              }}>{t('Caption')} {Math.round(captionAnchor[0] * 100)}% / {Math.round(captionAnchor[1] * 100)}%</button>}
          {showOpeningTitle && !artworkStyle && <div className={`studio-hook studio-hook--${draft.title_style || 'plain'}`}>{draft.hook}</div>}
          {showOpeningTitle && artworkStyle && <TitleArtwork projectId={projectId} draft={draft} currentTime={currentTime}/>}
          {showOpeningTitle && artworkStyle && !titleLocked && <button type="button" className="studio-title-position"
            aria-label={t('Move title vertically')} style={{ top: (titleGuide ?? draft.title_y ?? .12) * 100 + '%' }}
            onPointerDown={event => {
              if (event.button !== 0) return
              const height = event.currentTarget.parentElement?.getBoundingClientRect().height
              if (!height) return
              video.current?.pause()
              titleDrag.current = { pointer: event.pointerId, start: event.clientY, y: draft.title_y ?? .12, height }
              setTitleGuide(draft.title_y ?? .12)
              event.currentTarget.setPointerCapture(event.pointerId)
            }}
            onPointerMove={event => {
              const drag = titleDrag.current
              if (drag?.pointer === event.pointerId) setTitleGuide(Math.max(.06, Math.min(.7, drag.y + (event.clientY - drag.start) / drag.height)))
            }}
            onPointerUp={event => {
              const drag = titleDrag.current
              if (drag?.pointer !== event.pointerId) return
              titleDrag.current = null
              setTitleGuide(null)
              const next = Math.round(Math.max(.06, Math.min(.7, drag.y + (event.clientY - drag.start) / drag.height)) * 100) / 100
              if (next !== drag.y) patch({ title_y: next })
            }}
            onLostPointerCapture={() => { titleDrag.current = null; setTitleGuide(null) }}
            onKeyDown={event => {
              if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
              event.preventDefault()
              const next = Math.round(((draft.title_y ?? .12) + (event.key === 'ArrowUp' ? -.01 : .01)) * 100) / 100
              if (next >= .06 && next <= .7) patch({ title_y: next })
            }}>{t('Title')} {Math.round((titleGuide ?? draft.title_y ?? .12) * 100)}%</button>}
          {!showRendered && hasLayers && <MediaLayerPreview layers={draft.media_layers ?? []} assets={assets}
            file={assetFile} time={mediaPlayhead} length={mediaDuration} playing={playing} muted={false} />}
          {cutOverlay && <div aria-hidden="true" style={{ position: 'absolute', inset: 0, background: cutOverlay.color,
            opacity: cutOverlay.opacity, zIndex: 8, pointerEvents: 'none' }} />}
          {!showRendered && !!draft.text_layers?.length && <TextLayerPreview layers={draft.text_layers} time={mediaPlayhead} length={mediaDuration} />}
            </div>
          </div>
        </div>
        {previewError && <p role="alert" className="ed-warn ac-ed-pad">{previewError}</p>}
        {exact && (exact.url || exact.error) && <div className="ac-exact" role="dialog" aria-label={t('Exact frame')}>
          <div className="ac-exact__head"><strong>{t('Exact frame')} · {frameTimecode(exact.at, fps)}</strong>
            <span className="ed-note">{t('Drawn by the same engine as the export.')}</span>
            <button type="button" className="ed-ib" aria-label={t('Close')} onClick={() => { if (exact.url) URL.revokeObjectURL(exact.url); setExact(null) }}>×</button></div>
          {exact.url ? <img src={exact.url} alt={t('Exact frame')} /> : <p role="alert" className="ed-warn">{exact.error}</p>}
        </div>}
        <div className="ed-transport">
          <span className="ed-tc">
            {tcEdit ? <input autoFocus className="ed-input ac-ed-tcinput" type="number" step="0.01" min={0} max={total} aria-label={t('Go to (seconds)')}
              defaultValue={mediaPlayhead.toFixed(2)} onBlur={() => setTcEdit(false)}
              onKeyDown={event => {
                if (event.key === 'Escape') setTcEdit(false)
                if (event.key === 'Enter') { const value = Number(event.currentTarget.value); if (Number.isFinite(value)) seekMedia(value); setTcEdit(false) }
              }} />
              : <button type="button" title={t('Click to edit time')} className="ed-tc__btn" onClick={() => setTcEdit(true)}>{frameTimecode(mediaPlayhead, fps)}</button>}
            <span>/</span>
            <span>{frameTimecode(total, fps)}</span>
          </span>
          <div className="ed-transport__mid">
            <button type="button" className="ed-ib" aria-label={t('Back to start')} title={t('Back to start')} onClick={() => seekMedia(0)}><EdIcon name="skipBack" /></button>
            <button type="button" className="ed-ib" aria-label={t('Back one second')} title={t('Back one second')} onClick={() => seekMedia(mediaPlayhead - 1)}><EdIcon name="rewind" /></button>
            <button type="button" className="ed-ib ed-ib--play" aria-label={playing ? t('Pause') : t('Play')} title={playing ? t('Pause') : t('Play')} onClick={togglePlay}><EdIcon name={playing ? 'pause' : 'play'} size={18} /></button>
            <button type="button" className="ed-ib" aria-label={t('Forward one second')} title={t('Forward one second')} onClick={() => seekMedia(mediaPlayhead + 1)}><EdIcon name="fastForward" /></button>
            <button type="button" className="ed-ib" aria-label={t('To the end')} title={t('To the end')} onClick={() => seekMedia(Math.max(0, total - 1 / fps))}><EdIcon name="skipForward" /></button>
          </div>
          <span className="ed-row">
            {previewUrl ? <button type="button" className={`ed-btn ac-ed-small${showRendered ? ' is-on' : ''}`} onClick={() => setShowRendered(!showRendered)}>{showRendered ? t("View source") : t("Play exported video")}</button>
              : <button type="button" className="ed-btn ac-ed-small" disabled={!!active} onClick={render}>{active ? t("Rendering") : t("Render preview")}</button>}
            <button type="button" className="ed-btn ac-ed-small ac-ed-exact" disabled={exact?.url === undefined && !!exact && !exact.error}
              title={t('Render this moment with the exporter to check the final look')} onClick={() => void showExactFrame()}>
              {exact && !exact.url && !exact.error ? t('Drawing…') : t('Exact frame')}</button>
            <button type="button" className={`ed-ib${muted ? ' is-on' : ''}`} aria-pressed={muted} aria-label={muted ? t('Unmute') : t('Mute')} title={muted ? t('Unmute') : t('Mute')} onClick={() => setMuted(m => !m)}>{muted ? '🔇' : '🔊'}</button>
            <select className="ed-input ed-zoomsel" aria-label={t('Preview zoom')} value={previewZoom} onChange={event => setPreviewZoom(event.target.value)}>
              <option value="fit">{t('Fit')}</option>
              {[50, 75, 100, 150].map(value => <option key={value} value={value}>{value}%</option>)}
            </select>
            <button type="button" className="ed-ib" aria-label={t('Full screen')} title={t('Full screen')} disabled={typeof document === 'undefined' || !document.fullscreenEnabled} onClick={() => void toggleFullscreen()}><EdIcon name="maximize" /></button>
          </span>
        </div>
      </div>
      <EdProps sel={sel} draft={draft} scene={scene} sceneIndex={selected} assets={assets} length={mediaDuration} sourceDuration={sourceDuration}
        patch={patch} onScene={onScene} onReplaceScene={() => setPicker(selected)} onAddScene={() => setPicker('append')} onMoveScene={delta => move(selected, delta)}
        onOpenTab={name => setTab(name as EdTab)} captionPosition={captionPosition} onCaptionPosition={changeCaptionPosition} captionYMax={capYMax}
        titleLock={artworkStyle ? { on: titleLocked, set: setTitleLocked } : undefined} />
    </div>

    <EdTimeline projectId={projectId} sourceDuration={sourceDuration} draft={draft} cues={cueList}
      words={draft.caption_cues ? cueList.flatMap(cue => timedWords(cue, timedCues)) : words} selected={selected} sel={sel} onSelect={setSel}
      sourceTime={currentTime} playhead={mediaPlayhead} rendered={showRendered} onSeek={seekTimeline} onSeekMedia={seekMedia}
      onEdit={(scenes, selectedId) => {
        const next = scenes.findIndex(item => item.id === selectedId)
        patch({ scenes })
        setSelected(Math.max(0, next))
      }} patch={patch}
      onAudio={() => patch({ original_audio: !draft.original_audio })}
      undo={history.past.length ? () => restoreEdit('undo') : undefined} redo={history.future.length ? () => restoreEdit('redo') : undefined}
      onOneClick={() => { setTab('AI edit'); setOneClick(n => n + 1) }} />

    {picker !== null && <CandidatePicker projectId={projectId} mode={picker === 'append' ? 'append' : 'replace'} onClose={() => setPicker(null)} onChoose={candidate => {
      try {
        const next = applyCandidate(draft, candidate, picker, crypto.randomUUID())
        patch({ scenes: next.scenes }); setSelected(picker === 'append' ? draft.scenes.length : picker)
        setPicker(null); setNotice("Scenes updated. Save and render again. Check that the opening text still matches the footage.")
      } catch(e) { setPicker(null); setError(t(errorText(e))) }
    }} />}
    <Dialog open={restoreOpen} onClose={() => setRestoreOpen(false)} title={t('Restore original')}
      description={t('Replace the current edit with the first revision opened on this device. You can undo this change.')}
      footer={<div className="studio-actions"><Btn onClick={() => setRestoreOpen(false)}>{t('Cancel')}</Btn>
        <Btn variant="cta" disabled={!!busy} onClick={() => {
          if (original.current) { patch({ ...original.current, revision: draft.revision }); setSelected(0) }
          setRestoreOpen(false)
        }}>{t('Restore edit')}</Btn></div>} />
    <DraftVariantDialog open={showVariant} projectId={projectId} draft={draft} onClose={() => setShowVariant(false)} onCreated={created => {
      try { localStorage.removeItem(localKey) } catch { /* The new server draft is already durable. */ }
      navigate(`/project/${projectId}/studio/${created.id}`)
    }} />

    <Dialog open={showExport} onClose={()=>!busy && setShowExport(false)} title={t("Export video")} description={t("Save edits and render. Existing outputs stay in export history.")} footer={<div className="studio-actions"><Btn disabled={!!busy} onClick={()=>setShowExport(false)}>{t("Close")}</Btn>{previewUrl && <Btn onClick={()=>navigate(`/project/${projectId}/publish/studio-${currentJob!.job_id}`)}>{t("Publish this version")}</Btn>}{previewUrl ? <StudioDownloadLink className="ac-btn ac-btn--cta" projectId={projectId} jobId={currentJob!.job_id}/> : <Btn variant="cta" loading={busy==='render'||!!active} disabled={!!active} onClick={render}>{t("Confirm export")}</Btn>}</div>}>
      <Row label={t("Video")}>{draft.title}</Row><Row label={t("Format")}>MP4 · {draft.output_fps ?? 30} fps</Row>
      <Row label={t("Aspect ratio")}>{draft.canvas_size?.join(' × ') ?? (draft.aspect === 'portrait' ? '1080 × 1920'
        : draft.aspect === 'landscape' ? '1920 × 1080' : t("Keep original dimensions"))}</Row>
      <Row label={t("Text language")}>{draft.language==='source' ? t("Original language") : languages.find(l=>l.value===draft.language)?.label}</Row>
      <Row label={t("Opening title")}>{draft.hook && !publishTitleOnly(draft) ? t(titlePresets.find(preset=>preset.value===(draft.title_style||'plain'))?.label ?? '') : t("No opening text")}</Row><Row label={t("Original audio")}>{draft.original_audio?t("Keep"):t("Not enabled")}</Row><Row label={t("Subtitles")}>{subtitlesOn?t("Subtitles on the video"):t("Not enabled")}</Row><Row label={t("Cover")} hint={t("Once rendered, generate a titled cover per platform on the publish page.")}>{previewUrl && currentJob && <Btn size="sm" variant="text" onClick={()=>navigate(`/project/${projectId}/publish/studio-${currentJob.job_id}`)}>{t("Generate")}</Btn>}</Row>
      {currentJob?.status==='completed' && !!currentJob.result?.warnings?.length && <div role="status" className="studio-muted">{currentJob.result.warnings.map(w=><p key={w}>{t(w)}</p>)}</div>}
      <fieldset disabled={!!busy || !!active} className="studio-fieldset">
        <label>{t('Export quality')} <select value={draft.export_quality ?? 'standard'}
          onChange={event => patch({ export_quality: event.target.value as Draft['export_quality'] })}>
          <option value="standard">{t('Standard')}</option><option value="compact">{t('Compact')}</option>
          <option value="high">{t('High')}</option>
        </select></label>
        <label> FPS <select value={draft.output_fps ?? 30}
          onChange={event => patch({ output_fps: Number(event.target.value) as Draft['output_fps'] })}>
          {[24, 25, 30, 50, 60].map(fps => <option key={fps} value={fps}>{fps}</option>)}
        </select></label>
        <label>{t('Export size')} <select value={draft.canvas_size?.join('x') ?? ''}
          onChange={event => patch({ canvas_size: event.target.value
            ? event.target.value.split('x').map(Number) as [number, number] : null })}>
          <option value="">{t('Current aspect ratio')}</option>
          {draft.canvas_size && !['1920x1080','1080x1920','1280x720','720x1280'].includes(draft.canvas_size.join('x')) &&
            <option>{draft.canvas_size.join('x')}</option>}
          {['1920x1080','1080x1920','1280x720','720x1280'].map(size => <option key={size}>{size}</option>)}
        </select></label>
        <label><input type="checkbox" checked={draft.original_audio}
          onChange={event => patch({ original_audio: event.target.checked })}/>{t('Original audio')}</label>
      </fieldset>
      {active && !variantId && <Btn disabled={!!busy} onClick={() => void perform('cancel-export', async () => {
        await studioApi.cancelQueuedExport(projectId, active.job_id)
        refresh()
      })}>{t('Cancel')}</Btn>}
      {active && <ProgressLine percent={active.percent}/>}<p className="studio-muted">{previewUrl?t("This version is rendered and ready to download."):t("Rendering continues in the background when you close this panel.")}</p>{error && <p className="studio-error">{error}</p>}{currentJob?.status==='failed'&&<p className="studio-error">{t(currentJob.error || '')}</p>}
    </Dialog>
  </div>
}


function BlurBackdrop({ src, time }: { src: string; time: number }) {
  const ref = useRef<HTMLVideoElement>(null)
  const sync = () => {
    const element = ref.current
    if (element?.readyState && Math.abs(element.currentTime - time) > .001) element.currentTime = time
  }
  useEffect(sync, [src, time])
  return <video ref={ref} src={src} muted playsInline preload="auto" aria-hidden="true" onLoadedMetadata={sync}
    style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', minHeight: 0, objectFit: 'cover',
      transform: 'scale(1.08)', filter: 'blur(14px)', pointerEvents: 'none', zIndex: -1 }} />
}
