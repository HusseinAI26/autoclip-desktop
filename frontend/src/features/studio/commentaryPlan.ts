/** 1.7.0: the Commentary (floating cam) effect plan from POST /studio/{project}/commentary-plan.
 * The backend decides every number once (commentary_layout.to_dict); this file only reads them
 * at a clip time with the same rules as the ffmpeg graph, so the live preview equals the file:
 * windows are [start, end), the camera size comes from the same per-frame table as sendcmd, and
 * the zoom / arrow / intro expressions are the graph's own. */

export type Beat = { t: number; strength: number; reason: 'punchline' | 'reaction' | 'laugh' | 'emphasis' | string; word: string }
export type FocusWindow = { start: number; end: number; cx: number; cy: number; zoom: number; word?: string; why?: string }
export type CommentaryPlan = {
  version: number; fps: number; total: number; intro_end: number; scene_offsets: number[]
  pip_sizes: [number, number][]; beats: Beat[]; flashes: number[]; flash_seconds: number
  flash_rgba: [number, number, number, number]; focus: FocusWindow[]; words_source: 'model' | 'fallback' | 'none'
  border_rgb: [number, number, number]
  geometry: { w: number; h: number; source: [number, number]; landscape: boolean; camera: [number, number, number, number]
    pip: [number, number, number, number]; arrow: [number, number, number]; bob: number; crop_w: number; radius: number; thick: number }
}

export type CommentaryState = {
  frame: number; intro: boolean; introScale: number; pip: { x: number; y: number; w: number; h: number } | null
  zoom: { z: number; x: number; y: number }; flash: boolean; arrow: { x: number; y: number } | null; beat: Beat | null
}

const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v))
const inside = (t: number, a: number, b: number) => t >= a && t < b

/** Which scene a clip time falls in (offsets ascending): its index and the scene's own time. */
export function sceneAt(plan: Pick<CommentaryPlan, 'scene_offsets'>, clipTime: number) {
  let index = 0
  for (let i = 0; i < plan.scene_offsets.length; i++) if (clipTime >= plan.scene_offsets[i] - 1e-9) index = i
  return { index, local: clipTime - (plan.scene_offsets[index] ?? 0), offset: plan.scene_offsets[index] ?? 0 }
}

/** Source time of the editor's video -> clip time of the file (the scene that holds it). */
export function clipTimeOf(scenes: { start: number; end: number; speed?: number }[], offsets: number[], sourceTime: number, preferred = 0): number | null {
  const order = [preferred, ...scenes.map((_, i) => i).filter(i => i !== preferred)]
  for (const i of order) {
    const scene = scenes[i]
    if (scene && sourceTime >= scene.start - 1e-6 && sourceTime < scene.end + 1e-6)
      return (offsets[i] ?? 0) + (sourceTime - scene.start) / (scene.speed || 1)
  }
  return null
}

/** Everything the picture shows at one clip time, as fractions of the output frame. */
export function stateAt(plan: CommentaryPlan, clipTime: number): CommentaryState {
  const g = plan.geometry
  const t = clamp(clipTime, 0, plan.total)
  const frame = Math.min(plan.pip_sizes.length - 1, Math.max(0, Math.floor(t * plan.fps + 1e-6)))
  const { local, offset } = sceneAt(plan, t)
  const intro = plan.intro_end > 0 && inside(t, 0, plan.intro_end)
  const focusOn = plan.focus.some(f => inside(t, f.start, f.end))
  const [px, py] = g.pip
  const [sw, sh] = plan.pip_sizes[frame] ?? [g.pip[2], g.pip[3]]
  const pip = intro || focusOn ? null : { x: px / g.w, y: py / g.h, w: sw / g.w, h: sh / g.h }
  // Zoom: the graph's ease per window, summed, toward the moving subject (scene-local time).
  let z = 0, fx = 0, fy = 0, weight = 0
  for (const f of plan.focus) {
    const a = f.start - offset, b = f.end - offset
    if (b <= 0) continue  // windows outside this scene ease to 0 anyway, as in the graph
    const ease = clamp((local - a) / .25) * clamp((b - local) / .2)
    z += (f.zoom - 1) * ease; fx += f.cx * ease; fy += f.cy * ease; weight += ease
  }
  const zoom = { z: 1 + z, x: clamp(fx + .5 * (1 - Math.min(1, weight))), y: clamp(fy + .5 * (1 - Math.min(1, weight))) }
  const flash = plan.flashes.some(at => inside(t, at, at + plan.flash_seconds))
  // The arrow follows the first focus window of this scene, bobbing on the scene's own clock.
  const sceneEnd = plan.scene_offsets.find(o => o > offset + 1e-9) ?? plan.total
  const first = plan.focus.find(f => f.end > offset && f.start < sceneEnd)
  const [ax, ay] = g.arrow
  const arrow = first && inside(t, first.start + .15, first.end)
    ? { x: ax / g.w, y: (ay + g.bob * Math.sin(local * 9)) / g.h } : null
  const beat = plan.beats.find(b => t >= b.t - .08 && t < b.t + .6) ?? null
  const introScale = g.landscape ? 1.06 + .03 * local : 1.04 + .03 * local
  return { frame, intro, introScale, pip, zoom, flash, arrow, beat }
}

/** One-line summary of what drives the camera beats (shown above the preview). */
export function beatSummary(plan: CommentaryPlan): string {
  const reasons = new Map<string, number>()
  for (const beat of plan.beats) reasons.set(beat.reason, (reasons.get(beat.reason) ?? 0) + 1)
  const parts = [...reasons].map(([reason, count]) => `${count} ${reason}`)
  const source = plan.words_source === 'model' ? 'AI picked the words' : plan.words_source === 'fallback' ? 'word lists (no AI model)' : 'no speech'
  return `${parts.length ? parts.join(' · ') : 'no beats'} · ${source}`
}

/** The red arrow polygon of commentary_layout.arrow_image, in a 0..1 box. */
export const ARROW_OUTER = [[.04, .96], [.18, .50], [.32, .64], [.80, .16], [.92, .28], [.44, .76], [.58, .90]] as const
export const ARROW_INNER = ARROW_OUTER.map(([x, y]) => [x + (.5 - x) * .12, y + (.5 - y) * .12] as const)
