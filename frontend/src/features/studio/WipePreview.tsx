import { useEffect, useRef } from 'react'
import { cropAt, frameModeAt, zoomAt, type Draft } from './types'
import { timelineMap } from './timelineMap'

export function wipeAt(segments: ReturnType<typeof timelineMap>, time: number, fps: number) {
  for (let index = 1; index < segments.length; index++) {
    const incoming = segments[index]
    const outgoing = segments[index - 1]
    const type = incoming.scene.cut_transition
    if (type !== 'wipe_left' && type !== 'wipe_up') continue
    const half = (incoming.scene.cut_transition_duration ?? 0) / 2
    const before = Math.floor(Math.min(half, (outgoing.end - outgoing.start) / 2) * fps)
    const after = Math.floor(Math.min(half, (incoming.end - incoming.start) / 2) * fps)
    const cut = Math.round(incoming.start * fps) / fps
    const progress = ((time - cut) * fps + before) / (before + after)
    if (!before || !after || progress < 0 || progress >= 1) continue
    return { outgoing, incoming, type, progress }
  }
}

export default function WipePreview({ wipe, time, src, draft }: {
  wipe: NonNullable<ReturnType<typeof wipeAt>>; time: number; src: string; draft: Draft
}) {
  const top = wipe.type === 'wipe_up'
  const hidden = (1 - wipe.progress) * 100 + '%'
  return <div className="studio-wipe-preview" aria-hidden="true" style={{ position: 'absolute',
    inset: 0, zIndex: 7, pointerEvents: 'none', backgroundColor: draft.canvas_background ?? '#000000' }}>
    <Picture segment={wipe.outgoing} time={time} src={src} draft={draft} />
    <Picture segment={wipe.incoming} time={time} src={src} draft={draft}
      clip={top ? 'inset(' + hidden + ' 0 0 0)' : 'inset(0 0 0 ' + hidden + ')'} />
  </div>
}

function Picture({ segment, time, src, draft, clip }: {
  segment: ReturnType<typeof timelineMap>[number]; time: number; src: string; draft: Draft; clip?: string
}) {
  const player = useRef<HTMLVideoElement>(null)
  const scene = segment.scene
  const at = Math.min(Math.max(scene.start, scene.end - (scene.speed ?? 1) / 30),
    scene.start + Math.max(0, time - segment.mediaStart) * (scene.speed ?? 1))
  const sync = () => {
    const element = player.current
    if (element?.readyState && Math.abs(element.currentTime - at) > .001) element.currentTime = at
  }
  useEffect(sync, [at, src])
  const crop = cropAt(scene, at, draft.crop_x ?? .5)
  const cropped = draft.layout === 'crop' && frameModeAt(scene, at) === 'crop'
  const zoom = cropped ? zoomAt(scene, at) : 1
  return <div style={{ position: 'absolute', inset: 0, clipPath: clip, backgroundColor: draft.canvas_background ?? '#000000' }}>
    <video ref={player} src={src} muted playsInline preload="auto" onLoadedMetadata={sync} style={{
      width: '100%', height: '100%', minHeight: 0, objectFit: cropped ? 'cover' : 'contain', objectPosition: crop * 100 + '% 50%',
      opacity: scene.video_opacity ?? 1,
      transform: 'translate(' + (scene.video_x ?? 0) * 100 + '%, ' + (scene.video_y ?? 0) * 100 +
        '%) rotate(' + (scene.video_rotation ?? 0) + 'deg) scale(' + (scene.video_scale_x ?? scene.video_scale ?? 1) +
        ', ' + (scene.video_scale_y ?? scene.video_scale ?? 1) + ') translateX(' + (crop - .5) * (1 - zoom) * 100 + '%) scale(' + zoom + ')',
    }} />
  </div>
}
