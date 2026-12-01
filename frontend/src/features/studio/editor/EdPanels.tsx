import { useState } from 'react'
import presets from '../m11Presets.json'
import { t } from '../../../i18n'
import type { CutTransition, Draft, Scene } from '../types'
import type { TextLayer } from '../TextLayerPanel'
import { ALL_LOOKS, LOOK_LABELS, READY_LOOKS, lookCss, type Look } from '../looks'

// Left-panel tabs of the reference editor (Cards, Stickers, Text, Effects, Transitions) on AutoClip's real
// draft fields: text_layers (M11 presets), scene video effects, draft layout/grade and cut transitions.

type Preset = { id: number; group: string; label: string; kind: string; text: string; motion: string; counter_target?: number }
const all = presets as Preset[]
const ACCENTS: [string, string][] = [['Purple', '#7c3aed'], ['Blue', '#2563eb'], ['Cyan', '#06b6d4'], ['Green', '#10b981'],
  ['Amber', '#f59e0b'], ['Red', '#ef4444'], ['Pink', '#ec4899'], ['White', '#ffffff']]
const STICKER_EMOJI: Record<string, string> = { 'Subscribe pill': '🔔', 'Emphasis underline': '〰️', 'Pointing arrow': '👇', Confetti: '🎉',
  Flame: '🔥', Cross: '❌', Rocket: '🚀', Alert: '⚠️', Heart: '❤️', 'Chart up': '📈', Clock: '⏰', Analytics: '📊', 'Rocket launch': '🛫',
  'Data analysis': '🔎', Money: '💵', AI: '🤖', Contact: '📞', 'Target hit': '🎯', Travel: '✈️', 'Social marketing': '📣',
  'Subscribe button': '▶️', Saving: '🐷', Growth: '🌱', Traffic: '🚦', 'Social media': '📱', 'Charts up': '💹', Study: '📚',
  Medical: '🩺', 'Road trip': '🚗', Revenue: '💰', Gaming: '🎮', 'Gaming community': '👾' }

export function addPreset(layers: TextLayer[], preset: Preset, playhead: number, length: number, color = '#FFFFFF'): TextLayer[] | null {
  if (layers.length >= 12 || length < .05) return null
  const start = Math.min(Math.max(0, length - .05), Math.max(0, playhead))
  return [...layers, { id: crypto.randomUUID().replace(/-/g, ''), kind: preset.kind as TextLayer['kind'], text: preset.text,
    motion: preset.motion as TextLayer['motion'], counter_target: preset.counter_target, start,
    duration: Math.max(.05, Math.min(3, length - start)), x: .5, y: preset.group === 'Stickers' ? .3 : .5,
    size: preset.group === 'Cards' ? .04 : .08, color }]
}

type LayerProps = { layers: TextLayer[]; playhead: number; length: number; onChange: (layers: TextLayer[]) => void; onPick: (id: string) => void }
const full = (layers: TextLayer[], length: number) => layers.length >= 12 || length < .05

export function CardsPane({ layers, playhead, length, onChange, onPick }: LayerProps) {
  const [accent, setAccent] = useState('#ffffff')
  const add = (preset: Preset) => {
    const next = addPreset(layers, preset, playhead, length, accent)
    if (next) { onChange(next); onPick(next[next.length - 1].id) }
  }
  return <div className="ed-pane">
    <p className="ed-note">{t('Click to insert at the playhead — drag to move, edit text in Properties.')}</p>
    <p className="ed-h">{t('Accent')}</p>
    <div className="ed-swatches">
      {ACCENTS.map(([name, color]) => <button key={color} type="button" title={t(name)} aria-label={t(name)} aria-pressed={accent === color}
        className={`ed-sw${accent === color ? ' is-on' : ''}`} style={{ background: color }} onClick={() => setAccent(color)} />)}
      <label title={t('Custom accent')} className="ed-sw ed-sw--add">+<input type="color" aria-label={t('Custom accent')} value={accent} onChange={event => setAccent(event.target.value)} /></label>
    </div>
    {full(layers, length) && <p className="ed-warn">{t('This clip already has 12 layers. Delete one to add more.')}</p>}
    <div className="ed-cards">
      {all.filter(item => item.group === 'Cards').map(preset => <button key={preset.id} type="button" className="ed-card" title={preset.text}
        disabled={full(layers, length)} onClick={() => add(preset)}>
        <span className="ed-card__art ed-card__art--live" style={{ ['--acc' as string]: accent }}>
          <span className="ed-mini ac-ed-mini" style={{ color: accent }}>{preset.text.split('\n').slice(0, 3).map((line, i) => <span key={i}>{line}</span>)}</span>
        </span>
        {t(preset.label)}
      </button>)}
    </div>
  </div>
}

export function StickersPane({ layers, playhead, length, onChange, onPick, onImageSticker }: LayerProps & {
  onImageSticker?: (label: string, emoji: string) => Promise<void>
}) {
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState('')
  const [failed, setFailed] = useState('')
  const [allShapes, setAllShapes] = useState(false)
  const add = (preset: Preset) => {
    const next = addPreset(layers, preset, playhead, length)
    if (next) { onChange(next); onPick(next[next.length - 1].id) }
  }
  const addSticker = (preset: Preset) => {
    const emoji = STICKER_EMOJI[preset.label]
    if (!emoji || !onImageSticker) { add(preset); return }
    setBusy(preset.label); setFailed('')
    onImageSticker(preset.label, emoji).catch(error => setFailed(String(error?.message ?? error))).finally(() => setBusy(''))
  }
  const match = (preset: Preset) => !query.trim() || preset.label.toLowerCase().includes(query.trim().toLowerCase())
  const shapes = all.filter(item => item.group === 'Shapes' && match(item))
  return <div className="ed-pane">
    <input className="ed-input" placeholder={t('Search...')} aria-label={t('Search stickers')} value={query} onChange={event => setQuery(event.target.value)} />
    <p className="ed-note">{t('Stickers — click to insert a colour image at the playhead. Move and size it in Properties.')}</p>
    {failed && <p className="ed-warn" role="alert">{failed}</p>}
    <div className="ed-grid4">
      {all.filter(item => item.group === 'Stickers' && match(item)).map(preset => <button key={preset.id} type="button" title={t(preset.label)}
        className="ed-tile" aria-busy={busy === preset.label} disabled={!!busy || (!onImageSticker && full(layers, length))} onClick={() => addSticker(preset)}>
        <span className="ed-tile__emoji">{STICKER_EMOJI[preset.label] ?? preset.text}</span><small>{t(preset.label)}</small>
      </button>)}
    </div>
    <div className="ed-pane__head ed-mt"><span>{t('Shapes')}</span>
      <button type="button" className="ed-link" onClick={() => setAllShapes(value => !value)}>{allShapes ? t('Show less') : t('Show all')}</button></div>
    <div className="ed-grid4">
      {(allShapes ? shapes : shapes.slice(0, 8)).map(preset => <button key={preset.id} type="button" className="ed-tile ed-tile--shape"
        aria-label={t('Shape {{name}}', { name: t(preset.label) })} title={t(preset.label)} disabled={full(layers, length)} onClick={() => add(preset)}>
        {preset.text}
      </button>)}
    </div>
  </div>
}

export function TextPane({ layers, playhead, length, onChange, onPick, selected }: LayerProps & { selected?: string }) {
  const add = () => {
    if (full(layers, length)) return
    const start = Math.min(Math.max(0, length - .05), Math.max(0, playhead))
    const layer: TextLayer = { id: crypto.randomUUID().replace(/-/g, ''), kind: 'text', text: t('Default text'), start,
      duration: Math.max(.05, Math.min(3, length - start)), x: .5, y: .5, size: .05, color: '#FFFFFF', motion: 'none' }
    onChange([...layers, layer]); onPick(layer.id)
  }
  return <div className="ed-pane">
    <div className="ed-pane__head"><span>{t('Text')}</span></div>
    <button type="button" className="ed-textitem" disabled={full(layers, length)} onClick={add}>{t('Default text')}<span aria-hidden="true">+</span></button>
    {layers.length > 0 && <>
      <p className="ed-h">{t('On this clip')}</p>
      <div className="ed-list">{layers.map(layer => <button key={layer.id} type="button" className={`ed-list__btn${selected === layer.id ? ' is-on' : ''}`}
        onClick={() => onPick(layer.id)}>{layer.text.split('\n')[0] || t('Text')} · {layer.start.toFixed(1)}s</button>)}</div>
    </>}
    <p className="ed-note">{t('Click a text to edit its words, style and timing in Properties.')}</p>
  </div>
}

export function EffectsPane({ draft, scene, onScene, patch, lookFrame }: {
  draft: Draft; scene?: Scene; onScene: (fields: Partial<Scene>) => void; patch: (changes: Partial<Draft>) => void
  lookFrame?: (look: Look) => string
}) {
  const current = draft.color_filter ?? 'original'
  const [showAll, setShowAll] = useState(false)
  const effect = scene?.video_effect ?? 'none'
  const tiles: [string, boolean, () => void][] = [
    ['Background blur', draft.layout === 'blur', () => patch({ layout: draft.layout === 'blur' ? 'fit' : 'blur' })],
    ['Blur', effect === 'blur', () => onScene({ video_effect: effect === 'blur' ? 'none' : 'blur', video_blur: scene?.video_blur ?? 1 })],
    ['Saturation', effect === 'saturation', () => onScene({ video_effect: effect === 'saturation' ? 'none' : 'saturation', video_saturation: scene?.video_saturation ?? 1.4 })],
    ['Negative', effect === 'negative', () => onScene({ video_effect: effect === 'negative' ? 'none' : 'negative' })],
  ]
  return <div className="ed-pane">
    <div className="ed-pane__head"><span>{t('Effects')}</span></div>
    <p className="ed-note">{t('Effects apply to the selected scene on the Main Track. Click again to remove.')}</p>
    <div className="ed-grid3">
      {tiles.map(([label, on, act]) => <button key={label} type="button" title={t(label)} aria-pressed={on}
        className={`ed-tile${on ? ' ac-ed-on' : ''}`} disabled={!scene && label !== 'Background blur'} onClick={act}>
        <span className="ed-tile__fx" style={{ filter: label === 'Negative' ? 'invert(1)' : label === 'Saturation' ? 'saturate(3)' : undefined }} />
        <small>{t(label)}</small>
      </button>)}
    </div>
    {scene && effect === 'blur' && <label className="ed-label">{t('Blur amount')}
      <input type="range" min=".2" max="4" step=".1" value={scene.video_blur ?? 1} onChange={event => onScene({ video_blur: Number(event.target.value) })} /></label>}
    {scene && effect === 'saturation' && <label className="ed-label">{t('Saturation')}
      <input type="range" min="0" max="2" step=".05" value={scene.video_saturation ?? 1} onChange={event => onScene({ video_saturation: Number(event.target.value) })} /></label>}
    <p className="ed-h">{t('Look')}</p>
    <p className="ed-note">{t('Ready-made colour looks for the whole clip, template clips too. Thumbnails are drawn by the exporter.')}</p>
    {lookFrame && current !== 'original' && <div className="ac-look-compare" aria-label={t('Before and after')}>
      <figure><img src={lookFrame('original')} alt={t('Before')} /><figcaption>{t('Before')}</figcaption></figure>
      <figure><img src={lookFrame(current)} alt={t('After')} /><figcaption>{t(LOOK_LABELS[current])}</figcaption></figure>
    </div>}
    <div className="ac-looks">{(showAll ? ALL_LOOKS : READY_LOOKS).map(value => <button key={value} type="button" aria-pressed={current === value}
      className={`ac-look${current === value ? ' is-on' : ''}`} onClick={() => patch({ color_filter: value })}>
      {lookFrame ? <img src={lookFrame(value)} alt="" loading="lazy" /> : <span className="ac-look__swatch" style={{ filter: lookCss(value) }} />}
      <small>{t(LOOK_LABELS[value])}</small>
    </button>)}</div>
    <button type="button" className="ed-link" onClick={() => setShowAll(value => !value)}>{showAll ? t('Show less') : t('More looks')}</button>
    {scene && <>
      <p className="ed-h">{t('Frame mask')}</p>
      <div className="ed-chips">{(['none', 'cinema', 'inset'] as const).map(value => <button key={value} type="button"
        className={(scene.video_mask ?? 'none') === value ? 'is-on' : ''} onClick={() => onScene({ video_mask: value })}>{t(value)}</button>)}</div>
    </>}
  </div>
}

const TRANSITIONS: [CutTransition, string, string][] = [
  ['black', 'Dip to black', 'Fades out through black and back in. The classic beat between topics or scenes.'],
  ['white', 'Dip to white', 'Fades out through white and back in. Brighter, more energetic than a black dip.'],
  ['flash', 'Flash', 'A hard bright hit that decays fast. Put the cut just inside it for a punchy jump.'],
  ['wipe_left', 'Wipe across', 'A colour panel sweeps left to right over the cut and off the far edge.'],
  ['wipe_up', 'Wipe up', 'A colour panel sweeps upward over the cut. Good between vertical b-roll shots.'],
]

export function TransitionsPane({ draft, selected, onCut, onSplit }: {
  draft: Draft; selected: number; onCut: (index: number, fields: Partial<Scene>) => void; onSplit?: () => void
}) {
  const cuts = draft.scenes.slice(1).map((scene, i) => ({ scene, index: i + 1 }))
  const target = cuts.find(item => item.index === selected) ?? cuts.find(item => item.index === selected + 1) ?? cuts[0]
  return <div className="ed-pane">
    <p className="ed-note">{t('Drop one over a cut — it plays across the cut between two scenes. Pick the cut below, then trim the length.')}</p>
    {!cuts.length ? <>
      <p className="ed-empty">{t('This clip has one scene, so there is no cut yet.')}</p>
      {onSplit && <button type="button" className="ed-btn" onClick={onSplit}>{t('Split at the playhead to make a cut')}</button>}
    </> : <>
      <div className="ed-list">
        {TRANSITIONS.map(([value, label, hint]) => <button key={value} type="button" title={t(hint)}
          className={`ed-list__btn${target && (target.scene.cut_transition ?? 'black') === value && (target.scene.cut_transition_duration ?? 0) > 0 ? ' is-on' : ''}`}
          onClick={() => target && onCut(target.index, { cut_transition: value, cut_transition_duration: Math.max(.5, target.scene.cut_transition_duration ?? 0) })}>
          {t(label)}</button>)}
      </div>
      <p className="ed-h">{t('Cuts')}</p>
      {cuts.map(({ scene, index }) => <div key={scene.id} className="ac-ed-cut">
        <span>{index} → {index + 1}</span>
        <select className="ed-input" aria-label={t('Cut transitions')} value={scene.cut_transition ?? 'black'}
          onChange={event => onCut(index, { cut_transition: event.target.value as CutTransition })}>
          {TRANSITIONS.map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
        </select>
        <label className="ed-label">{t('Layer length (s)')} <output>{(scene.cut_transition_duration ?? 0).toFixed(1)} s</output>
          <input type="range" min={0} max={4} step={.1} value={scene.cut_transition_duration ?? 0}
            onChange={event => onCut(index, { cut_transition_duration: Number(event.target.value) })} /></label>
      </div>)}
    </>}
  </div>
}
