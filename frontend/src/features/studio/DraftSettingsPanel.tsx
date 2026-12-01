import { Select, Switch } from 'antd'
import { useState } from 'react'
import { t } from '../../i18n'
import { pipInstallErrorText } from '../../utils/pipInstallError'
import { Btn, ProgressLine, Row, Segmented, StatusDot } from '../../ui'
import { CropPoint, Draft, FramingStatus, Scene, cropAt, zoomAt, frameModeAt, languages, sceneOutputDuration, shotIndexAt, subtitleStyles } from './types'
import { titlePresets, titleVersions, isArtworkStyle, titleDesignThumbnails } from './titlePresets'
import PackagingSettings from './PackagingSettings'
import StudioTemplateLibrary, { type TemplateBatch } from './StudioTemplateLibrary'
import ColorValueInput from './ColorValueInput'
import { usesCustomCaptions } from './looks'
import TitleTypographySettings from './TitleTypographySettings'
import SceneGraphicSettings from './SceneGraphicSettings'
import { evaluateScalarKeyframes, scalarCurve, upsertScalarKeyframe } from './keyframes'

const ACCENT_DEFAULT: Record<string, string> = { comic: '#ffe52d', neon: '#ccff00', editorial: '#ff4826', pixel: '#ed327c', frosted: '#00e6dc' }

export interface FramingState {
  status?: FramingStatus
  /** Auto framing is running against the current scenes. */
  busy: boolean
  /** Set after a run: scenes with a track, shots found, and how many shots are shown whole. */
  result?: { framed: number; total: number; shots: number; fit: number }
  error?: string
}

/**
 * Right-hand settings of the Studio editor as one column of setting rows (see DESIGN.md → Row).
 * Top to bottom: name → subtitles (whole clip) → audio → frame + speaker framing → opening title
 * (optional, folded) → text language → cover. Everything has a working default.
 */
export default function DraftSettingsPanel({ draft, patch, scene, currentTime, onShot, onAddFramingPoint, framing, onAutoFrame, onInstallFraming, onPortrait, coverHref, onOpenCover, templateBatch }: {
  draft: Draft
  patch: (changes: Partial<Draft>) => void
  /** Scene currently shown in the preview; the framing slider edits this one. */
  scene?: Scene
  currentTime: number
  /** Change the shot under the playhead (position or crop/fit). */
  onAddFramingPoint?: () => void
  onShot: (sceneId: string, changes: Partial<CropPoint>) => void
  framing: FramingState
  onAutoFrame: () => void
  onInstallFraming: () => void
  onPortrait: () => void
  templateBatch?: TemplateBatch
  coverHref?: string
  onOpenCover: (href: string) => void
}) {
  const artwork = isArtworkStyle(draft.title_style)
  // The hook is burned for normal clips and for template clips that use your caption settings
  // (same rule as render._uses_custom_captions), so its switch and editor show for both.
  const hookDrawn = !draft.packaging || usesCustomCaptions(draft.generation_options)
  const [dimensionError, setDimensionError] = useState(false)
  const style = draft.title_style || 'plain'
  const cropping = (draft.aspect !== 'original' || !!draft.canvas_size) && draft.layout === 'crop'
  const sceneCrop = cropAt(scene, currentTime, draft.crop_x ?? .5)
  const tracked = !!scene?.crop_track?.length
  const shotMode = frameModeAt(scene, currentTime)
  const shotIndex = shotIndexAt(scene, currentTime)
  const runtime = framing.status?.status
  const titleDuration = draft.title_duration ?? 4
  const titleKeyframes = draft.title_y_keyframes ?? []
  const titleXKeyframes = draft.title_x_keyframes ?? []
  const titleRotationKeyframes = draft.title_rotation_keyframes ?? []
  const titleOpacityKeyframes = draft.title_opacity_keyframes ?? []
  const audioGainKeyframes = scene?.audio_gain_keyframes ?? []
  const titleKeyframeTime = Math.max(0, currentTime - (draft.scenes[0]?.start ?? 0))
  const titleKeyframeValue = evaluateScalarKeyframes(titleKeyframes, titleKeyframeTime, draft.title_y ?? .12)
  const titleXKeyframeValue = evaluateScalarKeyframes(titleXKeyframes, titleKeyframeTime, draft.title_x ?? .5)
  const titleRotationValue = evaluateScalarKeyframes(titleRotationKeyframes, titleKeyframeTime, draft.title_rotation ?? 0)
  const titleOpacityValue = evaluateScalarKeyframes(titleOpacityKeyframes, titleKeyframeTime, draft.title_opacity ?? 1)
  const sceneKeyframeTime = scene ? Math.max(0, (currentTime - scene.start) / (scene.speed ?? 1) + (scene.gap_before_frames ?? 0) / 30) : 0
  const sceneDuration = scene ? sceneOutputDuration(scene) : 0
  const audioGainValue = evaluateScalarKeyframes(audioGainKeyframes, sceneKeyframeTime, scene?.audio_gain ?? 1)
  const patchScene = (changes: Partial<Scene>) => {
    if (scene) patch({ scenes: draft.scenes.map(item => item.id === scene.id ? { ...item, ...changes } : item) })
  }
  const setAudioGainKeyframe = (time: number, value: number, easing: NonNullable<Scene['audio_gain_keyframes']>[number]['easing'] = 'linear') => {
    patchScene({ audio_gain_keyframes: upsertScalarKeyframe(audioGainKeyframes, { time, value, easing }, sceneDuration, 100) })
  }
  const setTitleKeyframe = (time: number, value: number, easing: NonNullable<Draft['title_y_keyframes']>[number]['easing'] = 'linear') => {
    patch({ title_y_keyframes: upsertScalarKeyframe(titleKeyframes, { time, value, easing }, titleDuration, 50) })
  }
  const setTitleXKeyframe = (time: number, value: number, easing: NonNullable<Draft['title_x_keyframes']>[number]['easing'] = 'linear') => {
    patch({ title_x_keyframes: upsertScalarKeyframe(titleXKeyframes, { time, value, easing }, titleDuration, 50) })
  }
  const setTitleRotationKeyframe = (time: number, value: number, easing: NonNullable<Draft["title_rotation_keyframes"]>[number]["easing"] = "linear") => {
    patch({ title_rotation_keyframes: upsertScalarKeyframe(titleRotationKeyframes, { time, value, easing }, titleDuration, 50) })
  }
  const setTitleOpacityKeyframe = (time: number, value: number, easing: NonNullable<Draft['title_opacity_keyframes']>[number]['easing'] = 'linear') => {
    patch({ title_opacity_keyframes: upsertScalarKeyframe(titleOpacityKeyframes, { time, value, easing }, titleDuration, 50) })
  }

  return <aside className="studio-edit-panel">
    <div className="studio-panel-head">
      <h2>{t("Output settings")}</h2>
      <Btn size="sm" variant="text" onClick={onPortrait}>{t("Portrait preset")}</Btn>
    </div>
    <div className="ac-rows">
      {!draft.packaging && <>
        <StudioTemplateLibrary draft={draft} patch={patch} batch={templateBatch} />
        <Row label={t("Video filter")}>
          <Select aria-label={t("Video filter")} value={draft.color_filter ?? 'original'}
            options={[{ value: 'original', label: t("Original colors") }, { value: 'cinematic', label: t("Cinematic") },
              { value: 'gaming', label: t("Gaming") }, { value: 'warm', label: t("Warm") }, { value: 'clean', label: t("Clean") },
              { value: 'mono', label: t("Black and white") }, { value: 'muted', label: t("Muted") }, { value: 'vivid', label: t("Vivid") }]}
            onChange={color_filter => patch({ color_filter })} />
        </Row>
        <Row label={t("Opening title duration")}>
          <input className="ac-input" type="range" min={0.5} max={10} step={0.5}
            aria-label={t("Opening title duration")} value={draft.title_duration ?? 4}
            onChange={e => {
              const duration = Number(e.target.value)
              patch({
                title_duration: duration,
                title_x_keyframes: titleXKeyframes.filter(frame => frame.time <= duration),
                title_y_keyframes: titleKeyframes.filter(frame => frame.time <= duration),
                title_rotation_keyframes: titleRotationKeyframes.filter(frame => frame.time <= duration),
                title_opacity_keyframes: titleOpacityKeyframes.filter(frame => frame.time <= duration),
              })
            }} />
          <output>{draft.title_duration ?? 4} s</output>
        </Row>
      </>}
      <Row stack label={t("Video name")}>
        <input className="ac-input" aria-label={t("Video name")} maxLength={200} value={draft.title} onChange={e => patch({ title: e.target.value })} />
      </Row>
      {hookDrawn && <Row label={t('Opening title layer')} hint={t('Show or hide this title layer in preview and export.')}>
        <Switch size="small" checked={draft.title_visible !== false} onChange={value => patch({ title_visible: value })} />
      </Row>}

      {!draft.packaging && <Row label={t("Subtitles")} hint={t("Show subtitles on the video, one look for the whole clip.")}>
        <Switch size="small" checked={draft.subtitles} onChange={value => patch({ subtitles: value })} />
      </Row>}
      {!draft.packaging && draft.subtitles && <>
        <Row stack label={t('Caption layer scale')}>
          <input className="ac-input" type="range" min=".5" max="2" step=".05" aria-label={t('Caption layer scale')} value={draft.caption_scale ?? 1} onChange={e => patch({ caption_scale: Number(e.target.value) })} />
          <output>{Math.round((draft.caption_scale ?? 1) * 100)}%</output>
        </Row>
        <Row stack label={t('Caption layer rotation')}>
          <input className="ac-input" type="range" min="-180" max="180" step="1" aria-label={t('Caption layer rotation')} value={draft.caption_rotation ?? 0} onChange={e => patch({ caption_rotation: Number(e.target.value) })} />
          <output>{draft.caption_rotation ?? 0} deg</output>
        </Row>
      </>}
      {!draft.packaging && draft.subtitles && <Row stack label={t("Subtitle style")}>
        <div className="studio-tiles" role="radiogroup" aria-label={t("Subtitle style")}>
          {subtitleStyles.map(preset => <button type="button" key={preset.value} className="studio-tile" role="radio" aria-checked={(draft.subtitle_style || 'clean') === preset.value} onClick={() => patch({ subtitle_style: preset.value })}>
            <span className="studio-tile-sample"><span className={`studio-caption studio-caption--${preset.value}`}>{t("Subtitle preview")}</span></span>
            <span className="studio-tile-label">{t(preset.label)}</span>
          </button>)}
        </div>
      </Row>}

      <Row label={t("Original audio")} hint={t("Off mutes the final video.")}>
        <Switch size="small" checked={draft.original_audio} onChange={value => patch({ original_audio: value })} />
      </Row>
      {scene && draft.original_audio && <Row stack label={t('Scene audio gain keyframes')}>
        <Row label={t('Mute scene')}><Switch checked={!!scene.audio_muted}
          onChange={audio_muted => patchScene({ audio_muted })} /></Row>
        <Row stack label={t('Scene volume')}>
          <input type="range" aria-label={t('Scene volume')} min={0} max={1} step={.01}
            value={scene.audio_gain ?? 1} onChange={event => patchScene({ audio_gain: Number(event.target.value) })} />
          <output>{Math.round((scene.audio_gain ?? 1) * 100)}%</output>
        </Row>
        <div className="studio-keyframe-actions">
          <Btn size="sm" onClick={() => setAudioGainKeyframe(sceneKeyframeTime, audioGainValue)}>{t('Add keyframe at playhead')} · {sceneKeyframeTime.toFixed(2)}s</Btn>
          <span>{Math.round(audioGainValue * 100)}%</span>
        </div>
        <svg className="studio-keyframe-curve" viewBox="0 0 300 100" preserveAspectRatio="none" role="img" aria-label={t('Audio curve')}
          onClick={event => {
            const rect = event.currentTarget.getBoundingClientRect()
            if (!rect.width || !rect.height) return
            const x = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
            const y = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height))
            setAudioGainKeyframe(x * sceneDuration, 1 - y)
          }}>
          <line x1="0" y1="0" x2="300" y2="0" /><line x1="0" y1="100" x2="300" y2="100" />
          {audioGainKeyframes.length > 0 && <polyline points={scalarCurve(audioGainKeyframes, sceneDuration, 0, 1)} />}
          {audioGainKeyframes.map((frame, index) => <circle key={`${frame.time}-${index}`} cx={Math.max(0, Math.min(300, frame.time / Math.max(.01, sceneDuration) * 300))} cy={100 - frame.value * 100} r="4" />)}
        </svg>
        {audioGainKeyframes.map((frame, index) => <div className="studio-keyframe-row" key={`${frame.time}-${index}`}>
          <span>{frame.time.toFixed(2)}s</span>
                <label><input type="number" aria-label={t('Keyframe value')} min={0} max={100}
                  value={Math.round(frame.value * 100)} onChange={event => {
                    const value = event.target.valueAsNumber / 100
                    if (Number.isFinite(value) && value >= 0 && value <= 1) setAudioGainKeyframe(frame.time, value, frame.easing)
                  }} /> %</label>
          <select aria-label={t('Easing')} value={frame.easing ?? 'linear'} onChange={event =>
            setAudioGainKeyframe(frame.time, frame.value, event.target.value as NonNullable<Scene['audio_gain_keyframes']>[number]['easing'])}>
            <option value="linear">{t('Linear')}</option><option value="ease_in">{t('Ease in')}</option>
            <option value="ease_out">{t('Ease out')}</option><option value="ease_in_out">{t('Ease in and out')}</option>
            <option value="step">{t('Step')}</option>
          </select>
          <Btn size="sm" variant="text" aria-label={t('Remove keyframe')} onClick={() =>
            patchScene({ audio_gain_keyframes: audioGainKeyframes.filter((_, item) => item !== index) })}>x</Btn>
        </div>)}
      </Row>}

      <Row label={t("Aspect ratio")}>
        <Segmented size="sm" ariaLabel={t("Aspect ratio")} value={draft.aspect}
          options={[{ value: 'original', label: t("Original aspect ratio") }, { value: 'portrait', label: '9:16' }, { value: 'landscape', label: '16:9' }]}
          onChange={value => patch({ aspect: value, canvas_size: null, ...(value === 'portrait' ? { layout: 'crop' as const } : {}) })} />
      </Row>
      {(draft.aspect !== 'original' || draft.canvas_size) && <Row label={t("Framing")} hint={cropping ? t("The subject fills the frame, centred on whoever is speaking.") : t("Keeps the full picture, with bars or a blurred background on the sides.")}>
        <Segmented size="sm" ariaLabel={t("Framing")} value={draft.layout}
          options={[{ value: 'crop', label: t("Fill") }, { value: 'blur', label: t("Blurred background") }, { value: 'fit', label: t("Bars") }]}
          onChange={value => patch({ layout: value })} />
      </Row>}
      {cropping && <Row stack label={t("Framing")} hint={
        runtime === 'not_installed' ? t("First use downloads the person-detection component (about {{size}} MB). After that each shot is framed on the speaker; shots without people (quote cards, slides) are shown whole.", { size: framing.status?.size_mb ?? 45 })
        : runtime === 'installing' ? (framing.status?.message || t("Downloading the person-detection component…"))
        : framing.busy ? t("Locating people shot by shot…")
        : framing.error ? framing.error
        : framing.result ? (framing.result.framed ? t("Framed {{shots}} shots automatically; {{fit}} shots without people are shown whole. Play to a shot to adjust it on its own.", framing.result) : t("No one was detected; adjust the framing manually."))
        : tracked ? t("Framing follows the speaker shot by shot; play to a shot to adjust it on its own.")
        : t("Drag to adjust the framing of the current shot.")}>
        {runtime === 'not_installed' && <Btn size="sm" onClick={onInstallFraming}>{t("Download and auto-frame")}</Btn>}
        {runtime === 'installing' && <ProgressLine percent={framing.status?.progress ?? 5} />}
        {runtime === 'error' && <StatusDot tone="error" label={pipInstallErrorText(t, framing.status)} />}
        {runtime === 'error' && <Btn size="sm" onClick={onInstallFraming}>{t("Reinstall")}</Btn>}
        {runtime === 'installed' && !framing.busy && <Btn size="sm" disabled={draft.scenes.every(item => item.framing_locked)} onClick={onAutoFrame}>{framing.result ? t("Auto-frame again") : t("Auto-frame")}</Btn>}
        {scene && <div className="studio-shot-controls">
          <label><input type="checkbox" checked={!!scene.framing_locked}
            onChange={event => patch({ scenes: draft.scenes.map(item => item.id === scene.id
              ? { ...item, framing_locked: event.target.checked } : item) })} /> {t("Lock framing")}</label>
          {tracked && <span className="studio-muted ac-mono">{t("Shot {{n}}/{{total}}", { n: shotIndex + 1, total: scene.crop_track!.length })}</span>}
          <Segmented size="sm" ariaLabel={t("How this shot is shown")} value={shotMode} disabled={framing.busy}
            options={[{ value: 'crop', label: t("Follow person") }, { value: 'fit', label: t("Whole frame") }]}
            onChange={value => onShot(scene.id, { mode: value })} />
          <Btn size="sm" disabled={framing.busy || !onAddFramingPoint || currentTime <= scene.start || currentTime >= scene.end ||
            (scene.crop_track?.length ?? 0) >= 400 || scene.crop_track?.some(point => Math.abs(point.start - (currentTime - scene.start)) < .001)}
            onClick={onAddFramingPoint}>{t("Add framing keyframe")}</Btn>
          <label>{t("Video zoom")} <input type="range" min="1" max="2" step=".05"
            value={zoomAt(scene, currentTime)} disabled={framing.busy || shotMode === 'fit' || !onAddFramingPoint}
            onChange={event => onShot(scene.id, { zoom: Number(event.target.value) })} /></label>
        </div>}
        <input aria-label={t("Framing position")} type="range" min="0" max="1" step=".01" value={sceneCrop} disabled={framing.busy || shotMode === 'fit'}
          onChange={e => scene ? onShot(scene.id, { crop_x: Number(e.target.value) }) : patch({ crop_x: Number(e.target.value) })} />
      </Row>}

      <Row label={t('Export frame rate')}>
        <Select aria-label={t('Export frame rate')} value={draft.output_fps ?? 30}
          options={([24, 25, 30, 50, 60] as const).map(value => ({ value, label: `${value} FPS` }))}
          onChange={output_fps => patch({ output_fps })} />
      </Row>
      {!(draft.packaging && draft.layout === 'window') && <>
        <Row stack label={t('Canvas dimensions')}>
          <form className="studio-actions" key={draft.canvas_size?.join('x') ?? draft.aspect} onSubmit={event => {
            event.preventDefault()
            const fields = new FormData(event.currentTarget)
            const width = Number(fields.get('width'))
            const height = Number(fields.get('height'))
            const valid = [width, height].every(size => Number.isInteger(size) && size >= 160 && size <= 3840 && size % 2 === 0)
            setDimensionError(!valid)
            if (valid) patch({ canvas_size: [width, height] })
          }}>
            <input className="ac-input" name="width" type="number" min={160} max={3840} step={2}
              aria-label={t('Canvas width')} defaultValue={draft.canvas_size?.[0]} placeholder={t('Canvas width')} required />
            <input className="ac-input" name="height" type="number" min={160} max={3840} step={2}
              aria-label={t('Canvas height')} defaultValue={draft.canvas_size?.[1]} placeholder={t('Canvas height')} required />
            <button className="ac-btn" type="submit">{t('Apply dimensions')}</button>
            {draft.canvas_size && <Btn size="sm" onClick={() => { setDimensionError(false); patch({ canvas_size: null }) }}>{t('Reset')}</Btn>}
          </form>
          {dimensionError && <small role="alert">{t('Use even dimensions from 160 to 3840 pixels.')}</small>}
        </Row>
        <Row stack label={t('Canvas background')}>
          <ColorValueInput label={t('Canvas background')} value={draft.canvas_background ?? '#000000'}
            defaultValue="#000000" onChange={canvas_background => patch({ canvas_background })} />
        </Row>
        {scene && <>
          <Row label={t('Scene video effect')}>
            <Select aria-label={t('Scene video effect')} value={scene.video_effect ?? 'none'}
              options={[{ value: 'none', label: t('No effect') }, { value: 'negative', label: t('Negative') }, { value: 'saturation', label: t('Scene saturation') }, { value: 'blur', label: t('Blur') }]}
              onChange={video_effect => patchScene({ video_effect })} />
          </Row>
          {scene.video_effect === 'saturation' && <><Row label={t('Scene saturation')}>
            <input aria-label={t('Scene saturation')} type="range" min={0} max={2} step={.05}
              value={scene.video_saturation ?? 1} onChange={event => patchScene({ video_saturation: Number(event.target.value) })} />
            <output>{Math.round((scene.video_saturation ?? 1) * 100)}%</output>
          </Row></>}
          {scene.video_effect === 'blur' && <Row label={t('Blur')}>
            <input aria-label={t('Blur')} type="range" min={0} max={4} step={.1}
              value={scene.video_blur ?? 1} onChange={event => patchScene({ video_blur: Number(event.target.value) })} />
            <output>{(scene.video_blur ?? 1).toFixed(1)}%</output>
          </Row>}
          {(scene.video_effect === 'saturation' || scene.video_effect === 'blur') && <>
            <Row label={t('Layer start (s)')}>
              <input aria-label={t('Layer start (s)')} type="number" min={0} step={.05}
                max={scene.video_effect_end ?? scene.end - scene.start} value={scene.video_effect_start ?? 0}
                onChange={event => patchScene({ video_effect_start: Math.min(scene.video_effect_end ?? scene.end - scene.start,
                  Math.max(0, Number(event.target.value))) })} />
            </Row>
            <Row label={t('Layer length (s)')}>
              <input aria-label={t('Layer length (s)')} type="number" min={0} step={.05}
                max={Math.max(0, scene.end - scene.start - (scene.video_effect_start ?? 0))}
                value={Math.max(0, (scene.video_effect_end ?? scene.end - scene.start) - (scene.video_effect_start ?? 0))}
                onChange={event => patchScene({ video_effect_end: Math.min(scene.end - scene.start,
                  (scene.video_effect_start ?? 0) + Math.max(0, Number(event.target.value))) })} />
            </Row>
          </>}
          <Row label={t('Scene video mask')}>
            <Select aria-label={t('Scene video mask')} value={scene.video_mask ?? 'none'}
              options={[{ value: 'none', label: t('No mask') }, { value: 'cinema', label: t('Cinema bars') }, { value: 'inset', label: t('Inset frame') }]}
              onChange={video_mask => patchScene({ video_mask })} />
          </Row>
          {([
            ['video_x', t('Video horizontal offset'), -.5, .5, .01, 0],
            ['video_y', t('Video vertical offset'), -.5, .5, .01, 0],
            ['video_scale_x', t('Width'), .5, 2, .01, scene.video_scale ?? 1],
            ['video_scale_y', t('Height'), .5, 2, .01, scene.video_scale ?? 1],
            ['video_rotation', t('Video rotation'), -180, 180, 1, 0],
            ['video_opacity', t('Video opacity'), 0, 1, .01, 1],
          ] as const).map(([field, label, min, max, step, initial]) => <Row stack key={field} label={label}>
            <input type="range" aria-label={label} min={min} max={max} step={step} value={scene[field] ?? initial}
              onChange={event => patchScene({ [field]: Number(event.target.value) })} />
            <label><input key={`${scene.id}:${scene[field] ?? initial}`} type="number"
              aria-label={`${label} (${field === 'video_rotation' ? '°' : '%'})`}
              min={field === 'video_rotation' ? min : Math.round(min * 100)}
              max={field === 'video_rotation' ? max : Math.round(max * 100)}
              defaultValue={field === 'video_rotation' ? scene[field] ?? initial : Math.round((scene[field] ?? initial) * 100)}
              onBlur={event => {
                const value = event.target.valueAsNumber / (field === 'video_rotation' ? 1 : 100)
                if (Number.isFinite(value) && value >= min && value <= max) {
                  if (value !== (scene[field] ?? initial)) patchScene({ [field]: value })
                }
                else event.target.value = event.target.defaultValue
              }}
              onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }} />
              {field === 'video_rotation' ? '°' : '%'}</label>
          </Row>)}
          <Row label={t('Video blend mode')}>
            <Select aria-label={t('Video blend mode')} value={scene.video_blend ?? 'normal'}
              options={[{ value: 'normal', label: t('Normal') }, { value: 'multiply', label: t('Multiply') }]}
              onChange={video_blend => patchScene({ video_blend })} />
          </Row>
          <Btn size="sm" onClick={() => patchScene({ video_effect: 'none', video_saturation: 1, video_blur: 1, video_effect_start: 0, video_effect_end: null, video_mask: 'none', video_blend: 'normal',
            video_x: 0, video_y: 0, video_rotation: 0, video_scale: 1,
            video_scale_x: null, video_scale_y: null, video_opacity: 1 })}>{t('Reset video properties')}</Btn>
        </>}
      </>}
      {scene && !draft.packaging && <SceneGraphicSettings key={scene.id} graphic={scene.graphic}
        onChange={graphic => patchScene({ graphic })} />}
      {draft.packaging && <PackagingSettings draft={draft} patch={patch} />}
      {hookDrawn && <details className="ac-disclosure studio-hook-settings" open={!!draft.hook.trim() || undefined}>
        <summary>{t("Opening text (optional)")}</summary>
        <Row stack label={t("Opening text")} hint={t("Large text over the first shot for up to 4 seconds — good for gameplay and promos; leave empty for interviews and explainers.")}>
          <textarea className="ac-input ac-textarea" style={{ minHeight: 56 }} aria-label={t("Opening title text")} maxLength={120} value={draft.hook} placeholder={t("For example: a question, or a one-line takeaway")} onChange={e => patch({ hook: e.target.value })} />
        </Row>
        {!!draft.hook.trim() && <>
          <Row stack label={t("Title style")} hint={t("Thumbnails are design references; the actual text shows in the preview on the left.")}>
            <div className="studio-tiles studio-tiles--3" role="radiogroup" aria-label={t("Title style")}>
              {titlePresets.map(preset => <button type="button" key={preset.value} className="studio-tile" role="radio" aria-checked={style === preset.value}
                onClick={() => patch({ title_style: preset.value, title_template_version: isArtworkStyle(preset.value) ? 6 : 1, title_accent: null })}>
                {titleDesignThumbnails[preset.value]
                  ? <img className="studio-tile-image" src={titleDesignThumbnails[preset.value]} alt="" width={360} height={240} />
                  : <span className="studio-tile-sample studio-tile-sample--center"><span className={`studio-hook studio-hook--${preset.value}`}>{t("Title")}</span></span>}
                <span className="studio-tile-label">{t(preset.label)}</span>
              </button>)}
            </div>
          </Row>
          {artwork && <details className="ac-disclosure">
            <summary>{t("Adjust text style")}</summary>
            <Row label={t("Style version")}>
              <Select aria-label={t("Style version")} size="small" style={{ width: 160 }} value={draft.title_template_version ?? 1}
                options={titleVersions(draft.title_style).map(v => ({ value: v.value, label: t(v.label) }))}
                onChange={value => patch({ title_template_version: value as Draft['title_template_version'] })} />
            </Row>
            {(style === 'custom' || (draft.title_template_version === 6 && !['comic', 'pixel', 'frosted'].includes(style))) && <Row label={t('Title font family')} hint={t('Changes the rendered font while keeping the selected title design.')}>
              <Select aria-label={t('Title font family')} size="small" value={draft.title_font_family ?? 'display'}
                options={[{ value: 'display', label: t('Display') }, { value: 'condensed', label: t('Condensed') }, { value: 'sans', label: t('Sans serif') }]}
                onChange={title_font_family => patch({ title_font_family: title_font_family as NonNullable<Draft['title_font_family']> })} />
            </Row>}
            {style === 'custom' && <TitleTypographySettings draft={draft} patch={patch} />}
            {style !== 'custom' && <Row stack label={t('Title accent color')}>
              <ColorValueInput label={t('Title accent color')} value={draft.title_accent || ACCENT_DEFAULT[style] || '#dfff00'}
                defaultValue={ACCENT_DEFAULT[style] || '#dfff00'} onChange={title_accent => patch({ title_accent })} />
            </Row>}
            <Row label={t('Title blend mode')}>
              <Select aria-label={t('Title blend mode')} size="small" value={draft.title_blend_mode ?? 'normal'}
                options={[
                  { value: 'normal', label: t('Normal') }, { value: 'multiply', label: t('Multiply') },
                  { value: 'screen', label: t('Screen') }, { value: 'overlay', label: t('Overlay') },
                  { value: 'darken', label: t('Darken') }, { value: 'lighten', label: t('Lighten') },
                ]}
                onChange={title_blend_mode => patch({ title_blend_mode: title_blend_mode as NonNullable<Draft['title_blend_mode']> })} />
            </Row>
            <Row stack label={t("Text size")}>
              <input type="range" aria-label={t("Text size")} min=".5" max="2" step=".05" value={draft.title_scale ?? 1} onChange={e => patch({ title_scale: Number(e.target.value) })} />
              <output>{Math.round((draft.title_scale ?? 1) * 100)}%</output>
            </Row>
            <Row stack label={t('Title width')}>
              <input type="range" aria-label={t('Title width')} min=".5" max="2" step=".05" value={draft.title_scale_x ?? 1} onChange={e => patch({ title_scale_x: Number(e.target.value) })} />
              <output>{Math.round((draft.title_scale_x ?? 1) * 100)}%</output>
            </Row>
            <Row stack label={t('Title height')}>
              <input type="range" aria-label={t('Title height')} min=".5" max="2" step=".05" value={draft.title_scale_y ?? 1} onChange={e => patch({ title_scale_y: Number(e.target.value) })} />
              <output>{Math.round((draft.title_scale_y ?? 1) * 100)}%</output>
            </Row>
            <Row stack label={t('Layer rotation')}>
              <input type="range" aria-label={t('Layer rotation')} min="-180" max="180" step="1" value={draft.title_rotation ?? 0} onChange={e => patch({ title_rotation: Number(e.target.value) })} />
              <output>{draft.title_rotation ?? 0} deg</output>
            </Row>
            <Row stack label={t('Title rotation keyframes')}>
              <div className="studio-keyframe-actions">
                <Btn size="sm" onClick={() => setTitleRotationKeyframe(Math.min(titleKeyframeTime, draft.title_duration ?? 4), titleRotationValue)}>{t('Add keyframe at playhead')} · {titleKeyframeTime.toFixed(2)}s</Btn>
                <span>{Math.round(titleRotationValue)}°</span>
              </div>
              <svg className="studio-keyframe-curve" viewBox="0 0 300 100" preserveAspectRatio="none" role="img" aria-label={t('Rotation curve')}
                onClick={event => {
                  const rect = event.currentTarget.getBoundingClientRect()
                  if (!rect.width || !rect.height) return
                  const x = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
                  const y = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height))
                  setTitleRotationKeyframe(x * (draft.title_duration ?? 4), 180 - y * 360)
                }}>
                <line x1="0" y1="0" x2="300" y2="0" /><line x1="0" y1="100" x2="300" y2="100" />
                {titleRotationKeyframes.length > 0 && <polyline points={scalarCurve(titleRotationKeyframes, titleDuration, -180, 180)} />}
                {titleRotationKeyframes.map((frame, index) => <circle key={`${frame.time}-${index}`} cx={Math.max(0, Math.min(300, frame.time / Math.max(.5, draft.title_duration ?? 4) * 300))} cy={100 - (frame.value + 180) / 360 * 100} r="4" />)}
              </svg>
              {titleRotationKeyframes.map((frame, index) => <div className="studio-keyframe-row" key={`${frame.time}-${index}`}>
                <span>{frame.time.toFixed(2)}s</span>
                <label><input type="number" aria-label={t('Keyframe value')} min={-180} max={180}
                  value={Math.round(frame.value * 1)} onChange={event => {
                    const value = event.target.valueAsNumber / 1
                    if (Number.isFinite(value) && value >= -180 && value <= 180) setTitleRotationKeyframe(frame.time, value, frame.easing)
                  }} /> °</label>
                <select aria-label={t('Easing')} value={frame.easing ?? 'linear'} onChange={event =>
                  setTitleRotationKeyframe(frame.time, frame.value, event.target.value as NonNullable<Draft['title_rotation_keyframes']>[number]['easing'])}>
                  <option value="linear">{t('Linear')}</option><option value="ease_in">{t('Ease in')}</option>
                  <option value="ease_out">{t('Ease out')}</option><option value="ease_in_out">{t('Ease in and out')}</option>
                  <option value="step">{t('Step')}</option>
                </select>
                <Btn size="sm" variant="text" aria-label={t('Remove keyframe')} onClick={() =>
                  patch({ title_rotation_keyframes: titleRotationKeyframes.filter((_, item) => item !== index) })}>x</Btn>
              </div>)}
            </Row>

              <Row stack label={t('Title opacity')}>
                <input type="range" aria-label={t('Title opacity')} min="0" max="1" step=".01" value={draft.title_opacity ?? 1} onChange={e => patch({ title_opacity: Number(e.target.value) })} />
                <output>{Math.round((draft.title_opacity ?? 1) * 100)}%</output>
              </Row>
              <Row stack label={t('Title opacity keyframes')}>
                <div className="studio-keyframe-actions">
                  <Btn size="sm" onClick={() => setTitleOpacityKeyframe(Math.min(titleKeyframeTime, draft.title_duration ?? 4), titleOpacityValue)}>{t('Add keyframe at playhead')} · {titleKeyframeTime.toFixed(2)}s</Btn>
                  <span>{Math.round(titleOpacityValue * 100)}%</span>
                </div>
                <svg className="studio-keyframe-curve" viewBox="0 0 300 100" preserveAspectRatio="none" role="img" aria-label={t('Opacity curve')}
                  onClick={event => {
                    const rect = event.currentTarget.getBoundingClientRect()
                    if (!rect.width || !rect.height) return
                    const x = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
                    const y = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height))
                    setTitleOpacityKeyframe(x * (draft.title_duration ?? 4), 1 - y)
                  }}>
                  <line x1="0" y1="0" x2="300" y2="0" /><line x1="0" y1="100" x2="300" y2="100" />
                  {titleOpacityKeyframes.length > 0 && <polyline points={scalarCurve(titleOpacityKeyframes, titleDuration, 0, 1)} />}
                  {titleOpacityKeyframes.map((frame, index) => <circle key={`${frame.time}-${index}`} cx={Math.max(0, Math.min(300, frame.time / Math.max(.5, draft.title_duration ?? 4) * 300))} cy={100 - frame.value * 100} r="4" />)}
                </svg>
                {titleOpacityKeyframes.map((frame, index) => <div className="studio-keyframe-row" key={`${frame.time}-${index}`}>
                  <span>{frame.time.toFixed(2)}s</span>
                <label><input type="number" aria-label={t('Keyframe value')} min={0} max={100}
                  value={Math.round(frame.value * 100)} onChange={event => {
                    const value = event.target.valueAsNumber / 100
                    if (Number.isFinite(value) && value >= 0 && value <= 1) setTitleOpacityKeyframe(frame.time, value, frame.easing)
                  }} /> %</label>
                  <select aria-label={t('Easing')} value={frame.easing ?? 'linear'} onChange={event =>
                    setTitleOpacityKeyframe(frame.time, frame.value, event.target.value as NonNullable<Draft['title_opacity_keyframes']>[number]['easing'])}>
                    <option value="linear">{t('Linear')}</option><option value="ease_in">{t('Ease in')}</option>
                    <option value="ease_out">{t('Ease out')}</option><option value="ease_in_out">{t('Ease in and out')}</option>
                    <option value="step">{t('Step')}</option>
                  </select>
                  <Btn size="sm" variant="text" aria-label={t('Remove keyframe')} onClick={() =>
                    patch({ title_opacity_keyframes: titleOpacityKeyframes.filter((_, item) => item !== index) })}>x</Btn>
                </div>)}
              </Row>
              <Row stack label={t('Title horizontal position')}>
                <input type="range" aria-label={t('Title horizontal position')} min=".05" max=".95" step=".01" value={draft.title_x ?? .5} onChange={e => patch({ title_x: Number(e.target.value) })} />
                <output>{Math.round((draft.title_x ?? .5) * 100)}%</output>
                <div className="studio-keyframe-actions">
                  <Btn size="sm" onClick={() => setTitleXKeyframe(Math.min(titleKeyframeTime, draft.title_duration ?? 4), titleXKeyframeValue)}>{t('Add keyframe at playhead')} · {titleKeyframeTime.toFixed(2)}s</Btn>
                  <span>{Math.round(titleXKeyframeValue * 100)}%</span>
                </div>
                <svg className="studio-keyframe-curve" viewBox="0 0 300 100" preserveAspectRatio="none" role="img"
                  aria-label={t('Title horizontal position')} onClick={event => {
                    const rect = event.currentTarget.getBoundingClientRect()
                    if (!rect.width || !rect.height) return
                    const x = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
                    const y = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height))
                    setTitleXKeyframe(x * titleDuration, .05 + (1 - y) * .90)
                  }}>
                  <line x1="0" y1="0" x2="300" y2="0" /><line x1="0" y1="100" x2="300" y2="100" />
                  {titleXKeyframes.length > 0 && <polyline points={scalarCurve(titleXKeyframes, titleDuration, .05, .95)} />}
                  {titleXKeyframes.map(frame => <circle key={frame.time} cx={frame.time / titleDuration * 300}
                    cy={100 - (frame.value - .05) / .90 * 100} r="4" />)}
                </svg>
                {titleXKeyframes.map((frame, index) => <div className="studio-keyframe-row" key={`${frame.time}-${index}`}>
                  <span>{frame.time.toFixed(2)}s</span>
                <label><input type="number" aria-label={t('Keyframe value')} min={5} max={95}
                  value={Math.round(frame.value * 100)} onChange={event => {
                    const value = event.target.valueAsNumber / 100
                    if (Number.isFinite(value) && value >= 0.05 && value <= 0.95) setTitleXKeyframe(frame.time, value, frame.easing)
                  }} /> %</label>
                  <select aria-label={t('Easing')} value={frame.easing ?? 'linear'} onChange={event =>
                    setTitleXKeyframe(frame.time, frame.value, event.target.value as NonNullable<Draft['title_x_keyframes']>[number]['easing'])}>
                    <option value="linear">{t('Linear')}</option><option value="ease_in">{t('Ease in')}</option>
                    <option value="ease_out">{t('Ease out')}</option><option value="ease_in_out">{t('Ease in and out')}</option>
                    <option value="step">{t('Step')}</option>
                  </select>
                  <Btn size="sm" variant="text" aria-label={t('Remove keyframe')} onClick={() =>
                    patch({ title_x_keyframes: titleXKeyframes.filter((_, item) => item !== index) })}>x</Btn>
                </div>)}
              </Row>
            <Row stack label={t("Text position")}>
              <input type="range" aria-label={t("Text position")} min=".06" max=".70" step=".01" value={draft.title_y ?? .12} onChange={e => patch({ title_y: Number(e.target.value) })} />
              <output>{Math.round((draft.title_y ?? .12) * 100)}%</output>
            </Row>
            <Row stack label={t('Title vertical position keyframes')}>
              <div className="studio-keyframe-actions">
                <Btn size="sm" onClick={() => setTitleKeyframe(Math.min(titleKeyframeTime, draft.title_duration ?? 4), titleKeyframeValue)}>{t('Add keyframe at playhead')} · {titleKeyframeTime.toFixed(2)}s</Btn>
                <span>{Math.round(titleKeyframeValue * 100)}%</span>
              </div>
              <svg className="studio-keyframe-curve" viewBox="0 0 300 100" role="img" aria-label={t('Position curve')}
                onClick={event => {
                  const rect = event.currentTarget.getBoundingClientRect()
                  if (!rect.width || !rect.height) return
                  const x = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
                  const y = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height))
                  setTitleKeyframe(x * (draft.title_duration ?? 4), .06 + (1 - y) * .64)
                }}>
                <line x1="0" y1="0" x2="300" y2="0" />
                <line x1="0" y1="100" x2="300" y2="100" />
                {titleKeyframes.length > 0 && <polyline points={scalarCurve(titleKeyframes, titleDuration, .06, .70)} />}
                {titleKeyframes.map((frame, index) => <circle key={`${frame.time}-${index}`}
                  cx={Math.max(0, Math.min(300, frame.time / Math.max(.5, draft.title_duration ?? 4) * 300))}
                  cy={100 - (frame.value - .06) / .64 * 100} r="4" />)}
              </svg>
              {titleKeyframes.map((frame, index) => <div className="studio-keyframe-row" key={`${frame.time}-${index}`}>
                <span>{frame.time.toFixed(2)}s</span>
                <label><input type="number" aria-label={t('Keyframe value')} min={6} max={70}
                  value={Math.round(frame.value * 100)} onChange={event => {
                    const value = event.target.valueAsNumber / 100
                    if (Number.isFinite(value) && value >= 0.06 && value <= 0.7) setTitleKeyframe(frame.time, value, frame.easing)
                  }} /> %</label>
                <select aria-label={t('Easing')} value={frame.easing ?? 'linear'} onChange={event =>
                  setTitleKeyframe(frame.time, frame.value, event.target.value as NonNullable<Draft['title_y_keyframes']>[number]['easing'])}>
                  <option value="linear">{t('Linear')}</option><option value="ease_in">{t('Ease in')}</option>
                  <option value="ease_out">{t('Ease out')}</option><option value="ease_in_out">{t('Ease in and out')}</option>
                  <option value="step">{t('Step')}</option>
                </select>
                <Btn size="sm" variant="text" aria-label={t('Remove keyframe')} onClick={() =>
                  patch({ title_y_keyframes: titleKeyframes.filter((_, item) => item !== index) })}>×</Btn>
              </div>)}
            </Row>
            {!['pixel', 'frosted'].includes(style) && <Row label={t("Entrance animation")} hint={t("Translation and animation are final in the rendered video; manual line breaks are supported.")}>
              <Switch size="small" checked={draft.title_motion ?? true} onChange={value => patch({ title_motion: value })} />
            </Row>}
          </details>}
        </>}
      </details>}

      {!draft.packaging && <Row label={t("Text language")} hint={t("Choosing a language translates the opening title and subtitles when rendering.")}>
        <Select aria-label={t("Text language")} size="small" style={{ width: 140 }} value={draft.language}
          options={languages.map(l => ({ value: l.value, label: l.value === 'source' ? t("Original language") : l.label }))}
          onChange={value => patch({ language: value as Draft['language'] })} />
      </Row>}
      <Row label={t("Cover")} hint={coverHref ? t("A titled cover is generated per platform when publishing; a video frame works too.") : t("After exporting, generate a titled cover on the publish page.")}>
        {coverHref && <Btn size="sm" variant="text" onClick={() => onOpenCover(coverHref)}>{t("Generate")}</Btn>}
      </Row>
    </div>
  </aside>
}
