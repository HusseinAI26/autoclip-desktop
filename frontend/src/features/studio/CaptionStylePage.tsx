import { useEffect, useState, type ReactNode } from 'react'
import { t } from '../../i18n'
import { studioApi } from './api'
import { SplitPicture } from './LayoutBoxEditor'
import type { Box } from './splitLayout'
import type { GenerationOptions } from './types'
import { LOOK_LABELS, READY_LOOKS, lookCss, type Look } from './looks'

type Font = GenerationOptions['caption_font']
type Mode = GenerationOptions['caption_mode']
type Position = [number, number] | null

export type CaptionSettings = Pick<GenerationOptions, 'caption_font' | 'caption_mode' | 'highlight_color' | 'caption_position' | 'captions' | 'caption_size'>
export type CaptionFont = { id: Font; label: string; available: boolean; family: string; italic: boolean }

const colors = [
  ['Yellow', '#FFD700'], ['Pink', '#FF55A6'], ['Cyan', '#37DFFF'],
  ['Orange', '#FF8A26'], ['Green', '#32CD32'], ['White', '#FFFFFF'],
]
const within = (value: number) => Math.min(.95, Math.max(.05, value))

export default function CaptionStylePage({ enabled, font, onFont, mode, onMode, color, onColor, position, onPosition, banner, streamShare, split, layoutEditor,
  size = 1, onSize, look = 'original', onLook, lookFrame }: {
  enabled: boolean; font: Font; onFont: (value: Font) => void
  mode: Mode; onMode: (value: Mode) => void; color: string; onColor: (value: string) => void
  position: Position; onPosition: (value: Position) => void; banner: boolean; streamShare?: number
  /** Plan 2: the real camera/gameplay picture under the caption preview (same math as the export). */
  split?: { frame: string | null; camera: Box; game: Box; share: number; hideCamera: boolean }
  layoutEditor?: ReactNode
  /** Plan 3: caption size and colour look reach every clip; looks preview a real frame through the export chain. */
  size?: number; onSize?: (value: number) => void
  look?: Look; onLook?: (value: Look) => void; lookFrame?: string | null
}) {
  const [fonts, setFonts] = useState<CaptionFont[]>([])
  const [preview, setPreview] = useState('')
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [dragging, setDragging] = useState(false)
  // Same rule as the exporter (packaging_render.caption_anchor): anywhere inside the 5 % safe margin.
  const [x, y] = position ?? [.5, streamShare == null ? .74 : .76]
  const displayY = banner && y > .82 ? .79 : y
  const align = x < .3 ? 'start' : x > .7 ? 'end' : 'center'
  useEffect(() => {
    const controller = new AbortController()
    studioApi.captionFonts(controller.signal).then(setFonts).catch(() => {})
    return () => controller.abort()
  }, [])
  useEffect(() => {
    if (dragging) return
    const controller = new AbortController()
    let objectUrl = ''
    const request = setTimeout(() => {
      setStatus('loading')
      studioApi.captionPreview({
        caption_font: font, caption_mode: mode, highlight_color: color,
        caption_position: [x, displayY], captions: enabled, caption_size: size,
      }, controller.signal).then(blob => {
        if (controller.signal.aborted) return
        objectUrl = URL.createObjectURL(blob)
        setPreview(objectUrl)
        setStatus('ready')
      }).catch(() => { if (!controller.signal.aborted) setStatus('error') })
    }, 180)
    return () => {
      clearTimeout(request)
      controller.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [color, displayY, dragging, enabled, font, mode, x, size])

  const picked = fonts.find(option => option.id === font)
  return <>{layoutEditor}<div className="gc-caption-style">
    <div>
      <div className="gc-caption-stage" onPointerMove={event => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
        const rect = event.currentTarget.getBoundingClientRect()
        if (rect.width && rect.height) onPosition([
          within((event.clientX - rect.left) / rect.width), within((event.clientY - rect.top) / rect.height),
        ])
      }} onLostPointerCapture={() => setDragging(false)}>
        {split && <SplitPicture frame={split.frame} camera={split.camera} game={split.game} share={split.share} hide={null} />}
        {preview && status === 'ready' && <video aria-label={t('Caption preview')} src={preview} autoPlay loop muted playsInline
          onError={() => setStatus('error')} />}
        {streamShare != null && !split?.frame && <div className="gc-split-guide" aria-hidden="true">
          <div className="gc-split-camera" style={{ height: streamShare * 100 + '%' }}><span>{t('Camera {{share}}%', { share: Math.round(streamShare * 100) })}</span></div>
          <div className="gc-split-game" style={{ height: (1 - streamShare) * 100 + '%' }}><span>{t('Gameplay {{share}}%', { share: Math.round((1 - streamShare) * 100) })}</span></div>
        </div>}
        <button type="button" className="gc-caption-handle" aria-label={t('Caption position')} data-align={align}
          data-position={`${x.toFixed(2)},${displayY.toFixed(2)}`}
          style={{ left: x * 100 + '%', top: displayY * 100 + '%' }}
          onPointerDown={event => {
            event.currentTarget.parentElement?.setPointerCapture(event.pointerId)
            setDragging(true)
          }}
          onKeyDown={event => {
            const move: Record<string, [number, number]> = { ArrowLeft: [-.02, 0], ArrowRight: [.02, 0], ArrowUp: [0, -.02], ArrowDown: [0, .02] }
            const delta = move[event.key]
            if (delta) {
              event.preventDefault()
              onPosition([within(x + delta[0]), within(displayY + delta[1])])
            }
          }} />
      </div>
      <p className="gc-muted" role="status">{status === 'error' ? t('Caption preview unavailable') :
        status === 'loading' ? t('Rendering caption preview…') : enabled ? t('Sample caption timing') : t('Captions are off')}</p>
    </div>
    <div className="gc-timing">
      <div role="group" aria-label={t('Caption animation')} className="gc-caption-mode">
        {(['word_pop', 'karaoke'] as const).map(option => <button type="button" key={option} aria-pressed={mode === option}
          onClick={() => onMode(option)}>{option === 'word_pop' ? 'Word Pop' : 'Karaoke'}</button>)}
      </div>
      <label>{t('Font')} <select value={font} onChange={event => onFont(event.target.value as Font)}>
        {!fonts.length && <option value={font}>{font}</option>}
        {fonts.map(option => <option key={option.id} value={option.id} disabled={!option.available && option.id !== font}>
          {option.label}{!option.available ? ' · ' + t('Unavailable') : ''}
        </option>)}
      </select></label>
      {picked && !picked.available && <p className="gc-muted">{t('Font fallback: {{font}}', { font: picked.family })}</p>}
      <div role="group" aria-label={t('Highlight color')} className="gc-caption-colors">
        {colors.map(([name, value]) => <button type="button" title={t(name)} aria-label={t(name)} key={value}
          aria-pressed={value.toUpperCase() === color.toUpperCase()} style={{ background: value }} onClick={() => onColor(value)} />)}
        <input type="color" aria-label={t('Custom color')} value={color} onChange={event => onColor(event.target.value)} />
      </div>
      {onSize && <label className="gc-caption-size">{t('Caption size')} <output>{Math.round(size * 100)}%</output>
        <input type="range" min={.6} max={1.6} step={.05} value={size} aria-label={t('Caption size')}
          onChange={event => onSize(Number(event.target.value))} /></label>}
      <button type="button" className="gc-back" onClick={() => onPosition(null)}>{t('Reset position')}</button>
    </div>
  </div>
  {onLook && <LookPicker look={look} onLook={onLook} frame={lookFrame ?? null} />}</>
}

/** Plan 3: Cinematic / Gaming / Warm / Clean with a before/after of a real frame, drawn by the export's own filters. */
function LookPicker({ look, onLook, frame }: { look: Look; onLook: (value: Look) => void; frame: string | null }) {
  const [previews, setPreviews] = useState<Record<string, string>>({})
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  useEffect(() => {
    if (!frame) { setStatus('idle'); return }
    let live = true
    setStatus('loading')
    void (async () => {
      const data = frame.startsWith('data:') ? frame : await fetch(frame).then(response => response.blob()).then(blob => new Promise<string>((resolve, reject) => {
        const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsDataURL(blob)
      }))
      const result = await studioApi.lookPreview(data)
      if (live) { setPreviews(result.previews); setStatus('ready') }
    })().catch(() => { if (live) setStatus('error') })
    return () => { live = false }
  }, [frame])
  return <div className="gc-looks">
    <p className="gc-looks__title">{t('Look')} <span className="gc-muted">{t('Colour grade for every clip. You can change it per clip in the editor.')}</span></p>
    {look !== 'original' && previews[look] && previews.original && <div className="gc-look-compare" aria-label={t('Before and after')}>
      <figure><img src={previews.original} alt={t('Before')} /><figcaption>{t('Before')}</figcaption></figure>
      <figure><img src={previews[look]} alt={t('After')} /><figcaption>{t(LOOK_LABELS[look])}</figcaption></figure>
    </div>}
    <div role="group" aria-label={t('Look')} className="gc-look-list">
      {READY_LOOKS.map(value => <button type="button" key={value} aria-pressed={look === value} onClick={() => onLook(value)}>
        {previews[value] ? <img src={previews[value]} alt="" /> : <span className="gc-look-swatch" style={{ filter: lookCss(value) }} />}
        <small>{t(LOOK_LABELS[value])}</small>
      </button>)}
    </div>
    {status === 'loading' && <p className="gc-muted" role="status">{t('Drawing look previews…')}</p>}
    {status === 'error' && <p className="gc-muted" role="status">{t('Look previews are unavailable; the look still applies to the export.')}</p>}
  </div>
}
