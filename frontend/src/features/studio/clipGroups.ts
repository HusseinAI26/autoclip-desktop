import type { Draft, OutputVariant, RenderJob } from './types'

/** One card on the Clips page: a source moment and every platform version made from it. */
export interface ClipGroup {
  key: string
  title: string
  start: number
  end: number
  duration: number
  /** Editable candidate draft for this moment, when the run published one. */
  candidate?: Draft
  /** Best version per platform (newest usable one wins over stale duplicates). */
  versions: Record<string, OutputVariant>
}

export type PlatformButtonState =
  | { kind: 'ready'; jobId: string; overLimit?: number }
  | { kind: 'stale'; variant: OutputVariant }
  | { kind: 'outdated'; variant: OutputVariant; expected: 'portrait' | 'landscape' }
  | { kind: 'working'; percent: number; label: 'preparing' | 'queued' | 'rendering' }
  | { kind: 'prepare'; variant: OutputVariant }
  | { kind: 'range'; variant: OutputVariant; limit: number }
  | { kind: 'failed'; variant: OutputVariant; error?: string }
  | { kind: 'missing' }

const round = (value: number) => Math.round(value * 1000) / 1000

/** Hard upload limits (seconds) mirrored from backend platform_strategy.max_duration_sec. */
export const PLATFORM_MAX_SECONDS: Record<string, number> = { youtube_shorts: 180 }
/** Output canvas per platform, mirrored from backend platform_strategy (width/height). */
export const PLATFORM_ASPECT: Record<string, 'portrait' | 'landscape'> = {
  youtube_long: 'landscape', bilibili: 'landscape', youtube_shorts: 'portrait', tiktok: 'portrait',
  instagram_reels: 'portrait', douyin: 'portrait', xiaohongshu: 'portrait',
}

/**
 * Manual clips copied their publish title (with hashtags) into the opening hook. The renderer does not
 * burn that as a plain white headline (render.py), so the preview must not show it either.
 */
export function publishTitleOnly(draft: Pick<Draft, 'origin' | 'title_style' | 'hook' | 'title'>) {
  return draft.origin === 'manual' && (draft.title_style || 'plain') === 'plain' && !!draft.hook && draft.hook.trim() === (draft.title || '').trim()
}

/** Source ranges are the reliable identity for projects made before clip_id existed. */
export function rangeKey(scenes: { start: number; end: number }[]) {
  return scenes.map(scene => `${round(scene.start)}-${round(scene.end)}`).join('|')
}

function variantRange(variant: OutputVariant, draft?: Draft) {
  if (variant.clip_range) return rangeKey([{ start: variant.clip_range[0], end: variant.clip_range[1] }])
  return draft ? rangeKey(draft.scenes) : ''
}

const statusRank: Record<OutputVariant['status'], number> = { completed: 5, running: 4, preparing: 3, queued: 3, failed: 2, on_demand: 1 }

function better(current: OutputVariant | undefined, next: OutputVariant) {
  if (!current) return next
  const rank = statusRank[next.status] - statusRank[current.status]
  if (rank !== 0) return rank > 0 ? next : current
  return (Date.parse(next.created_at) || 0) >= (Date.parse(current.created_at) || 0) ? next : current
}

/**
 * Group platform versions into one card per clip. Identity: `clip_id` when present, otherwise
 * the exact source ranges of the version's draft (equal titles on different ranges stay apart).
 */
export function groupClips(drafts: Draft[], variants: OutputVariant[]): ClipGroup[] {
  const byId = new Map(drafts.map(draft => [draft.id, draft]))
  const candidates = drafts.filter(draft => draft.origin === 'analysis-candidate')
  const candidateById = new Map(candidates.map(draft => [draft.id, draft]))
  const candidateByRange = new Map(candidates.map(draft => [rangeKey(draft.scenes), draft]))
  const groups = new Map<string, ClipGroup>()
  const ensure = (key: string, source: Draft | undefined, candidate?: Draft) => {
    let group = groups.get(key)
    if (!group) {
      const scenes = (candidate || source)?.scenes || []
      const start = scenes[0]?.start ?? 0
      const end = scenes[scenes.length - 1]?.end ?? 0
      group = { key, title: (candidate || source)?.title || '', start, end,
        duration: scenes.reduce((sum, scene) => sum + scene.end - scene.start, 0), candidate, versions: {} }
      groups.set(key, group)
    }
    return group
  }
  for (const variant of variants) {
    const draft = byId.get(variant.draft_id)
    const range = variantRange(variant, draft)
    const candidate = (variant.clip_id && candidateById.get(variant.clip_id)) || candidateByRange.get(range)
    const key = candidate ? `clip:${candidate.id}` : variant.clip_id ? `clip:${variant.clip_id}` : `range:${range}`
    const group = ensure(key, variant.clip_range && draft ? { ...draft, scenes: [{ ...draft.scenes[0], start: variant.clip_range[0], end: variant.clip_range[1] }] } : draft, candidate)
    group.versions[variant.strategy_id] = better(group.versions[variant.strategy_id], variant)
  }
  for (const candidate of candidates) ensure(`clip:${candidate.id}`, candidate, candidate)
  return [...groups.values()].sort((a, b) => a.start - b.start || a.end - b.end)
}

/** What the platform button under a card does now. */
export function platformButtonState(variant: OutputVariant | undefined, drafts: Draft[], jobs: RenderJob[]): PlatformButtonState {
  if (!variant) return { kind: 'missing' }
  if (variant.needs_range) return { kind: 'range', variant, limit: variant.needs_range }
  const job = variant.render_job_id ? jobs.find(item => item.job_id === variant.render_job_id) : undefined
  if (variant.status === 'completed' && job?.status === 'completed') {
    const draft = drafts.find(item => item.id === variant.draft_id)
    // A draft edited after its file was made: the button exports the new revision first.
    if (draft && draft.revision > job.revision) {
      const newer = jobs.filter(item => item.draft_id === draft.id && item.revision === draft.revision)
      const done = newer.find(item => item.status === 'completed')
      if (done) return { kind: 'ready', jobId: done.job_id }
      const active = newer.find(item => item.status === 'queued' || item.status === 'running')
      if (active) return { kind: 'working', percent: active.percent || 0, label: active.status === 'running' ? 'rendering' : 'queued' }
      return { kind: 'stale', variant }
    }
    const expected = PLATFORM_ASPECT[variant.strategy_id]
    const { width = 0, height = 0 } = job.result || {}
    if (expected && width && height && (height > width ? 'portrait' : 'landscape') !== expected) return { kind: 'outdated', variant, expected }
    const limit = PLATFORM_MAX_SECONDS[variant.strategy_id]
    const length = job.result?.duration ?? (draft ? draft.scenes.reduce((sum, scene) => sum + scene.end - scene.start, 0) : 0)
    return limit && length > limit + 0.5 ? { kind: 'ready', jobId: job.job_id, overLimit: limit } : { kind: 'ready', jobId: job.job_id }
  }
  if (variant.status === 'preparing') return { kind: 'working', percent: 0, label: 'preparing' }
  if (variant.status === 'queued' || variant.status === 'running') {
    return { kind: 'working', percent: job?.percent || 0, label: job?.status === 'running' ? 'rendering' : 'queued' }
  }
  if (variant.status === 'failed') return { kind: 'failed', variant, error: variant.error }
  return { kind: 'prepare', variant }
}

/** Ready files across the project, shown apart from the clip count. */
export function readyFileCount(groups: ClipGroup[], drafts: Draft[], jobs: RenderJob[]) {
  return groups.reduce((sum, group) => sum + Object.values(group.versions)
    .filter(variant => platformButtonState(variant, drafts, jobs).kind === 'ready').length, 0)
}
