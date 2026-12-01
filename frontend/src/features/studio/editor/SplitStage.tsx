import { useEffect, useRef, useState } from 'react'
import { t } from '../../../i18n'
import { studioApi } from '../api'
import LayoutBoxEditor from '../LayoutBoxEditor'
import { showRect, splitPlan, type Box, type SplitPlan, type Size } from '../splitLayout'
import type { Draft, GenerationOptions } from '../types'

/** Plan 2: the camera/gameplay split of a Stream or Gaming clip, as the exporter computes it
 * (clip_layout.split_plan). null for every other layout. */
export function editorSplit(draft: Draft, source: Size): (SplitPlan & { region: Box }) | null {
  const region = draft.facecam_region
  if (draft.aspect !== 'portrait' || !region || (draft.clip_layout !== 'stream_facecam' && draft.clip_layout !== 'gaming_facecam')) return null
  const options = draft.generation_options
  const stream = draft.clip_layout === 'stream_facecam'
  const share = options && (options.clip_type === 'stream' || options.clip_type === 'gaming') ? options.stream_camera_share ?? .5 : stream ? .5 : .3
  return { ...splitPlan(region, options?.stream_gameplay_region ?? null, share, source), region }
}

/** Two synced copies of the source, each cropped exactly like the export. */
export function SplitVideo({ src, time, playing, plan, region, filter }: {
  src: string; time: number; playing: boolean; plan: SplitPlan; region: Box; filter?: string
}) {
  const camera = useRef<HTMLVideoElement>(null)
  const game = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    for (const element of [camera.current, game.current]) {
      if (!element?.readyState) continue
      if (Math.abs(element.currentTime - time) > (playing ? .25 : .001)) element.currentTime = time
    }
  }, [src, time, playing])
  useEffect(() => {
    for (const element of [camera.current, game.current]) {
      if (!element) continue
      if (playing) void element.play().catch(() => {})
      else element.pause()
    }
  }, [playing])
  const sync = (element: HTMLVideoElement | null) => { if (element) element.currentTime = time }
  const hide = plan.hideCamera ? region : null
  return <div className="lb-picture ac-ed-split" aria-hidden="true" data-share={plan.share.toFixed(3)} style={{ position: 'absolute', inset: 0, border: 0, borderRadius: 0, aspectRatio: 'auto' }}>
    <div className="lb-part" style={{ height: plan.share * 100 + '%' }}>
      <video ref={camera} src={src} muted playsInline preload="auto" onLoadedMetadata={() => sync(camera.current)} style={{ ...showRect(plan.camera), filter }} />
    </div>
    <div className="lb-part" style={{ height: (1 - plan.share) * 100 + '%' }}>
      <video ref={game} src={src} muted playsInline preload="auto" onLoadedMetadata={() => sync(game.current)} style={{ ...showRect(plan.game), filter }} />
      {hide && <span className="lb-hide" style={{
        left: (hide[0] - plan.game[0]) / plan.game[2] * 100 + '%', top: (hide[1] - plan.game[1]) / plan.game[3] * 100 + '%',
        width: hide[2] / plan.game[2] * 100 + '%', height: hide[3] / plan.game[3] * 100 + '%',
      }} />}
    </div>
  </div>
}

/** Move/resize the camera and gameplay boxes and pick the split; changes go to the draft (saved with Save). */
export function LayoutPanel({ projectId, draft, time, source, onPatch, onClose }: {
  projectId: string; draft: Draft; time: number; source: Size
  onPatch: (changes: Partial<Draft>) => void; onClose: () => void
}) {
  const [saved, setSaved] = useState('')
  const plan = editorSplit(draft, source)
  if (!plan) return null
  const options = (draft.generation_options ?? { version: 1, clip_type: draft.clip_layout === 'gaming_facecam' ? 'gaming' : 'stream' }) as GenerationOptions
  const withOptions = (changes: Partial<GenerationOptions>) => onPatch({ generation_options: { ...options, ...changes } })
  const remember = async () => {
    if (!options.layout_key) return
    try {
      await studioApi.saveLayoutMemory({ key: options.layout_key, clip_type: options.clip_type === 'gaming' ? 'gaming' : 'stream',
        camera: plan.region, gameplay: options.stream_gameplay_region ?? null, share: plan.share })
      setSaved(t('Saved for this channel.'))
    } catch { setSaved(t('Could not save the layout.')) }
  }
  return <div className="ac-ed-layout" role="dialog" aria-label={t('Layout')}>
    <div className="ac-ed-layout__head"><strong>{t('Camera and gameplay layout')}</strong>
      <button type="button" className="ed-btn" onClick={onClose}>{t('Done')}</button></div>
    <LayoutBoxEditor frame={studioApi.sourceFrame(projectId, time)} source={source} camera={plan.region}
      gameplay={options.stream_gameplay_region ?? null} share={plan.share}
      onCamera={box => onPatch({ facecam_region: box })}
      onGameplay={box => withOptions({ stream_gameplay_region: box })}
      onShare={share => withOptions({ stream_camera_share: share, clip_type: options.clip_type === 'gaming' ? 'gaming' : 'stream' })}
      note={t('The preview and the exported file use these boxes. Press Save to keep them.')} />
    {options.layout_key && <p><button type="button" className="ed-btn" onClick={() => void remember()}>{t('Use this layout for this channel next time')}</button> <span className="gc-muted" role="status">{saved}</span></p>}
  </div>
}
