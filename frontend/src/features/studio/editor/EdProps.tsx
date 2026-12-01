import { useState, type ReactNode } from 'react'
import { t } from '../../../i18n'
import type { Draft, Scene } from '../types'
import { textKindLabels, type TextLayer } from '../TextLayerPanel'
import { mediaRoleLabels, type MediaAsset, type MediaLayer } from '../studioMedia'
import { titlePresets } from '../titlePresets'
import type { EdSel } from './EdTimeline'

// Reference editor Properties panel (RightPanel): Text · Transform · Blending tabs plus the timing pair,
// for whatever is selected on the timeline. Values commit on Enter/blur so each change is one undo step.

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

function Num({ label, value, min, max, step = 1, onChange, reset, suffix }: {
  label: string; value: number; min: number; max: number; step?: number; onChange: (value: number) => void; reset?: () => void; suffix?: string
}) {
  const shown = Number(value.toFixed(3))
  return <div className="ed-prop">
    <label>{t(label)}{suffix ? ` (${suffix})` : ''}
      <input key={shown} className="ed-input" type="number" inputMode="decimal" min={min} max={max} step={step} defaultValue={shown}
        onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }}
        onBlur={event => {
          const input = event.currentTarget
          if (!Number.isFinite(input.valueAsNumber)) { input.value = String(shown); return }
          const next = clamp(input.valueAsNumber, min, max)
          input.value = String(next)
          if (next !== shown) onChange(next)
        }} />
    </label>
    {reset && <button type="button" className="ed-kf" aria-label={t('Reset {{name}}', { name: t(label) })} title={t('Reset to default')} onClick={reset}>↺</button>}
  </div>
}

function Select<T extends string | number>({ label, value, options, onChange }: {
  label: string; value: T; options: [T, string][]; onChange: (value: T) => void
}) {
  return <div className="ed-prop"><label>{t(label)}
    <select className="ed-input" value={String(value)} onChange={event => {
      const hit = options.find(([option]) => String(option) === event.target.value)
      if (hit) onChange(hit[0])
    }}>{options.map(([option, name]) => <option key={String(option)} value={String(option)}>{t(name)}</option>)}</select>
  </label></div>
}

function Switch({ label, on, onChange }: { label: string; on: boolean; onChange: (value: boolean) => void }) {
  return <div className="ed-prop ed-prop--switch"><span>{t(label)}</span>
    <button type="button" role="switch" aria-checked={on} aria-label={t(label)} className={`wz-switch${on ? ' is-on' : ''}`} onClick={() => onChange(!on)}><span /></button>
  </div>
}

function Color({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const hex = value.replace('#', '').toUpperCase()
  return <div className="ed-prop"><label>{t(label)}
    <span className="ed-row">
      <input type="color" className="ed-color" aria-label={t(label)} value={'#' + hex.padEnd(6, '0').slice(0, 6)} onChange={event => onChange(event.target.value.toUpperCase())} />
      <input key={hex} className="ed-input" aria-label={t('{{name}} hex', { name: t(label) })} defaultValue={hex} maxLength={7}
        onBlur={event => { const next = event.currentTarget.value.replace('#', '').toUpperCase(); if (/^[0-9A-F]{6}$/.test(next) && next !== hex) onChange('#' + next) }} />
    </span>
  </label></div>
}

type Props = {
  sel: EdSel; draft: Draft; scene?: Scene; sceneIndex: number; assets: MediaAsset[]; length: number; sourceDuration?: number
  patch: (changes: Partial<Draft>) => void; onScene: (fields: Partial<Scene>) => void
  onReplaceScene: () => void; onAddScene: () => void; onMoveScene: (delta: number) => void; onOpenTab: (tab: string) => void
  captionPosition: [number, number]; onCaptionPosition: (value: [number, number]) => void; captionYMax: number
  titleLock?: { on: boolean; set: (value: boolean) => void }
}

export default function EdProps(props: Props) {
  const { sel, draft, patch } = props
  const [tab, setTab] = useState<'Text' | 'Transform' | 'Blending'>('Text')
  const textLayer = sel.startsWith('text:') ? draft.text_layers?.find(layer => 'text:' + layer.id === sel) : undefined
  const mediaLayer = sel.startsWith('media:') ? draft.media_layers?.find(layer => 'media:' + layer.id === sel) : undefined
  const isText = sel === 'title' || !!textLayer || sel === 'captions'
  const hasBlend = sel === 'main'
  const cur = tab === 'Text' && !isText ? 'Transform' : tab === 'Blending' && !hasBlend ? (isText ? 'Text' : 'Transform') : tab
  const label = sel === 'main' ? `${t('Scene')} ${props.sceneIndex + 1} · ${props.scene?.label || ''}` : sel === 'title' ? t('Title text')
    : sel === 'captions' ? t('Captions') : textLayer ? `${t(textKindLabels[textLayer.kind])} · ${textLayer.text.split('\n')[0]}`
      : mediaLayer ? `${t(mediaRoleLabels[mediaLayer.role])} · ${props.assets.find(asset => asset.id === mediaLayer.asset_id)?.name ?? ''}` : ''
  if (!label || (sel === 'main' && !props.scene)) return <div className="ed-right ed-right--empty">{t('Select something on the timeline to see its properties.')}</div>
  let body: ReactNode = null
  if (sel === 'main' && props.scene) body = <SceneProps {...props} scene={props.scene} cur={cur} />
  else if (sel === 'title') body = cur === 'Text' ? <>
    <label className="ed-label">{t('Content')}
      <textarea key={draft.hook} className="ed-input ed-textarea" maxLength={200} defaultValue={draft.hook}
        onBlur={event => { if (event.currentTarget.value !== draft.hook) patch({ hook: event.currentTarget.value }) }} /></label>
    <Select label="Title style" value={draft.title_style ?? 'plain'} options={[...titlePresets.map(item => [item.value, item.label] as [string, string])]}
      onChange={value => patch({ title_style: value as Draft['title_style'] })} />
    <Switch label="Show title" on={draft.title_visible !== false} onChange={value => patch({ title_visible: value })} />
  </> : <>
    <Num label="Position Y" suffix="%" value={(draft.title_y ?? .12) * 100} min={6} max={70} onChange={value => patch({ title_y: value / 100 })} reset={() => patch({ title_y: .12 })} />
    {props.titleLock && <Switch label="Lock title drag" on={props.titleLock.on} onChange={props.titleLock.set} />}
  </>
  else if (sel === 'captions') body = cur === 'Text' ? <>
    <p className="ed-note">{t('Restyle every caption at once in the Captions tab — style, font, color and the words themselves.')}</p>
    <button type="button" className="ed-btn" onClick={() => props.onOpenTab('Captions')}>{t('Open Captions')}</button>
  </> : <>
    <Num label="Position X" suffix="%" value={props.captionPosition[0] * 100} min={5} max={95} onChange={value => props.onCaptionPosition([value / 100, props.captionPosition[1]])} />
    <Num label="Position Y" suffix="%" value={props.captionPosition[1] * 100} min={5} max={props.captionYMax * 100} onChange={value => props.onCaptionPosition([props.captionPosition[0], value / 100])} />
    <Num label="Scale" value={draft.caption_scale ?? 1} min={.5} max={2} step={.1} onChange={value => patch({ caption_scale: value })} reset={() => patch({ caption_scale: 1 })} />
    <Num label="Rotate" suffix="°" value={draft.caption_rotation ?? 0} min={-180} max={180} onChange={value => patch({ caption_rotation: value })} reset={() => patch({ caption_rotation: 0 })} />
  </>
  else if (textLayer) {
    const edit = (fields: Partial<TextLayer>) => patch({ text_layers: (draft.text_layers ?? []).map(item => item.id === textLayer.id ? { ...item, ...fields } : item) })
    body = cur === 'Text' ? <>
      <label className="ed-label">{t('Content')}
        <textarea key={textLayer.id + textLayer.text} className="ed-input ed-textarea" maxLength={240} defaultValue={textLayer.text}
          onBlur={event => { const value = event.currentTarget.value; if (value.trim() && value !== textLayer.text) edit({ text: value }) }} /></label>
      <Select label="Text style" value={textLayer.kind} options={Object.entries(textKindLabels) as [TextLayer['kind'], string][]}
        onChange={kind => edit(kind === 'lower_third' ? { kind, x: .08, y: .82 } : { kind })} />
      <Num label="Font Size" suffix="%" value={textLayer.size * 100} min={2} max={12} step={.5} onChange={value => edit({ size: value / 100 })} />
      <Color label="Color" value={textLayer.color} onChange={color => edit({ color })} />
      <Select label="Text motion" value={textLayer.motion} options={[['none', 'No effect'], ['fade', 'Fade'], ['slide', 'Slide'], ['blur_in', 'Soft blur in'], ['slam', 'Headline slam']]}
        onChange={motion => edit({ motion })} />
      {textLayer.kind === 'counter' && <Num label="Counter target" value={textLayer.counter_target ?? 100} min={-999999} max={999999} onChange={value => edit({ counter_target: Math.trunc(value) })} />}
      {['list', 'checklist', 'bars', 'rising_bars'].includes(textLayer.kind) && <p className="ed-note">{t('One line per row for list and checklist cards.')}</p>}
    </> : <>
      <Num label="Position X" suffix="%" value={textLayer.x * 100} min={0} max={100} onChange={value => edit({ x: value / 100 })} reset={() => edit({ x: .5 })} />
      <Num label="Position Y" suffix="%" value={textLayer.y * 100} min={0} max={100} onChange={value => edit({ y: value / 100 })} reset={() => edit({ y: .5 })} />
    </>
  } else if (mediaLayer) {
    const edit = (fields: Partial<MediaLayer>) => patch({ media_layers: (draft.media_layers ?? []).map(item => item.id === mediaLayer.id ? { ...item, ...fields } : item) })
    body = <>
      {mediaLayer.role === 'sticker' && <>
        <Num label="Sticker size" suffix="%" value={(mediaLayer.sticker_size ?? .2) * 100} min={5} max={60} onChange={value => edit({ sticker_size: value / 100 })} />
        <Select label="Sticker motion" value={mediaLayer.sticker_motion ?? 'none'} options={[['none', 'No effect'], ['bounce', 'Bounce']]} onChange={sticker_motion => edit({ sticker_motion })} />
        <Num label="Position X" suffix="%" value={(mediaLayer.sticker_x ?? .5) * 100} min={0} max={100} onChange={value => edit({ sticker_x: value / 100 })} reset={() => edit({ sticker_x: .5 })} />
        <Num label="Position Y" suffix="%" value={(mediaLayer.sticker_y ?? .5) * 100} min={0} max={100} onChange={value => edit({ sticker_y: value / 100 })} reset={() => edit({ sticker_y: .5 })} />
      </>}
      {mediaLayer.role === 'sound' && <>
        <Num label="Volume" suffix="%" value={mediaLayer.gain * 100} min={0} max={100} onChange={value => edit({ gain: value / 100 })} />
        <Num label="Fade in and out" suffix="s" value={mediaLayer.fade} min={0} max={10} step={.1} onChange={fade => edit({ fade })} />
        <Switch label="Mute sound layer" on={mediaLayer.muted} onChange={muted => edit({ muted })} />
      </>}
      <button type="button" className="ed-btn" onClick={() => props.onOpenTab(mediaLayer.role === 'sound' ? 'Sounds' : mediaLayer.role === 'broll' ? 'B-roll' : ['logo', 'banner'].includes(mediaLayer.role) ? 'Brand' : 'Media')}>{t('Replace from library')}</button>
    </>
  }
  const timed = textLayer ?? mediaLayer
  return <div className="ed-right">
    <div className="ed-right__tabs" role="tablist">
      {(['Text', 'Transform', 'Blending'] as const).map(name => <button key={name} type="button" role="tab" aria-label={t(name)} aria-selected={cur === name}
        disabled={(name === 'Text' && !isText) || (name === 'Blending' && !hasBlend) || (name === 'Transform' && !!mediaLayer)}
        className={cur === name ? 'is-on' : ''} onClick={() => setTab(name)}>{t(name)}</button>)}
    </div>
    <div className="ed-right__body">
      <p className="ed-right__what" title={label}>{label}</p>
      {body}
      {timed && <div className="ed-timing">
        <Num label="Start" suffix="s" value={timed.start} min={0} max={Math.max(0, props.length - .05)} step={.1}
          onChange={start => patch(textLayer ? { text_layers: (draft.text_layers ?? []).map(item => item.id === timed.id ? { ...item, start } : item) }
            : { media_layers: (draft.media_layers ?? []).map(item => item.id === timed.id ? { ...item, start } : item) })} />
        <Num label="End" suffix="s" value={timed.start + timed.duration} min={timed.start + .05} max={Math.max(timed.start + .05, props.length)} step={.1}
          onChange={end => {
            const duration = Math.max(.05, end - timed.start)
            patch(textLayer ? { text_layers: (draft.text_layers ?? []).map(item => item.id === timed.id ? { ...item, duration } : item) }
              : { media_layers: (draft.media_layers ?? []).map(item => item.id === timed.id ? { ...item, duration } : item) })
          }} />
      </div>}
      {sel === 'title' && <div className="ed-timing">
        <Num label="Start" suffix="s" value={0} min={0} max={0} onChange={() => undefined} />
        <Num label="End" suffix="s" value={draft.title_duration ?? 4} min={.5} max={10} step={.1} onChange={title_duration => patch({ title_duration })} />
      </div>}
    </div>
  </div>
}

function SceneProps({ draft, scene, sceneIndex, onScene, cur, sourceDuration, onReplaceScene, onAddScene, onMoveScene }: Props & { scene: Scene; cur: string }) {
  const sx = scene.video_scale_x ?? scene.video_scale ?? 1
  const sy = scene.video_scale_y ?? scene.video_scale ?? 1
  return <>
    {cur === 'Transform' && <>
      <Num label="Position X" suffix="%" value={(scene.video_x ?? 0) * 100} min={-50} max={50} onChange={value => onScene({ video_x: value / 100 })} reset={() => onScene({ video_x: 0 })} />
      <Num label="Position Y" suffix="%" value={(scene.video_y ?? 0) * 100} min={-50} max={50} onChange={value => onScene({ video_y: value / 100 })} reset={() => onScene({ video_y: 0 })} />
      <Num label="Scale X" value={sx} min={.5} max={2} step={.1} onChange={value => onScene({ video_scale_x: value })} reset={() => onScene({ video_scale_x: null, video_scale_y: null, video_scale: 1 })} />
      <Num label="Scale Y" value={sy} min={.5} max={2} step={.1} onChange={value => onScene({ video_scale_y: value })} />
      <Num label="Rotate" suffix="°" value={scene.video_rotation ?? 0} min={-180} max={180} onChange={value => onScene({ video_rotation: value })} reset={() => onScene({ video_rotation: 0 })} />
    </>}
    {cur === 'Blending' && <>
      <Num label="Opacity" value={scene.video_opacity ?? 1} min={0} max={1} step={.1} onChange={value => onScene({ video_opacity: value })} reset={() => onScene({ video_opacity: 1 })} />
      <Select label="Blend Mode" value={scene.video_blend ?? 'normal'} options={[['normal', 'Normal'], ['multiply', 'Multiply']]} onChange={video_blend => onScene({ video_blend })} />
    </>}
    <div className="ed-timing">
      <Num label="Start" suffix="s" value={scene.start} min={0} max={Math.max(0, scene.end - .1)} step={.1} onChange={start => onScene({ start })} />
      <Num label="End" suffix="s" value={scene.end} min={scene.start + .1} max={sourceDuration ?? 86400} step={.1} onChange={end => onScene({ end })} />
    </div>
    <Select label="Speed" value={scene.speed ?? 1} options={[.5, .75, 1, 1.25, 1.5, 2].map(value => [value, value + 'x'] as [number, string])} onChange={speed => onScene({ speed })} />
    <Num label="Freeze final frame" suffix="s" value={(scene.freeze_frames ?? 0) / 30} min={0} max={10} step={.1} onChange={value => onScene({ freeze_frames: Math.round(value * 30) })} />
    <Num label="Scene volume" suffix="%" value={(scene.audio_gain ?? 1) * 100} min={0} max={100} onChange={value => onScene({ audio_gain: value / 100 })} />
    <Switch label="Mute this scene" on={!!scene.audio_muted} onChange={audio_muted => onScene({ audio_muted })} />
    <div className="ed-row">
      <button type="button" className="ed-btn" onClick={onReplaceScene}>{t('Replace scene')}</button>
      <button type="button" className="ed-btn" disabled={draft.scenes.length >= 30} onClick={onAddScene}>{t('Add scene')}</button>
    </div>
    <div className="ed-row">
      <button type="button" className="ed-btn ed-btn--ghost" disabled={sceneIndex === 0} onClick={() => onMoveScene(-1)}>{t('Move earlier')}</button>
      <button type="button" className="ed-btn ed-btn--ghost" disabled={sceneIndex === draft.scenes.length - 1} onClick={() => onMoveScene(1)}>{t('Move later')}</button>
    </div>
  </>
}
