import { useEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { t } from '../../../i18n'
import { studioApi } from '../api'
import { ARROW_INNER, ARROW_OUTER, clipTimeOf, stateAt, type CommentaryPlan } from '../commentaryPlan'
import type { Draft } from '../types'

/** 1.7.0: is this draft a Commentary (floating cam) clip the editor should preview live? */
export function isCommentary(draft: Draft | undefined | null): boolean {
  return !!draft && draft.clip_layout === 'commentary_cam' && !!draft.facecam_region && draft.scenes.length > 0
}

/** The plan for the current cut, re-asked (debounced) when the cut, the camera box or the size changes. */
export function useCommentaryPlan(projectId: string, draft: Draft | undefined | null, enabled: boolean) {
  const [plan, setPlan] = useState<CommentaryPlan | null>(null)
  const [error, setError] = useState('')
  const key = useMemo(() => draft ? JSON.stringify([draft.id, draft.aspect, draft.canvas_size, draft.facecam_region,
    draft.scenes.map(s => [s.start, s.end, s.speed ?? 1, s.freeze_frames ?? 0, s.gap_before_frames ?? 0, s.gap_after_frames ?? 0])]) : '',
  [draft])
  const latest = useRef(draft)
  latest.current = draft
  const on = enabled && isCommentary(draft)
  useEffect(() => {
    if (!on || !latest.current) { setPlan(null); return }
    let live = true
    const timer = setTimeout(() => {
      if (latest.current) studioApi.commentaryPlan(projectId, latest.current)
        .then(value => { if (live) { setPlan(value); setError('') } })
        .catch(() => { if (live) setError(t('The live effects preview is not available; the exported file still has them.')) })
    }, 350)
    return () => { live = false; clearTimeout(timer) }
  }, [projectId, key, on])
  return { plan, error }
}

/** Show the source rectangle [x, y, w, h] (source pixels) stretched over its whole box. */
function rectView(x: number, y: number, w: number, h: number, source: [number, number]): CSSProperties {
  const [sw, sh] = source
  return { position: 'absolute', maxWidth: 'none', maxHeight: 'none', objectFit: 'fill',
    width: sw / w * 100 + '%', height: sh / h * 100 + '%', left: -x / w * 100 + '%', top: -y / h * 100 + '%' }
}

/** The centred part of a rectangle with the given aspect (what scale=increase + crop keeps). */
function coverPart(x: number, y: number, w: number, h: number, aspect: number): [number, number, number, number] {
  return w / h > aspect ? [x + (w - h * aspect) / 2, y, h * aspect, h] : [x, y + (h - w / aspect) / 2, w, w / aspect]
}

const pct = (value: number) => value * 100 + '%'

/** Live Commentary preview: gameplay with the old camera blurred, the floating camera with the
 * blue ring beating on the plan's moments, the focus push-in with the red arrow, the flash and
 * the full-camera intro — all read from the export's own plan at the playing frame. */
export function CommentaryStage({ src, media, draft, selected, playing, time, filter, plan }: {
  src: string; media: RefObject<HTMLVideoElement | null>; draft: Draft; selected: number; playing: boolean
  time: number; filter?: string; plan: CommentaryPlan
}) {
  const game = useRef<HTMLVideoElement>(null)
  const cam = useRef<HTMLVideoElement>(null)
  const introVideo = useRef<HTMLVideoElement>(null)
  const introBack = useRef<HTMLVideoElement>(null)
  const layers = {
    zoom: useRef<HTMLDivElement>(null), flash: useRef<HTMLDivElement>(null), pip: useRef<HTMLDivElement>(null),
    ring: useRef<HTMLDivElement>(null), arrow: useRef<HTMLDivElement>(null), intro: useRef<HTMLDivElement>(null),
    introFit: useRef<HTMLDivElement>(null),
  }
  const videos = [game, cam, introVideo, introBack]
  const g = plan.geometry
  const [cw, ch, cx, cy] = g.camera
  const source = g.source

  // Keep the helper videos on the main video's frame (the main video plays the sound).
  useEffect(() => {
    for (const ref of videos) {
      const element = ref.current
      if (!element?.readyState) continue
      if (Math.abs(element.currentTime - time) > (playing ? .25 : .001)) element.currentTime = time
    }
  }, [src, time, playing])   
  useEffect(() => {
    for (const ref of videos) {
      const element = ref.current
      if (!element) continue
      if (playing) void element.play().catch(() => {})
      else element.pause()
    }
  }, [playing])   

  // Draw every frame from the plan (refs, no React re-render per frame).
  useEffect(() => {
    let handle = 0
    const draw = () => {
      const element = media.current
      const clip = element ? clipTimeOf(draft.scenes, plan.scene_offsets, element.currentTime, selected) : null
      const state = stateAt(plan, clip ?? 0)
      const set = (ref: RefObject<HTMLElement | null>, style: Partial<CSSStyleDeclaration>) => { if (ref.current) Object.assign(ref.current.style, style) }
      set(layers.zoom, { transform: `translate(${-(state.zoom.z - 1) * state.zoom.x * 100}%, ${-(state.zoom.z - 1) * state.zoom.y * 100}%) scale(${state.zoom.z})` })
      set(layers.flash, { display: state.flash ? 'block' : 'none' })
      if (state.pip) {
        const scale = state.pip.w / (g.pip[2] / g.w)
        set(layers.pip, { display: 'block', left: pct(state.pip.x), top: pct(state.pip.y), width: pct(state.pip.w), height: pct(state.pip.h) })
        set(layers.ring, { borderWidth: g.thick * scale / g.w * 100 + 'cqw' })
      } else set(layers.pip, { display: 'none' })
      set(layers.arrow, state.arrow ? { display: 'block', left: pct(state.arrow.x), top: pct(state.arrow.y) } : { display: 'none' })
      set(layers.intro, { display: state.intro ? 'block' : 'none' })
      set(layers.introFit, { transform: `scale(${state.introScale})` })
      handle = requestAnimationFrame(draw)
    }
    handle = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(handle)
  }, [plan, draft.scenes, selected, media])   

  const sync = (ref: RefObject<HTMLVideoElement>) => () => { if (ref.current) ref.current.currentTime = time }
  // Gameplay: cover fit (same as scale=increase+crop / centre crop); the old camera spot blurred.
  const coverScale = Math.max(g.w / source[0], g.h / source[1])
  const ox = (g.w - source[0] * coverScale) / 2, oy = (g.h - source[1] * coverScale) / 2
  const patch: CSSProperties = { position: 'absolute', left: pct((ox + cx * coverScale) / g.w), top: pct((oy + cy * coverScale) / g.h),
    width: pct(cw * coverScale / g.w), height: pct(ch * coverScale / g.h), backdropFilter: `blur(${40 * coverScale / g.w * 100}cqw)` }
  const introPart = coverPart(cx, cy, cw, ch, g.w / g.h)
  const fitH = Math.round(g.w * ch / cw / 2) * 2
  const radius = `${g.radius / g.pip[2] * 100}% / ${g.radius / g.pip[3] * 100}%`
  const [r, gr, b] = plan.border_rgb
  const [fr, fg, fb, fa] = plan.flash_rgba
  const video = (ref: RefObject<HTMLVideoElement>, style: CSSProperties) =>
    <video ref={ref} src={src} muted playsInline preload="auto" onLoadedMetadata={sync(ref)} style={{ ...style, filter }} />
  return <div className="ac-ed-commentary" aria-hidden="true" data-words={plan.words_source}
    style={{ position: 'absolute', inset: 0, overflow: 'hidden', containerType: 'size' }}>
    <div ref={layers.zoom} style={{ position: 'absolute', inset: 0, transformOrigin: '0 0' }}>
      {video(game, { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' })}
      <span style={patch} />
      <div ref={layers.flash} style={{ position: 'absolute', inset: 0, display: 'none', background: `rgba(${fr},${fg},${fb},${fa})` }} />
    </div>
    <div ref={layers.pip} style={{ position: 'absolute', overflow: 'hidden', borderRadius: radius, display: 'none' }}>
      {video(cam, rectView(cx, cy, cw, ch, source))}
      <div ref={layers.ring} style={{ position: 'absolute', inset: 0, borderRadius: radius, borderStyle: 'solid', borderColor: `rgb(${r},${gr},${b})` }} />
    </div>
    <div ref={layers.arrow} style={{ position: 'absolute', display: 'none', width: pct(g.arrow[2] / g.w), height: pct(g.arrow[2] / g.h) }}>
      <svg viewBox="0 0 1 1" width="100%" height="100%" preserveAspectRatio="none">
        <polygon points={ARROW_OUTER.map(p => p.join(',')).join(' ')} fill="#fff" />
        <polygon points={ARROW_INNER.map(p => p.join(',')).join(' ')} fill="rgb(236,43,43)" />
      </svg>
    </div>
    <div ref={layers.intro} style={{ position: 'absolute', inset: 0, overflow: 'hidden', display: 'none', background: '#000' }}>
      {g.landscape
        ? <div ref={layers.introFit} style={{ position: 'absolute', inset: 0, overflow: 'hidden', transformOrigin: '50% 50%' }}>
          {video(introVideo, rectView(...introPart, source))}</div>
        : <>
          <div style={{ position: 'absolute', inset: 0, overflow: 'hidden', filter: `blur(${28 / g.w * 100}cqw) brightness(.92)` }}>
            {video(introBack, rectView(...introPart, source))}</div>
          <div style={{ position: 'absolute', left: 0, width: '100%', top: pct((g.h - fitH) / 2 / g.h), height: pct(fitH / g.h) }}>
            <div ref={layers.introFit} style={{ position: 'absolute', inset: 0, overflow: 'hidden', transformOrigin: '50% 50%' }}>
              {video(introVideo, rectView(cx, cy, cw, ch, source))}</div>
          </div>
        </>}
    </div>
  </div>
}
