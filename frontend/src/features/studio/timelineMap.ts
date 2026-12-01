import type { Scene } from './types'

export function sceneFrames(scene: Scene) {
  const exact = (scene.end - scene.start) * 30 / (scene.speed ?? 1)
  const whole = Math.floor(exact)
  return Math.max(1, exact - whole === .5 ? whole + whole % 2 : Math.round(exact))
}

export function timelineMap(scenes: Scene[]) {
  let endFrame = 0
  return scenes.map((scene, index) => {
    const start = endFrame / 30
    const mediaStart = (endFrame + (scene.gap_before_frames ?? 0)) / 30
    const frames = sceneFrames(scene)
    const mediaEnd = mediaStart + frames / 30
    endFrame += frames + (scene.freeze_frames ?? 0) + (scene.gap_before_frames ?? 0) + (scene.gap_after_frames ?? 0)
    return { scene, index, start, end: endFrame / 30, mediaStart, mediaEnd }
  })
}

export function timelineSeek(segments: ReturnType<typeof timelineMap>, time: number) {
  const last = segments[segments.length - 1]
  if (!last || !Number.isFinite(time)) return
  const clamped = Math.max(0, Math.min(last.end, time))
  const segment = segments.find(item => clamped < item.end) ?? last
  return { index: segment.index, time: Math.min(segment.scene.end, segment.scene.start + Math.max(0, clamped - segment.mediaStart) * (segment.scene.speed ?? 1)) }
}

