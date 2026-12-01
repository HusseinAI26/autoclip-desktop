/** Project-scale Studio bar. Weights match backend/services/simple_progress.py. */

import { estimate as estimateEta, liveRemainingSec } from './etaModel'

const STAGES: readonly [string, number][] = [
  ['INGEST', 10],
  ['SUBTITLE', 15],
  ['ANALYZE', 20],
  ['HIGHLIGHT', 25],
  ['EXPORT', 20],
  ['DONE', 10],
]

const STAGE_LABEL: Record<string, string> = {
  INGEST: "Preparing media",
  SUBTITLE: "Processing subtitles",
  ANALYZE: "Analyzing content",
  HIGHLIGHT: "Locating segments",
  EXPORT: "Exporting video",
  DONE: "Processing complete",
}

const EASE_TAU_SEC = 90
const RUNNING_CAP = 95

export function stageBand(stage: string): { start: number; end: number } {
  let done = 0
  for (const [name, weight] of STAGES) {
    if (name === stage) {
      if (name === 'DONE') return { start: 100, end: 100 }
      return { start: Math.min(99, done), end: Math.min(99, done + weight) }
    }
    done += weight
  }
  return { start: 0, end: 10 }
}

/** Ease `base` toward 90% of the stage band. Never 100, never past 95, never backward. */
export function easePercent(stage: string, base: number, elapsedSec: number): number {
  if (stage === 'DONE') return 100
  const { start, end } = stageBand(stage)
  if (end <= start) return clampRunning(base)
  let ceiling = start + Math.floor((end - start) * 0.9)
  if (ceiling >= end) ceiling = Math.max(start, end - 1)
  ceiling = Math.min(RUNNING_CAP, Math.max(start, ceiling))
  const floor = Math.max(start, Math.min(99, Math.round(base)))
  if (floor >= ceiling) return Math.min(99, floor)
  const moved = (ceiling - floor) * (1 - Math.exp(-Math.max(0, elapsedSec) / EASE_TAU_SEC))
  return Math.min(ceiling, floor + Math.floor(moved))
}

function clampRunning(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(RUNNING_CAP, Math.round(value)))
}

export interface StudioProgressInput {
  analysis: {
    status?: string
    phase?: string
    message?: string
    percent?: number
    progress_percent?: number
    progress_stage?: string
    progress_approximate?: boolean
    progress_since?: number
    progress_message?: string
    created_at?: string
    provider?: string
    run_id?: string
  } | null
  generation?: { created_at?: string; provider?: string; attempt_id?: string } | null
  jobs?: { status: string; percent?: number; created_at?: string }[]
  /** Source duration in seconds (plan.source_duration). */
  source_duration_sec?: number | null
  concurrency?: number
}

export interface StudioProgressView {
  label: string
  percent: number
  approximate: boolean
  /** Merge/remux has no honest percent. The bar is busy; the label and elapsed time carry the state. */
  indeterminate?: boolean
  /** Whole minutes since the run started, or null when the start is unknown. */
  elapsedMinutes: number | null
  /** Legacy display field. Local jobs do not have an aggregate model-time cap. */
  modelBudget: boolean
  detail: string
  /** Remaining minutes, or null when unknown / overrun copy should show instead. */
  etaMin: number | null
  /** Elapsed exceeded 2× the initial ETA. */
  etaOverrun: boolean
  /** Show the leave-to-tray hint once SUBTITLE (or later) has started. */
  canLeave: boolean
  /** Initial total ETA minutes (for telemetry). */
  etaInitialMin: number | null
  /** Plan 5: remaining seconds; from the measured render speed while exporting, else history. */
  remainingSec?: number | null
}

/** Download percent must not slide backward. A merge stage keeps the last floor without displaying it. */
export function displayedProgress(view: StudioProgressView, floor: number): { view: StudioProgressView; floor: number } {
  if (view.indeterminate) return { view, floor }
  const percent = Math.max(floor, view.percent)
  return { view: { ...view, percent }, floor: percent }
}

function elapsedSeconds(iso: string | undefined, nowMs: number): number | null {
  if (!iso) return null
  const parsed = Date.parse(iso)
  if (!Number.isFinite(parsed)) return null
  return Math.max(0, (nowMs - parsed) / 1000)
}

function easeClock(since: number | undefined, nowMs: number): number {
  if (typeof since !== 'number' || since <= 0) return 0
  return Math.max(0, nowMs / 1000 - since)
}

function minutesOf(seconds: number | null): number | null {
  if (seconds == null) return null
  return Math.floor(seconds / 60)
}


const STAGE_ORDER = ['INGEST', 'SUBTITLE', 'ANALYZE', 'HIGHLIGHT', 'EXPORT', 'DONE'] as const

function stageReachedSubtitle(stage: string | undefined, phase: string): boolean {
  if (phase === 'rendering') return true
  if (!stage) return false
  const index = STAGE_ORDER.indexOf(stage as typeof STAGE_ORDER[number])
  const subtitle = STAGE_ORDER.indexOf('SUBTITLE')
  return index >= subtitle
}

function withEta(
  view: Omit<StudioProgressView, 'etaMin' | 'etaOverrun' | 'canLeave' | 'etaInitialMin'>,
  input: StudioProgressInput,
  nowMs: number,
  stage: string,
  phase: string,
  liveSec: number | null = null,
): StudioProgressView {
  const provider = input.generation?.provider || input.analysis?.provider || null
  const sourceSec = typeof input.source_duration_sec === 'number' && input.source_duration_sec > 0
    ? input.source_duration_sec
    : null
  const started = elapsedSeconds(input.generation?.created_at || input.analysis?.created_at, nowMs) ?? 0
  const runKey = input.generation?.attempt_id || input.analysis?.run_id || ''
  const eta = sourceSec != null
    ? estimateEta(provider, sourceSec / 60, input.concurrency ?? 1, started, { runKey: runKey || undefined })
    : { etaMin: null, overrun: false, initialMin: null, errorRatio: null }
  const remainingSec = liveSec ?? (eta.etaMin != null ? eta.etaMin * 60 : null)
  return {
    ...view,
    remainingSec,
    etaMin: liveSec != null ? Math.max(1, Math.ceil(liveSec / 60)) : eta.etaMin,
    etaOverrun: liveSec != null ? false : eta.overrun,
    canLeave: stageReachedSubtitle(stage, phase),
    etaInitialMin: eta.initialMin,
  }
}

/**
 * Plan 5: real render speed. The jobs queued together with the ones still active are one wave
 * (a whole generation, or the clips one Hook switch remade): done = finished jobs + the running
 * jobs' measured encode percent, over the time since the wave was queued. Jobs render one after
 * another, so that rate holds for the rest.
 */
export function renderRemainingSec(jobs: StudioProgressInput['jobs'], nowMs: number): number | null {
  const created = (job: { created_at?: string }) => (job.created_at ? Date.parse(job.created_at) : NaN)
  const active = (jobs || []).filter(job => (job.status === 'running' || job.status === 'queued') && Number.isFinite(created(job)))
  if (!active.length) return null
  const waveStart = Math.min(...active.map(created)) - 5000
  const wave = (jobs || []).filter(job => created(job) >= waveStart)
  const done = wave.reduce((sum, job) => sum + (job.status === 'running' || job.status === 'queued'
    ? Math.max(0, Math.min(100, job.percent || 0)) : 100), 0) / wave.length
  const first = Math.min(...wave.map(created))
  return liveRemainingSec(done, (nowMs - first) / 1000)
}

export function studioRunProgress(input: StudioProgressInput, nowMs: number): StudioProgressView | null {
  const analysis = input.analysis
  const jobs = input.jobs || []
  const jobActive = jobs.some(job => job.status === 'running' || job.status === 'queued')
  if (!analysis || (analysis.status !== 'running' && !jobActive)) return null
  const phase = analysis.status === 'running' ? (analysis.phase || '') : 'rendering'
  const started = elapsedSeconds(input.generation?.created_at || analysis.created_at, nowMs)
  const elapsedMinutes = minutesOf(started)

  if (phase === 'rendering') {
    const active = jobs.filter(job => job.status === 'running' || job.status === 'queued')
    const measured = active.some(job => typeof job.percent === 'number' && job.percent > 0)
    const avg = active.length ? active.reduce((sum, job) => sum + (job.percent || 0), 0) / active.length : 0
    const { start, end } = stageBand('EXPORT')
    const mapped = start + Math.round((end - start) * Math.max(0, Math.min(100, avg)) / 100)
    const carried = typeof analysis.progress_percent === 'number' ? analysis.progress_percent : start
    const base = Math.max(start, carried, measured ? mapped : start)
    const clock = easeClock(analysis.progress_since, nowMs)
    const percent = clampRunning(measured ? base : Math.max(base, easePercent('EXPORT', base, clock)))
    const live = renderRemainingSec(jobs, nowMs)
    return withEta({
      label: STAGE_LABEL.EXPORT,
      percent,
      approximate: !measured,
      elapsedMinutes,
      modelBudget: false,
      detail: analysis.progress_message || analysis.message || "Rendering ready-to-post videos",
    }, input, nowMs, 'EXPORT', phase, live)
  }

  if (phase === 'screening') {
    // Postprocess does not advance yt-dlp's download percent. Do not keep painting that cap.
    if (analysis.message === '正在合并音视频' || analysis.message === 'Merging audio and video') {
      return withEta({
        label: "Merging audio and video",
        percent: 0,
        approximate: false,
        indeterminate: true,
        elapsedMinutes,
        modelBudget: false,
        detail: '',
      }, input, nowMs, 'INGEST', phase)
    }
    const measured = typeof analysis.percent === 'number'
    const clock = easeClock(analysis.progress_since, nowMs)
    const percent = clampRunning(measured ? analysis.percent! : easePercent('INGEST', 0, clock))
    return withEta({
      label: measured ? "Downloading" : STAGE_LABEL.INGEST,
      percent,
      approximate: !measured,
      elapsedMinutes,
      modelBudget: false,
      detail: analysis.message || '',
    }, input, nowMs, 'INGEST', phase)
  }

  const transcribing = analysis.message === '正在生成字幕' || analysis.message === 'Generating subtitles'
  const stage = analysis.progress_stage || (transcribing ? 'SUBTITLE' : 'ANALYZE')
  const band = stageBand(stage)
  let reported: number | null = typeof analysis.progress_percent === 'number' ? analysis.progress_percent : null
  if (reported == null && transcribing && typeof analysis.percent === 'number') {
    reported = band.start + Math.round((band.end - band.start) * Math.max(0, Math.min(100, analysis.percent)) / 100)
  }
  if (reported == null) reported = band.start
  const explicit = analysis.progress_approximate
  const approximate = explicit === true
    || (explicit == null && !(transcribing && typeof analysis.percent === 'number') && typeof analysis.progress_percent !== 'number')
  const clock = easeClock(analysis.progress_since, nowMs)
  const eased = approximate ? easePercent(stage, band.start, clock) : reported
  return withEta({
    label: STAGE_LABEL[stage] || STAGE_LABEL.ANALYZE,
    percent: clampRunning(Math.max(reported, eased)),
    approximate,
    elapsedMinutes,
    modelBudget: false,
    detail: analysis.progress_message || analysis.message || '',
  }, input, nowMs, stage, phase)
}
