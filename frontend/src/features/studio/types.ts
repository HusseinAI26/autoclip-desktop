import type { AttemptReceipt } from '../../analytics/workflow'
import { evaluateScalarKeyframes, type ScalarKeyframe } from './keyframes'
export type Goal = 'content' | 'highlight' | 'promo'
export type Language = 'source' | 'zh' | 'en' | 'ja'
export type SubtitleStyle = 'clean' | 'bold' | 'box' | 'accent'
export const subtitleStyles: { value: SubtitleStyle; label: string }[] = [{ value: 'clean', label: "Clean outline" }, { value: 'bold', label: "Bold large" }, { value: 'box', label: "Caption bar" }, { value: 'accent', label: "Bold yellow" }]
export interface CaptionWord { start: number; end: number; text: string }
export interface SubtitleCue extends CaptionWord { words?: CaptionWord[] | null }
export interface FramingStatus { status: 'installed' | 'not_installed' | 'installing' | 'error'; progress: number; message: string; size_mb: number; cooldown_seconds?: number }
export interface AutoFrameResult { window_fraction: number; scenes: { id: string; crop_x: number | null; crop_track: CropPoint[] | null; faces: number; samples: number; shots: number; fit_shots: number; switches: number }[] }
export type FrameMode = 'crop' | 'fit'
/** One shot of a scene: from `start` (seconds into the scene) until the next point. `fit` shows the whole frame. `ease` is how long the pan into this crop takes; 0 is a cut. */
export interface CropPoint { start: number; crop_x: number; mode?: FrameMode; ease?: number; zoom?: number }
export interface SceneGraphic {
  x: number
  y: number
  width: number
  height: number
  fill: string
  stroke: string
  stroke_width: number
}
export interface Scene {
  graphic?: SceneGraphic | null
  audio_muted?: boolean
  video_effect?: 'none' | 'negative' | 'saturation' | 'blur'
  video_saturation?: number
  cut_transition?: CutTransition
  cut_transition_duration?: number
  video_blur?: number
  video_effect_start?: number
  video_effect_end?: number | null
  video_mask?: 'none' | 'cinema' | 'inset'
  video_x?: number
  video_y?: number
  video_scale?: number
  video_scale_x?: number | null
  video_scale_y?: number | null
  video_rotation?: number
  video_opacity?: number
  video_blend?: 'normal' | 'multiply'
  audio_gain?: number; audio_gain_keyframes?: ScalarKeyframe[]
  freeze_frames?: number
  speed?: number
  gap_before_frames?: number
  gap_after_frames?: number
  framing_locked?: boolean; framing_source?: 'auto' | 'manual' | null; framing_adjusted?: boolean; id: string; label: string; start: number; end: number; evidence: string; crop_x?: number | null; crop_track?: CropPoint[] | null }
/** Index of the track point covering `time` (absolute seconds), or -1 without a track. */
export function shotIndexAt(scene: Scene | undefined, time: number): number {
  const track = scene?.crop_track || []
  if (!scene || !track.length) return -1
  const rel = time - scene.start
  let index = 0
  track.forEach((p, i) => { if (p.start <= rel) index = i })
  return index
}
/** Crop window position for a scene at `time` (absolute seconds): speaker track first, then static values. An eased point lerps in from the previous crop. */
export function cropAt(scene: Scene | undefined, time: number, fallback = .5): number {
  if (!scene) return fallback
  const index = shotIndexAt(scene, time)
  if (index < 0) return scene.crop_x ?? fallback
  const point = scene.crop_track![index]
  const ease = point.ease || 0
  const rel = time - scene.start
  if (ease > 0 && index > 0 && point.mode !== 'fit') {
    const prev = scene.crop_track![index - 1]
    const t = Math.min(1, Math.max(0, (rel - point.start) / ease))
    return prev.crop_x + (point.crop_x - prev.crop_x) * t
  }
  return point.crop_x
}
/** How the current shot is shown in a cropped layout. */
export function zoomAt(scene: Scene | undefined, time: number): number {
  return scene?.crop_track?.[shotIndexAt(scene, time)]?.zoom ?? 1
}

export function frameModeAt(scene: Scene | undefined, time: number): FrameMode {
  const index = shotIndexAt(scene, time)
  return index >= 0 ? scene!.crop_track![index].mode || 'crop' : 'crop'
}
/** Update the shot under `time`; a scene without a track gets a single point covering the whole scene. */
export function patchShot(scene: Scene, time: number, changes: Partial<CropPoint>, fallback = .5): Scene {
  const track = scene.crop_track?.length ? scene.crop_track : [{ start: 0, crop_x: scene.crop_x ?? fallback, mode: 'crop' as FrameMode }]
  const index = Math.max(0, shotIndexAt({ ...scene, crop_track: track }, time))
  return { ...scene, crop_track: track.map((p, i) => {
    if (i !== index) return p
    const next = { ...p, ...changes }
    if ('crop_x' in changes && changes.crop_x !== p.crop_x) next.ease = 0
    return next
  }) }
}
export interface Candidate extends Scene { kind: 'visual' | 'legacy' }
export interface CandidateList { duration: number; candidates: Candidate[]; warnings: string[] }
export interface Packaging {
  version: 1; template: 'interview_zh' | 'podcast_en'; audience_language: 'zh' | 'en'; source_language: 'zh' | 'en' | 'other'
  title_lines: string[]; title_accent_line: number
  cues: { start: number; end: number; text: string; original: string }[]
  speakers: { at: number; name: string; role: string }[]
  tags: { at: number; text: string }[]; tags_enabled: boolean; captions_enabled?: boolean
  highlights: { at: number; text: string }[]
  burned_captions: boolean; fallback: boolean
  style?: 'classic' | 'boxed' | 'spotlight' | 'pop' | 'cinematic' | null
  mood?: 'calm' | 'serious' | 'bold' | 'warm' | 'playful' | null
  palette?: 'azure' | 'amber' | 'coral' | 'mint' | 'lemon' | 'rose' | 'lilac' | null
}
export interface TitleTypography {
  size: number
  bold: boolean
  italic: boolean
  underline: boolean
  align: 'left' | 'center' | 'right'
  spacing: number
  fill: string
  plate: boolean
  padding: number
  radius: number
  border: number
  plate_offset: number
}

export type CutTransition = 'black' | 'white' | 'flash' | 'wipe_left' | 'wipe_up'
export interface Draft {
  text_layers?: import('./TextLayerPanel').TextLayer[]
  media_layers?: import('./studioMedia').MediaLayer[]
  brand_color?: string
  brand_palette?: string[]
  id: string; editor_schema_version?: 1; title: string; hook: string; scenes: Scene[]; language: Language
  description?: string
  export_quality?: "standard" | "compact" | "high"
  output_fps?: 24 | 25 | 30 | 50 | 60
  canvas_size?: [number, number] | null
  canvas_background?: string
  aspect: 'original' | 'portrait' | 'landscape'; layout: 'fit' | 'crop' | 'blur' | 'window'
  crop_x?: number; title_style?: 'plain' | 'impact' | 'card' | 'comic' | 'neon' | 'arena' | 'editorial' | 'pixel' | 'frosted' | 'custom'
  title_typography?: TitleTypography
  title_duration?: number; color_filter?: 'original' | 'cinematic' | 'gaming' | 'warm' | 'clean' | 'mono' | 'muted' | 'vivid'
    title_font_family?: 'display' | 'condensed' | 'sans'
    title_template_version?: 1 | 2 | 3 | 4 | 5 | 6; title_motion?: boolean; title_scale?: number; title_scale_x?: number; title_scale_y?: number; title_x?: number; title_x_keyframes?: { time: number; value: number; easing?: 'linear' | 'ease_in' | 'ease_out' | 'ease_in_out' | 'step' }[]; title_y?: number; title_rotation?: number; title_rotation_keyframes?: { time: number; value: number; easing?: 'linear' | 'ease_in' | 'ease_out' | 'ease_in_out' | 'step' }[]; title_opacity?: number; title_opacity_keyframes?: { time: number; value: number; easing?: 'linear' | 'ease_in' | 'ease_out' | 'ease_in_out' | 'step' }[]; title_blend_mode?: 'normal' | 'multiply' | 'screen' | 'overlay' | 'darken' | 'lighten'; title_visible?: boolean; title_accent?: string | null
    title_y_keyframes?: { time: number; value: number; easing?: 'linear' | 'ease_in' | 'ease_out' | 'ease_in_out' | 'step' }[]
    caption_scale?: number; caption_rotation?: number
  caption_cues?: SubtitleCue[] | null
  /** Plan 5: voice clean-up; 'default' follows Settings → Project defaults → Audio clean-up. */
  audio_denoise?: 'default' | 'off' | 'light' | 'strong'; game_music?: 'default' | 'keep' | 'lower'
  subtitles: boolean; subtitle_style?: SubtitleStyle; original_audio: boolean; revision: number; updated_at: string; origin: string
  parent_draft_id?: string | null; parent_revision?: number | null
  /** Automatic template packaging; kept as-is on save so edits never drop it. */
  packaging?: Packaging | null
  generation_options?: GenerationOptions | null
  /** Plan 2: the camera/gameplay split chosen at generation; the editor shows and edits it. */
  clip_layout?: "default" | "speaker" | "gaming" | "gaming_facecam" | "stream" | "stream_facecam" | "commentary_cam" | null
  clip_layout_reason?: string | null
  facecam_region?: [number, number, number, number] | null
}
export interface QaCheck { checker: 'avsync' | 'face' | 'loudness' | 'jitter' | 'ending'; outcome: 'pass' | 'fail' | 'skip'; bucket: string; duration_ms: number }
export interface QaReport { schema_version: 1; mode: 'shadow'; duration_ms: number; checks: QaCheck[] }
export interface RenderJob {
  job_id: string; draft_id: string; title: string; revision: number
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'; variant_links?: unknown[]; percent: number; created_at: string; error?: string
  brand_outro?: boolean
  result?: { width: number; height: number; duration: number; warnings: string[]; outro_applied?: boolean; stock_footage?: { status: 'applied' | 'skipped'; source?: string; credit?: string; reason?: string }; template_render?: { template?: string } }
  qa?: QaReport | null
}
export interface OutputVariant {
  id: string; draft_id: string; draft_revision: number; strategy_id: string; strategy_version: number
  branding: { outro_enabled: boolean; outro_version: string }
  status: 'queued' | 'running' | 'completed' | 'failed' | 'on_demand' | 'preparing'; render_job_id?: string; render_attempt_id?: string; preparation_run_id?: string; created_at: string; error?: string; error_code?: string
  trimmed_to_sec?: number
  framing?: 'speaker' | 'full_frame' | 'full_frame_pending' | 'full_frame_captions'
  /** Publish kit: copy written for this platform, and a cover designed (or AI-made) after the render. */
  post?: PostCopy | null
  cover?: 'design' | 'ai' | null
  cover_job?: { job_id: string; status: 'queued' | 'running' | 'completed' | 'failed'; error?: string } | null
  qa?: QaReport | null
  /** Stable clip identity shared by every platform version of one source moment. */
  clip_id?: string | null
  /** Hard platform limit in seconds when this version is longer (e.g. Shorts 180). */
  needs_range?: number | null
  clip_range?: [number, number] | null
  vertical_range?: [number, number] | null
  stopped_by?: 'finishing' | 'cancelling' | null
}
export interface BatchState {
  phase: 'extracting' | 'exporting' | 'pausing' | 'paused' | 'finishing' | 'cancelling' | 'interrupted' | 'idle'
  control: 'paused' | 'finishing' | 'cancelling' | null
  counts: { ready: number; outdated?: number; running: number; queued: number; failed: number; on_demand: number; interrupted: number; total: number; remaining: number }
  current: { job_id: string; title?: string; percent: number } | null
  last_progress_at: string | null
  stalled: boolean
  outcome?: { kind: 'finishing' | 'cancelling'; ready?: number; left: number; settled_at?: string } | null
}
export interface PostCopy { title: string; description: string; tags: string[] }
export interface GenerationState {
  requested_platforms: string[]; branding: { outro_enabled: boolean; outro_version: string }
  auto_start: boolean; status: 'screening' | 'awaiting_confirmation' | 'production' | 'rendering' | 'completed' | 'partial' | 'failed' | 'cancelled'; not_redone_failed_count?: number; attempt_id?: string
  /** Runtime attribution; present after the LLM call starts (ETA history). */
  provider?: string; model?: string; http_status?: number
  created_at: string; skipped?: { strategy_id: string; reason: string }[]; error?: string; error_code?: string; completed_variant_count?: number
  billable_calls_before_failure?: number
  /** Consecutive failed attempts after the last success, and whether the last two share an error_code. */
  repeat_failure?: { count: number; same_code: boolean }
  html_template?: 'editorial' | 'street' | 'news' | 'cinema' | 'classic'
  recommended_template?: 'editorial' | 'street' | 'classic'
  accepted_recommendation?: boolean
}
export interface PlatformStrategySummary {
  id: string; label: string; aspect: 'portrait' | 'landscape' | 'original'; duration_policy: 'short' | 'long' | 'adaptive'
  min_recommended_duration_sec: number | null; max_duration_sec: number | null
  transport: 'download_only' | 'upload_post' | 'bilibili_direct'; transport_platform: string | null
}

export interface Workspace {
  schema_version?: number; plan?: ImportPlan
  drafts: Draft[]; events: Scene[]; jobs: RenderJob[]; output_variants?: OutputVariant[]; generation?: GenerationState
  /** Export-batch phase, counts and control state (backend batch_control). */
  batch?: BatchState
  /** Backend attempt receipts (#419), oldest first. */
  attempts?: AttemptReceipt[]
  /** Live pipeline resume hint from workspace(); FailureActions retry copy. */
  resume_point?: { point: string; label: string } | null
  analysis: null | { run_id?: string; status: 'running' | 'awaiting_confirmation' | 'completed' | 'failed' | 'cancelled'; phase?: 'screening' | 'production' | 'rendering'; cancel_requested?: boolean; message?: string; percent?: number; progress_percent?: number; progress_stage?: string; progress_approximate?: boolean; progress_since?: number; progress_message?: string; created_at?: string; error?: string; error_code?: string; upstream_error_type?: string; failure_stage?: string; billable_calls_before_failure?: number; provider?: string; model?: string; http_status?: number; coverage?: { duration?:number; note: string; sample_interval: number }; outcome?: 'completed' | 'partial' | 'failed' | 'cancelled' }
}
export const languages = [{ value: 'source', label: 'Source language' }, { value: 'en', label: 'English' }] as const
export const emptyWorkspace: Workspace = { drafts: [], events: [], jobs: [], analysis: null }
/** Output-local duration in seconds, including speed changes and frame-based holds/gaps. */
export function sceneOutputDuration(scene: Scene) {
  const rawFrames = (scene.end - scene.start) * 30 / (scene.speed ?? 1)
  const floor = Math.floor(rawFrames)
  const remainder = rawFrames - floor
  // Match Python's round-to-even used by the renderer for exact half-frame durations.
  const roundedFrames = remainder < .5 ? floor : remainder > .5 ? floor + 1 : floor % 2 === 0 ? floor : floor + 1
  const frames = Math.max(1, roundedFrames) +
    (scene.freeze_frames ?? 0) + (scene.gap_before_frames ?? 0) + (scene.gap_after_frames ?? 0)
  return frames / 30
}

export function fitSceneAudioKeyframes(scene: Scene, from = 0): Scene {
  const frames = scene.audio_gain_keyframes
  if (!frames?.length || !Number.isFinite(scene.end - scene.start) || scene.end - scene.start < .1) return scene
  const duration = sceneOutputDuration(scene)
  const end = from + duration
  if (from === 0 && frames.every(frame => frame.time <= end)) return scene
  const retained = frames.filter(frame => frame.time >= from && frame.time <= end)
    .map(frame => ({ ...frame, time: Math.min(duration, frame.time - from) }))
  const fallback = scene.audio_gain ?? 1
  if (from > 0 && retained[0]?.time !== 0) {
    retained.unshift({ time: 0, value: evaluateScalarKeyframes(frames, from, fallback) })
  }
  if (frames.some(frame => frame.time > end) && retained[retained.length - 1]?.time !== duration) {
    const next = frames.find(frame => frame.time > end)
    retained.push({ time: duration, value: evaluateScalarKeyframes(frames, end, fallback), easing: next?.easing })
  }
  return { ...scene, audio_gain_keyframes: retained }
}
export function draftDuration(draft: Draft) { return draft.scenes.reduce((sum, scene) => sum + (scene.end - scene.start) / (scene.speed ?? 1) + ((scene.freeze_frames ?? 0) + (scene.gap_before_frames ?? 0) + (scene.gap_after_frames ?? 0)) / 30, 0) }
export function draftError(draft: Draft, sourceDuration?: number): string | null {
  if (draft.caption_cues?.some(cue => !cue.text.trim() || !Number.isFinite(cue.start) ||
    !Number.isFinite(cue.end) || cue.start < 0 || cue.end > 86400 || cue.end - cue.start < .009999 ||
    (sourceDuration !== undefined && cue.end > sourceDuration + .05))) return "Caption timing or text is invalid"
  if (draft.text_layers?.some(layer => !layer.text.trim())) return 'Text layers cannot be empty'
  if (!draft.title.trim()) return "Enter a video title"
  if (!draft.scenes.length) return "Keep at least one scene"
  if (draft.scenes.length > 30) return "A video can have up to 30 scenes"
  if (draft.scenes.some(s => !Number.isFinite(s.start) || !Number.isFinite(s.end) || s.start < 0 || s.end - s.start < .1)) return "Invalid scene boundaries; each scene must be at least 0.1 s"
  if (sourceDuration !== undefined && draft.scenes.some(s => s.end > sourceDuration + .05)) return "Scene end exceeds source duration"
  if (draftDuration(draft) > 1800) return "A video cannot exceed 30 minutes"
  return null
}
export function canSplitScene(scene: Scene | undefined, time: number) {
  if (!scene || !Number.isFinite(time) || time - scene.start < .1 || scene.end - time < .1) return false
  const index = shotIndexAt(scene, time)
  const point = scene.crop_track?.[index]
  // The first keyframe cannot continue a pan from a preceding keyframe.
  return !(index > 0 && point && point.mode !== 'fit' && time - scene.start < point.start + (point.ease ?? 0))
}

export function splitScene(draft: Draft, index: number, time: number, id: string): Draft {
  const scene = draft.scenes[index]
  if (draft.scenes.length >= 30 || !canSplitScene(scene, time)) return draft
  const left: Scene = { ...scene, end: time, ...(scene.freeze_frames ? { freeze_frames: 0 } : {}), ...(scene.gap_after_frames ? { gap_after_frames: 0 } : {}) }
  const right: Scene = { ...scene, id, start: time, ...(scene.gap_before_frames ? { gap_before_frames: 0 } : {}) }
  if (scene.crop_track?.length) {
    const offset = time - scene.start
    const first = scene.crop_track[0]
    left.crop_track = scene.crop_track.filter(point => point.start < offset)
    if (!left.crop_track.length) left.crop_track = [{ ...first, start: 0 }]
    right.crop_track = [
      { start: 0, crop_x: cropAt(scene, time), mode: frameModeAt(scene, time), zoom: zoomAt(scene, time) },
      ...scene.crop_track.filter((point, index) => index > 0 && point.start > offset)
        .map(point => ({ ...point, start: point.start - offset })),
    ]
  }
  return { ...draft, scenes: [...draft.scenes.slice(0, index),
    fitSceneAudioKeyframes(left), fitSceneAudioKeyframes(right, sceneOutputDuration(left)),
    ...draft.scenes.slice(index + 1)] }
}

export function moveScene(draft: Draft, index: number, delta: number): Draft {
  const next = index + delta
  if (next < 0 || next >= draft.scenes.length) return draft
  const scenes = [...draft.scenes]
  ;[scenes[index], scenes[next]] = [scenes[next], scenes[index]]
  return { ...draft, scenes }
}

export function applyCandidate(draft: Draft, candidate: Candidate, target: number | 'append', newId: string): Draft {
  const scene: Scene = { id: newId, label: candidate.label, start: candidate.start, end: candidate.end, evidence: candidate.evidence }
  if (target !== 'append' && (target < 0 || target >= draft.scenes.length)) throw new Error("The scene to replace no longer exists")
  const scenes = target === 'append' ? [...draft.scenes, scene] : draft.scenes.map((s, i) => i === target ? scene : s)
  const result = { ...draft, scenes }
  const invalid = draftError(result)
  if (invalid) throw new Error(invalid)
  return result
}

/** Phone-friendly defaults: fill the frame and use large captions. The title look only changes when there is an opening title. */
export function portraitDesign(draft: Draft): Draft {
  const withTitle = draft.hook.trim() ? { title_style: 'comic' as const, title_template_version: 6 as const } : {}
  return {...draft, aspect:'portrait', canvas_size:null, layout:'crop', crop_x:draft.crop_x ?? .5, subtitle_style: 'bold', ...withTitle}
}

/** Absolute range on the original source (seconds). T2 first-30-min window. */
export interface SourceWindow { start: number; end: number }
export function validSourceWindow(window?: SourceWindow | null) {
  return !window || (Number.isFinite(window.start) && Number.isFinite(window.end) &&
    window.start >= 0 && window.end > window.start)
}

export interface GenerationOptions {
  version: 1
  clip_type: 'default' | 'auto' | 'speaker' | 'gaming' | 'stream' | 'commentary'
  stream_camera_share?: number
  stream_camera_region?: [number, number, number, number] | null
  layout_key?: string | null
  stream_gameplay_region?: [number, number, number, number] | null
  caption_position?: [number, number] | null
  part_boundaries?: number[] | null
  parts_mode: boolean
  part_duration: number
  clip_count: number | null
  manual_clips: (SourceWindow & { title?: string; description?: string })[]
  processing_configured?: boolean
  stock_footage: boolean
  cut_silence: boolean
  captions: boolean
  text_hook: boolean
  social_banner: boolean
  social_handle: string
  title_style: 'clickbait' | 'descriptive'
  caption_style_configured?: boolean
  caption_outline?: number
  caption_shadow?: number
  caption_background?: boolean
  caption_mode: 'word_pop' | 'karaoke'
  caption_font: 'burbank' | 'futura' | 'figtree' | 'gnomon' | 'avocado' | 'luckiest_guy'
    | 'montserrat' | 'oswald' | 'poppins' | 'dm_sans' | 'dm_sans_italic' | 'dm_serif'
    | 'dm_serif_italic' | 'bebas_neue' | 'anton' | 'bangers' | 'impact'
  highlight_color: string
  caption_size?: number
  color_look?: 'original' | 'cinematic' | 'gaming' | 'warm' | 'clean' | 'mono' | 'muted' | 'vivid'
  export_quality?: 'compact' | 'standard' | 'high'
  landscape?: boolean
  // Hook text on the video (text_hook = on/off), applied to every clip.
  hook_design?: 'plain' | 'impact' | 'card' | 'comic' | 'neon' | 'arena' | 'editorial' | 'pixel' | 'frosted' | 'custom'
  hook_accent?: string | null
  hook_color?: string
  hook_plate?: boolean
  hook_scale?: number
  hook_y?: number
  hook_duration?: number
}

export interface ImportOptions {
  goal: 'auto' | Goal; language: Language; aspect: Draft['aspect'] | null
  duration: number | null; instruction: string
  portrait_style?: 'auto' | 'interview' | 'podcast'
  html_template?: 'editorial' | 'street' | 'news' | 'cinema' | 'classic'
  source_window?: SourceWindow | null
  generation_options?: GenerationOptions | null
}

/** T2: first-success devices are nudged to process only the first 30 minutes. */
export const FIRST_WINDOW_END_SEC = 1800
export type AnalysisMode = 'subtitle' | 'visual'
export interface AnalysisPreferences { analysis_mode: AnalysisMode | 'auto'; allow_visual_screening: boolean }
export interface ImportPlan {
  degrade_reason?: 'vision_unavailable_subtitle_fallback' | 'vision_invalid_subtitle_fallback' | 'frame_extract_subtitle_fallback' | 'source_too_long_subtitle_route'
  aspect?: Draft['aspect']
  recommended_analysis?: AnalysisMode; confirmed_analysis?: AnalysisMode

  id: string; source_duration?:number; suggested_goals: Goal[]; selected_goals?: Goal[]
  mode: 'ai' | 'manual' | 'fallback' | 'local'; content_type: string; reason: string; confidence: number
  preferences: {goal: Goal; language: Language; aspect: Draft['aspect']; duration: number}
  overrides: ImportOptions
}
export const defaultImportOptions: ImportOptions = {goal:'auto', language:'source', aspect:null, duration:null, instruction:'', portrait_style:'auto'}
export const goalLabels = {auto:"AI automatic selection", content:"Content clips", highlight:"Highlights", promo:"Promotional video"} as const
