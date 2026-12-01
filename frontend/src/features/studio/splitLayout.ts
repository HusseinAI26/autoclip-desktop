/** Plan 2: the camera/gameplay split, computed exactly like the exporter
 * (backend/services/studio/clip_layout.py: split_heights, cover_rect, gameplay_rect),
 * so the wizard and editor previews show the same picture as the exported file. */
export type Box = [number, number, number, number] // x, y, width, height as fractions of the source
export type Size = [number, number]

export const SPLITS = [
  { share: .5, label: '50 / 50' },
  { share: .4, label: '40 / 60' },
  { share: .3, label: '30 / 70' },
] as const

export function splitHeights(h: number, share: number): [number, number] {
  const camera = Math.max(2, Math.min(h - 2, Math.round(h * share / 2) * 2))
  return [camera, h - camera]
}

/** The centred part of region that fills an output of size exactly (no bars). */
export function coverRect(region: Box, source: Size, size: Size): Box {
  const [x, y, w, h] = region
  const target = size[0] / size[1]
  const pw = w * source[0], ph = h * source[1]
  if (pw <= 0 || ph <= 0) return region
  if (pw / ph > target) {
    const nw = ph * target / source[0]
    return [x + (w - nw) / 2, y, nw, h]
  }
  const nh = pw / target / source[1]
  return [x, y + (h - nh) / 2, w, nh]
}

/** A window of the output's aspect over the whole source that leaves the camera out if it can. */
export function gameplayRect(camera: Box | null, source: Size, size: Size): Box {
  const target = size[0] / size[1]
  let width: number, height: number, top: number
  if (target * source[1] <= source[0]) { width = target * source[1] / source[0]; height = 1; top = 0 }
  else { width = 1; height = source[0] / target / source[1]; top = (1 - height) / 2 }
  let left = (1 - width) / 2
  if (camera) {
    const [cx, cy, cw, ch] = camera
    if (left < cx + cw && cx < left + width && top < cy + ch && cy < top + height) {
      const options = [cx + cw, cx - width].filter(v => v >= -1e-9 && v <= 1 - width + 1e-9)
      if (options.length) left = options.reduce((a, b) => Math.abs(a - (1 - width) / 2) <= Math.abs(b - (1 - width) / 2) ? a : b)
    }
  }
  return [Math.max(0, Math.min(1 - width, left)), top, width, height]
}

export function overlaps(a: Box, b: Box) {
  return a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3]
}

export type SplitPlan = { share: number; camera: Box; game: Box; hideCamera: boolean }

export function splitPlan(camera: Box, gameplay: Box | null, share: number, source: Size, out: Size = [1080, 1920]): SplitPlan {
  const [cameraH, gameH] = splitHeights(out[1], share)
  const cam = coverRect(camera, source, [out[0], cameraH])
  const game = gameplay ? coverRect(gameplay, source, [out[0], gameH]) : gameplayRect(camera, source, [out[0], gameH])
  return { share: cameraH / out[1], camera: cam, game, hideCamera: overlaps(game, camera) }
}

/** CSS for an image/video element so that `rect` of the source fills its (overflow:hidden) parent. */
export function showRect(rect: Box): Record<string, string> {
  const [x, y, w, h] = rect
  return {
    position: 'absolute', maxWidth: 'none', maxHeight: 'none',
    width: `${100 / w}%`, height: `${100 / h}%`,
    left: `${-x / w * 100}%`, top: `${-y / h * 100}%`,
  }
}

export function clampBox(box: Box, min = .03): Box {
  const w = Math.min(1, Math.max(min, box[2]))
  const h = Math.min(1, Math.max(min, box[3]))
  const x = Math.min(1 - w, Math.max(0, box[0]))
  const y = Math.min(1 - h, Math.max(0, box[1]))
  return [x, y, w, h].map(v => Math.round(v * 10000) / 10000) as Box
}

/** Default camera box when nothing was detected or remembered: bottom-left inset. */
export const FALLBACK_CAMERA: Box = [0, .62, .28, .3]
