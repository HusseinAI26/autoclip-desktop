import { useEffect, useState } from 'react'
import { t } from '../../i18n'
import { studioApi } from './api'
import { titleDesignThumbnails, titlePresets } from './titlePresets'
import type { GenerationOptions } from './types'

/** The hook text burned on every clip: on/off, design, colours, size, position, time on screen. */
export type HookLook = Pick<GenerationOptions, 'hook_design' | 'hook_accent' | 'hook_color' | 'hook_plate' | 'hook_scale' | 'hook_y' | 'hook_duration'>

export const DEFAULT_HOOK_LOOK: Required<HookLook> = {
  hook_design: 'plain', hook_accent: null, hook_color: '#FFFFFF', hook_plate: false, hook_scale: 1, hook_y: .12, hook_duration: 4,
}

const ARTWORK = new Set(['comic', 'neon', 'arena', 'editorial', 'pixel', 'frosted', 'custom'])
const TILE_ARTWORK = ['custom', 'comic', 'neon', 'arena', 'pixel', 'editorial', 'frosted'] as const
export const HOOK_POSITIONS = [['Top', .12], ['Middle', .38], ['Lower', .62]] as const

export default function HookStylePanel({ enabled, onEnabled, value, onChange, frame }: {
  enabled: boolean
  onEnabled: (on: boolean) => void
  value: Required<HookLook>
  onChange: (next: Required<HookLook>) => void
  frame?: string | null
}) {
  const set = (patch: Partial<HookLook>) => onChange({ ...value, ...patch } as Required<HookLook>)
  const artwork = ARTWORK.has(value.hook_design)
  const [preview, setPreview] = useState<string>()
  useEffect(() => {
    if (!enabled || !artwork || !studioApi.hookPreview) { setPreview(undefined); return }
    let gone = false
    let url: string | undefined
    const timer = window.setTimeout(() => {
      studioApi.hookPreview!(t('This is your hook'), value).then(blob => {
        if (gone) return
        url = URL.createObjectURL(blob)
        setPreview(url)
      }).catch(() => { if (!gone) setPreview(undefined) })
    }, 250)
    return () => { gone = true; window.clearTimeout(timer); if (url) URL.revokeObjectURL(url) }
  }, [enabled, artwork, value])

  // Plan 6: every style tile is drawn on a frame from your own video (artwork by the exporter's renderer).
  const [tiles, setTiles] = useState<Record<string, string>>({})
  useEffect(() => {
    if (!enabled || !frame || !studioApi.hookPreview) { setTiles({}); return }
    let gone = false
    const urls: string[] = []
    const timer = window.setTimeout(async () => {
      for (const design of TILE_ARTWORK) {
        try {
          const blob = await studioApi.hookPreview!(t('Your hook'), { ...value, hook_design: design, hook_accent: design === value.hook_design ? value.hook_accent : null, hook_scale: 1, hook_y: .38 })
          if (gone) return
          const url = URL.createObjectURL(blob)
          urls.push(url)
          setTiles(current => ({ ...current, [design]: url }))
        } catch { /* the stock thumbnail stays */ }
      }
    }, 400)
    return () => { gone = true; window.clearTimeout(timer); urls.forEach(url => URL.revokeObjectURL(url)); setTiles({}) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, frame, value.hook_color, value.hook_plate])

  return <section className="gc-hook" aria-label={t('Hook text on the video')}>
    <label className="gc-processing-toggle gc-hook__switch">
      <input type="checkbox" checked={enabled} onChange={event => onEnabled(event.target.checked)} /> {t('Hook text on the video')}
    </label>
    <p className="gc-muted">{t('The short line the AI writes for each clip, shown at the start. Applies to every clip; you can change or hide it per clip later.')}</p>
    {enabled && <>
      <div className="gc-hook__styles" role="radiogroup" aria-label={t('Hook style')}>
        {titlePresets.map(preset => <button type="button" key={preset.value} role="radio" aria-checked={value.hook_design === preset.value}
          aria-pressed={value.hook_design === preset.value} onClick={() => set({ hook_design: preset.value, hook_accent: null })}>
          {frame && (tiles[preset.value] || !ARTWORK.has(preset.value))
            ? <span className="gc-hook__tile">
              <img className="gc-hook__tile-frame" src={frame} alt="" />
              {tiles[preset.value]
                ? <img className="gc-hook__tile-art" src={tiles[preset.value]} alt="" />
                : <span className={`gc-hook__tile-text gc-hook__sample--${preset.value}`}>{t('Your hook')}</span>}
            </span>
            : titleDesignThumbnails[preset.value]
              ? <img src={titleDesignThumbnails[preset.value]} alt="" />
              : <span className={`gc-hook__sample gc-hook__sample--${preset.value}`}>Aa</span>}
          <span>{t(preset.label)}</span>
        </button>)}
      </div>
      <div className="gc-hook__row">
        {value.hook_design === 'custom' && <>
          <label>{t('Text color')} <input type="color" aria-label={t('Text color')} value={value.hook_color} onChange={e => set({ hook_color: e.target.value.toUpperCase() })} /></label>
          <label><input type="checkbox" checked={value.hook_plate} onChange={e => set({ hook_plate: e.target.checked })} /> {t('Background box')}</label>
        </>}
        {artwork && value.hook_design !== 'custom' && <label>{t('Accent color')} <input type="color" aria-label={t('Accent color')}
          value={value.hook_accent || '#DFFF00'} onChange={e => set({ hook_accent: e.target.value.toUpperCase() })} /></label>}
        {!artwork && <span className="gc-muted">{t('Basic styles use white text. Pick an artwork style or Custom title for colours.')}</span>}
      </div>
      <label className="gc-hook__range">{t('Size')} {Math.round(value.hook_scale * 100)}%
        <input type="range" min={.5} max={2} step={.05} aria-label={t('Hook size')} value={value.hook_scale} onChange={e => set({ hook_scale: Number(e.target.value) })} /></label>
      <div className="gc-hook__row" role="radiogroup" aria-label={t('Hook position')}>
        <span>{t('Position')}</span>
        {HOOK_POSITIONS.map(([label, y]) => <button type="button" key={label} role="radio" aria-checked={Math.abs(value.hook_y - y) < .01}
          aria-pressed={Math.abs(value.hook_y - y) < .01} className="gc-hook__chip" onClick={() => set({ hook_y: y })}>{t(label)}</button>)}
      </div>
      <label className="gc-hook__range">{t('Time on screen')} {value.hook_duration} s
        <input type="range" min={1} max={10} step={.5} aria-label={t('Hook time on screen')} value={value.hook_duration} onChange={e => set({ hook_duration: Number(e.target.value) })} /></label>
      <div className="gc-hook__preview" aria-label={t('Hook preview')}>
        {frame && <img className="gc-hook__frame" src={frame} alt="" />}
        {artwork
          ? preview && <img className="gc-hook__art" src={preview} alt={t('Hook preview')} />
          : <span className={`gc-hook__text gc-hook__sample--${value.hook_design}`}
            style={{ top: `${value.hook_y * 100}%`, fontSize: `${Math.round(22 * value.hook_scale)}px` }}>{t('This is your hook')}</span>}
      </div>
    </>}
  </section>
}
