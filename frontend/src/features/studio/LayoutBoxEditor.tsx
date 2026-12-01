import { useRef, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { t } from '../../i18n'
import { SPLITS, clampBox, showRect, splitPlan, type Box, type Size } from './splitLayout'

type Drag = { id: number; kind: 'camera' | 'gameplay'; handle: 'move' | 'nw' | 'ne' | 'sw' | 'se'; x: number; y: number; box: Box; w: number; h: number }

/** Plan 2: the facecam (and optional gameplay) box drawn on a real frame of the video.
 * Drag a box to move it, drag a corner to resize it. The 9:16 picture beside it is what the
 * exported file shows (same arithmetic as the exporter). */
export default function LayoutBoxEditor({ frame, source, camera, gameplay, share, onCamera, onGameplay, onShare, note, mode = 'split' }: {
  /** 'camera': clip type 6 (commentary) only needs the camera box — no split, no gameplay box. */
  mode?: 'split' | 'camera'
  frame: string | null; source: Size; camera: Box; gameplay: Box | null; share: number
  onCamera: (box: Box) => void; onGameplay: (box: Box | null) => void; onShare: (share: number) => void; note?: string
}) {
  const drag = useRef<Drag | null>(null)
  const plan = splitPlan(camera, gameplay, share, source)
  const start = (kind: Drag['kind'], handle: Drag['handle']) => (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0) return
    const stage = event.currentTarget.closest('.lb-stage')?.getBoundingClientRect()
    if (!stage?.width || !stage.height) return
    event.preventDefault(); event.stopPropagation()
    drag.current = { id: event.pointerId, kind, handle, x: event.clientX, y: event.clientY,
      box: kind === 'camera' ? camera : gameplay ?? plan.game, w: stage.width, h: stage.height }
    try { (event.currentTarget.closest('.lb-stage') as HTMLElement | null)?.setPointerCapture(event.pointerId) } catch { /* synthetic pointers */ }
  }
  const move = (event: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current
    if (!d || d.id !== event.pointerId) return
    const dx = (event.clientX - d.x) / d.w, dy = (event.clientY - d.y) / d.h
    const [x, y, w, h] = d.box
    const next: Box = d.handle === 'move' ? [x + dx, y + dy, w, h]
      : d.handle === 'se' ? [x, y, w + dx, h + dy]
        : d.handle === 'sw' ? [x + dx, y, w - dx, h + dy]
          : d.handle === 'ne' ? [x, y + dy, w + dx, h - dy]
            : [x + dx, y + dy, w - dx, h - dy]
    const fixed = d.handle === 'move' ? clampBox(next) : clampBox(edgeClamp(next))
    if (d.kind === 'camera') onCamera(fixed); else onGameplay(fixed)
  }
  const end = () => { drag.current = null }
  const nudge = (kind: Drag['kind'], box: Box) => (event: KeyboardEvent) => {
    const step: Record<string, [number, number]> = { ArrowLeft: [-.005, 0], ArrowRight: [.005, 0], ArrowUp: [0, -.005], ArrowDown: [0, .005] }
    const delta = step[event.key]
    if (!delta) return
    event.preventDefault()
    const next = clampBox(event.shiftKey ? [box[0], box[1], box[2] + delta[0], box[3] + delta[1]] : [box[0] + delta[0], box[1] + delta[1], box[2], box[3]])
    if (kind === 'camera') onCamera(next); else onGameplay(next)
  }
  const boxStyle = (box: Box): CSSProperties => ({ left: box[0] * 100 + '%', top: box[1] * 100 + '%', width: box[2] * 100 + '%', height: box[3] * 100 + '%' })
  const handles = (kind: Drag['kind']) => (['nw', 'ne', 'sw', 'se'] as const).map(corner =>
    <span key={corner} className={`lb-handle lb-handle--${corner}`} onPointerDown={start(kind, corner)} />)
  return <div className="lb">
    {mode === 'split' && <div className="lb-splits" role="group" aria-label={t('Split')}>
      <span>{t('Split (camera / gameplay)')}</span>
      {SPLITS.map(split => <button key={split.label} type="button" aria-pressed={Math.abs(share - split.share) < .001}
        onClick={() => onShare(split.share)}>{split.label}</button>)}
    </div>}
    <div className="lb-row">
      <div className="lb-source">
        <div className="lb-stage" style={{ aspectRatio: `${source[0]} / ${source[1]}` }} onPointerMove={move} onPointerUp={end} onLostPointerCapture={end}>
          {frame ? <img src={frame} alt={t('Video frame')} draggable={false} referrerPolicy="no-referrer" /> : <div className="lb-noframe">{t('Preview image unavailable')}</div>}
          {mode === 'split' && <div className="lb-box lb-box--game lb-box--used" style={boxStyle(plan.game)} aria-hidden="true" />}
          {gameplay && <div role="button" tabIndex={0} aria-label={t('Gameplay box')} className="lb-box lb-box--game" style={boxStyle(gameplay)}
            onPointerDown={start('gameplay', 'move')} onKeyDown={nudge('gameplay', gameplay)}><b>{t('Gameplay')}</b>{handles('gameplay')}</div>}
          <div role="button" tabIndex={0} aria-label={t('Camera box')} data-box={camera.map(v => v.toFixed(3)).join(',')}
            className="lb-box lb-box--camera" style={boxStyle(camera)}
            onPointerDown={start('camera', 'move')} onKeyDown={nudge('camera', camera)}><b>{t('Camera')}</b>{handles('camera')}</div>
        </div>
        <p className="gc-muted">{note ?? t('Drag the red box onto the facecam. Drag a corner to resize it.')}</p>
        {mode === 'split' && <label className="gc-processing-toggle"><input type="checkbox" checked={!!gameplay}
          onChange={event => onGameplay(event.target.checked ? plan.game : null)} /> {t('Choose the gameplay area myself')}</label>}
      </div>
      {mode === 'camera' ? <div className="lb-result lb-result--camera">
        <div className="lb-float" style={{ aspectRatio: `${source[0]} / ${source[1]}` }}>
          {frame && <img src={frame} alt="" draggable={false} referrerPolicy="no-referrer" />}
          <span className="lb-float__cam" style={{ aspectRatio: `${camera[2] * source[0]} / ${camera[3] * source[1]}` }}>
            {frame && <img src={frame} alt="" draggable={false} referrerPolicy="no-referrer" style={{ width: `${100 / camera[2]}%`, left: `${-camera[0] / camera[2] * 100}%`, top: `${-camera[1] / camera[3] * 100}%` }} />}
          </span>
        </div>
        <p className="gc-muted">{t('Result: your camera floats over the gameplay')}</p>
      </div> : <div className="lb-result">
        <SplitPicture frame={frame} camera={plan.camera} game={plan.game} share={plan.share} hide={plan.hideCamera ? camera : null} />
        <p className="gc-muted">{t('Result (9:16)')}</p>
      </div>}
    </div>
  </div>
}

function edgeClamp(box: Box): Box {
  const [x, y, w, h] = box
  const left = Math.max(0, x), top = Math.max(0, y)
  return [left, top, Math.min(1, x + w) - left, Math.min(1, y + h) - top]
}

/** The vertical output: camera part on top, gameplay part below, from one still frame. */
export function SplitPicture({ frame, camera, game, share, hide, children }: {
  frame: string | null; camera: Box; game: Box; share: number; hide?: Box | null; children?: ReactNode
}) {
  return <div className="lb-picture" data-share={share.toFixed(3)}>
    <div className="lb-part" style={{ height: share * 100 + '%' }}>
      {frame && <img src={frame} alt="" draggable={false} referrerPolicy="no-referrer" style={showRect(camera)} />}
    </div>
    <div className="lb-part" style={{ height: (1 - share) * 100 + '%' }}>
      {frame && <img src={frame} alt="" draggable={false} referrerPolicy="no-referrer" style={showRect(game)} />}
      {hide && <span className="lb-hide" style={{
        left: (hide[0] - game[0]) / game[2] * 100 + '%', top: (hide[1] - game[1]) / game[3] * 100 + '%',
        width: hide[2] / game[2] * 100 + '%', height: hide[3] / game[3] * 100 + '%',
      }} />}
    </div>
    {children}
  </div>
}
