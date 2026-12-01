import { useEffect, useRef, useState, type ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'
import { t } from '../../i18n'
import { Dialog } from '../../ui'
import CreativeImport from './CreativeImport'
import { studioApi, errorText } from './api'
import { recommendedClipCount, sourceDuration, validVideoUrl, type GenerationSource, type SourceMetadata } from './generationSource'
import { TimeWindowPage, MomentsPage, formatTime, parseTime, nextManualRange, type ManualMoment } from './GenerationTiming'
import CaptionStylePage from './CaptionStylePage'
import HookStylePanel, { DEFAULT_HOOK_LOOK, type HookLook } from './HookStylePanel'
import LayoutBoxEditor from './LayoutBoxEditor'
import type { Look } from './looks'
import { FALLBACK_CAMERA, splitPlan, type Box } from './splitLayout'
import type { GenerationOptions, SourceWindow } from './types'
import './generate-clips.css'

/** showTrigger=false: the page header owns the "Generate clips" button (reference layout).
 * openRequest: a new key opens the wizard (link prefilled, or the upload tab). */
const FORMAT_PLATFORMS: Record<'vertical' | 'landscape' | 'both', readonly string[]> = {
  vertical: ['tiktok', 'youtube_shorts'],
  landscape: ['original'],
  both: ['tiktok', 'youtube_shorts', 'original'],
}

export type WizardRequest = { key: string; url?: string; upload?: boolean }
type Props = ComponentProps<typeof CreativeImport> & { showTrigger?: boolean; openRequest?: WizardRequest | null }

export default function GenerateClipsEntry({ showTrigger = true, openRequest = null, ...props }: Props) {
  useTranslation()
  const [open, setOpen] = useState(false)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  // Plan 8 (legal): downloading from a site is only for videos you own or may use.
  const [rights, setRights] = useState(false)
  // Plan 6: the end of the wizard is just the file format and quality, then Generate.
  const [format, setFormat] = useState<'vertical' | 'landscape' | 'both'>('vertical')
  const [quality, setQuality] = useState<NonNullable<GenerationOptions['export_quality']>>('standard')
  const [stock, setStock] = useState(false)
  // Plan 4: stock footage needs the user's own Pexels key; say so instead of silently adding nothing.
  const [stockKey, setStockKey] = useState<boolean | null>(null)
  useEffect(() => {
    if (!stock || stockKey !== null) return
    studioApi.stockFootageStatus?.()?.then(status => setStockKey(!!status?.has_key)).catch(() => setStockKey(null))
  }, [stock, stockKey])
  const [captions, setCaptions] = useState(true)
  const [hook, setHook] = useState(true)
  const [hookLook, setHookLook] = useState<Required<HookLook>>(DEFAULT_HOOK_LOOK)
  const [banner, setBanner] = useState(false)
  const [handle, setHandle] = useState('')
  const [titleStyle, setTitleStyle] = useState<GenerationOptions['title_style']>('clickbait')
  const [range, setRange] = useState<SourceWindow | null>(null)
  const [manual, setManual] = useState<ManualMoment[]>([])
  const [count, setCount] = useState<number | null>(null)
  const [manualOnly, setManualOnly] = useState(true)
  const [partBoundaries, setPartBoundaries] = useState<number[] | null>(null)
  const [clipType, setClipType] = useState<GenerationOptions['clip_type']>('default')
  const [streamRegion, setStreamRegion] = useState(['', '', '', ''])
  const [gameplayRegion, setGameplayRegion] = useState(['', '', '', ''])
  const crops = [streamRegion, gameplayRegion].map(fields => {
    if (fields.every(value => value.trim() === '')) return null
    const [x, y, width, height] = fields.map(value => value.trim() ? Number(value) / 100 : NaN)
    if (!(x >= 0 && y >= 0 && width > 0 && height > 0 && x + width <= 1 + 1e-9 && y + height <= 1 + 1e-9)) return undefined
    return [x, y, Math.min(width, 1 - x), Math.min(height, 1 - y)] as [number, number, number, number]
  })
  const splitType = clipType === 'stream' || clipType === 'gaming'
  // Clip type 6 (commentary) needs the camera box too, but no camera/gameplay split.
  const cameraType = splitType || clipType === 'commentary'
  const validRegion = !cameraType || crops.every(crop => crop !== undefined)
  const [streamShare, setStreamShare] = useState(50)
  // Plan 2: a real frame + the detected (or remembered) camera box for the layout editor.
  const [layout, setLayout] = useState<{ status: 'idle' | 'loading' | 'ready' | 'error'; frame: string | null; note: string; key: string | null }>({ status: 'idle', frame: null, note: '', key: null })
  const regionTouched = useRef(false)
  const toFields = (box: Box | null) => box ? box.map(value => String(Math.round(value * 100000) / 1000)) : ['', '', '', '']
  const setCameraBox = (box: Box) => { regionTouched.current = true; setStreamRegion(toFields(box)) }
  const setGameplayBox = (box: Box | null) => { regionTouched.current = true; setGameplayRegion(toFields(box)) }

  const [captionFont, setCaptionFont] = useState<GenerationOptions['caption_font']>('burbank')
  const [captionMode, setCaptionMode] = useState<GenerationOptions['caption_mode']>('karaoke')
  const [highlightColor, setHighlightColor] = useState('#FFD700')
  const [captionSize, setCaptionSize] = useState(1)
  const [colorLook, setColorLook] = useState<Look>('original')
  const [captionPosition, setCaptionPosition] = useState<[number, number] | null>(null)
  const [cutSilence, setCutSilence] = useState(false)
  const [partsMode, setPartsMode] = useState(false)
  const [partDuration, setPartDuration] = useState('60')
  const validDuration = !partsMode || (Number.isFinite(Number(partDuration)) && Number(partDuration) >= 1 / 30)
  const [kind, setKind] = useState<'link' | 'file'>('link')
  const [url, setUrl] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [browser, setBrowser] = useState('')
  const [metadata, setMetadata] = useState<SourceMetadata | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const sourceSize: [number, number] = [Number(metadata?.width) || 1920, Number(metadata?.height) || 1080]
  useEffect(() => {
    if (!cameraType || !metadata || layout.status !== 'idle') return
    let live = true
    const token = metadata.inspect_token, key = metadata.layout_key ?? null
    setLayout({ status: 'loading', frame: metadata.thumbnail ?? null, note: '', key })
    const apply = (camera: Box | null | undefined, gameplay: Box | null | undefined, share: number | undefined, note: string, frame: string | null) => {
      if (!live) return
      if (!regionTouched.current) {
        if (camera) setStreamRegion(toFields(camera))
        if (gameplay) setGameplayRegion(toFields(gameplay))
        if (share) setStreamShare(Math.round(share * 100))
      }
      setLayout({ status: 'ready', frame: frame ?? metadata.thumbnail ?? null, note, key })
    }
    const request = token && studioApi.layoutDetect
      ? studioApi.layoutDetect({ token, duration: Number(metadata.duration) || 1, key })
        .then(found => found.remembered
          ? apply(found.remembered.camera, found.remembered.gameplay, found.remembered.share, t('Using the layout you saved for this channel. Drag the boxes to change it.'), found.frame)
          : apply(found.detected, null, undefined, found.detected ? t('Camera found automatically. Drag the red box to adjust it.') : t('No camera found. Drag the red box onto the facecam.'), found.frame))
      : key && studioApi.layoutMemory
        ? studioApi.layoutMemory(key).then(found => found.layout
          ? apply(found.layout.camera, found.layout.gameplay, found.layout.share, t('Using the layout you saved for this channel. Drag the boxes to change it.'), null)
          : apply(null, null, undefined, t('Drag the red box onto the facecam.'), null))
        : Promise.resolve(apply(null, null, undefined, t('Drag the red box onto the facecam.'), null))
    request.catch(() => { if (live) setLayout({ status: 'error', frame: metadata.thumbnail ?? null, note: t('Automatic camera detection is unavailable. Drag the red box onto the facecam.'), key }) })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraType, metadata])
  const flight = useRef<AbortController | null>(null)
  const revision = useRef(0)
  const current = useRef(false)
  useEffect(() => () => { revision.current += 1; flight.current?.abort() }, [])
  const invalidate = () => {
    revision.current += 1; flight.current?.abort(); current.current = false
    setBusy(false); setError(''); setMetadata(null); resetTiming()
    setLayout({ status: 'idle', frame: null, note: '', key: null }); regionTouched.current = false
    setStreamRegion(['', '', '', '']); setGameplayRegion(['', '', '', ''])
  }
  const resetTiming = () => { setRange(null); setManual([]); setCount(null); setPartBoundaries(null) }
  const close = () => { invalidate(); setFile(null); setUrl(''); setBrowser(''); setKind('link'); setOpen(false); setAdvancedOpen(false) }
  // Every "Generate clips" entry (top bar, Home, Studio) opens this one wizard on the Clips page.
  useEffect(() => {
    if (!openRequest) return
    invalidate(); setFile(null); setBrowser('')
    setKind(openRequest.upload ? 'file' : 'link')
    setUrl(openRequest.url || '')
    setOpen(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openRequest?.key])
  const inspect = async () => {
    if (current.current) return
    if (kind === 'link' && !validVideoUrl(url.trim())) { setError(t('Enter a supported HTTPS video URL.')); return }
    if (kind === 'link' && !rights) { setError(t('Confirm that you own this video or have permission to use it.')); return }
    if (kind === 'file' && !file) { setError(t('Choose a video file.')); return }
    if (metadata) return
    const ticket = ++revision.current
    const controller = new AbortController()
    flight.current = controller; current.current = true; setBusy(true); setError('')
    try {
      const result = kind === 'file'
        ? await studioApi.inspectFile(file!, controller.signal)
        : await studioApi.inspectUrl({ url: url.trim(), ...(browser ? { browser } : {}) }, controller.signal)
      if (ticket !== revision.current) return
      if (!sourceDuration(result.duration)) throw new Error(t('Video duration is unavailable. Retry with a recorded video or upload a file.'))
      setMetadata(result)
    } catch (e) {
      if (ticket === revision.current) setError(t(errorText(e)))
    } finally {
      if (ticket === revision.current) { setBusy(false); current.current = false }
    }
  }
  const total = metadata?.duration ?? 0
  const sourceWindow = range ?? { start: 0, end: total }
  const selectedManual = manual.filter(row => row.selected)
  const onlyManual = manualOnly && selectedManual.length > 0
  const clipCount = onlyManual ? selectedManual.length : count ?? Math.max(selectedManual.length, recommendedClipCount(sourceWindow.end - sourceWindow.start) ?? 1)
  const manualRanges = selectedManual.map(row => ({ start: parseTime(row.start), end: parseTime(row.end), title: row.title.trim(), description: row.description.trim(), imported: row.imported, issue: row.issue }))
  const validManual = manualRanges.every(({ start, end, title, issue }, i) =>
    Number.isFinite(start) && Number.isFinite(end) && title.length > 0 && !issue &&
    start >= sourceWindow.start && end <= sourceWindow.end && end > start &&
    !manualRanges.slice(0, i).some(previous => previous.start === start && previous.end === end))
  const validParts = validDuration && (!partBoundaries ||
    [sourceWindow.start, ...partBoundaries].every((start, i) =>
      (partBoundaries[i] ?? sourceWindow.end) - start >= 1 / 30 - 1e-8))
  const validMoments = partsMode ? validParts : validManual && Number.isSafeInteger(clipCount) && clipCount >= Math.max(1, selectedManual.length)
  const updateWindow = (value: SourceWindow) => {
    if (value.start === sourceWindow.start && value.end === sourceWindow.end) return
    setRange(value)
    setPartBoundaries(null)
  }
  const updatePartDuration = (value: string) => { setPartDuration(value); setPartBoundaries(null) }
  const addManual = () => {
    const occupied = manual.map(row => ({ start: parseTime(row.start), end: parseTime(row.end) }))
    const gap = nextManualRange(sourceWindow, occupied)
    if (!gap) return
    setManual([...manual, { start: formatTime(gap.start), end: formatTime(gap.end), title: `Clip ${manual.length + 1}`, description: '', selected: true }])
    setCount(Math.max((onlyManual ? count : clipCount) || 0, selectedManual.length + 1))
  }
  const updateManual = (rows: ManualMoment[]) => {
    const currentSelected = manual.filter(row => row.selected).length
    const nextSelected = rows.filter(row => row.selected).length
    setManual(rows)
    if (count === currentSelected) setCount(nextSelected)
  }
  // Preview = file: the box shown on the real frame is the box the export uses.
  const cameraSent = cameraType && metadata ? crops[0] ?? (metadata.inspect_token && layout.frame ? FALLBACK_CAMERA : null) : null
  const generationOptions: GenerationOptions = {
    version: 1, clip_type: clipType, parts_mode: partsMode, part_duration: partsMode ? Number(partDuration) : 60,
    stream_camera_share: streamShare / 100, caption_position: captionPosition,
    stream_camera_region: cameraSent,
    stream_gameplay_region: splitType ? crops[1] ?? null : null,
    ...(cameraType && layout.key ? { layout_key: layout.key } : {}),
    clip_count: partsMode ? null : clipCount, manual_clips: partsMode ? [] : manualRanges.map(({ start, end, title, description }) => ({ start, end, title, description })), part_boundaries: partsMode ? partBoundaries : null, processing_configured: true, stock_footage: stock, cut_silence: cutSilence, captions,
    text_hook: hook, social_banner: banner, social_handle: handle.trim(), title_style: titleStyle,
    caption_style_configured: true, caption_mode: captionMode, caption_font: captionFont, highlight_color: highlightColor,
    caption_size: captionSize, color_look: colorLook, ...hookLook, export_quality: quality, landscape: format !== 'vertical',
  }
  // Plan 2: remember this channel's layout for next time (only boxes the user saw on the frame).
  const rememberLayout = () => {
    if (cameraType && layout.key && cameraSent && studioApi.saveLayoutMemory) {
      void studioApi.saveLayoutMemory({ key: layout.key, clip_type: clipType as 'stream' | 'gaming' | 'commentary', camera: cameraSent, gameplay: crops[1] ?? null, share: streamShare / 100 }).catch(() => {})
    }
  }
  // The whole video is not a window: send one only when the user narrowed it.
  const narrowed = range && (range.start > 0.5 || range.end < total - 0.5) ? range : undefined
  const generation: GenerationSource | null = metadata ? { kind, url: url.trim(), file, browser, metadata, generationOptions, sourceWindow: narrowed } : null
  // Plan 1: a grey button always says why.
  const momentProblem = () => {
    if (partsMode) return validParts ? '' : t('Each part needs at least one frame. Merge short parts or change the duration.')
    const bad = manualRanges.findIndex(({ start, end, title, issue }) => !title || issue || !Number.isFinite(start) || !Number.isFinite(end) || end <= start)
    if (bad >= 0) return t('Clip {{number}} needs a title and a valid start and end time.', { number: manual.indexOf(selectedManual[bad]) + 1 })
    if (manualRanges.some(({ start, end }) => start < sourceWindow.start || end > sourceWindow.end)) return t('A clip is outside the selected time window.')
    if (!validManual) return t('Two clips use the same time range.')
    if (!(Number.isSafeInteger(clipCount) && clipCount >= Math.max(1, selectedManual.length))) return t('Clip count must be at least the number of selected clips.')
    return ''
  }
  const sourceReason = kind === 'file' && !file ? t('Choose a video file first.') : kind === 'link' && !url.trim() ? t('Enter a video URL first.')
    : kind === 'link' && !rights ? t('Confirm that you own this video or have permission to use it.') : ''
  // Plan 6: one page. Every problem names itself; a problem inside Advanced options opens that section.
  const advancedReason = !metadata ? ''
    : !validDuration ? t('Enter a part duration of at least 1/30 second.')
    : !validRegion ? t('Fix the crop: it must stay inside the video frame.')
    : !validMoments ? momentProblem()
    : banner && !handle.trim() ? t('Type your social handle, or turn off Social banner.') : ''
  useEffect(() => { if (advancedReason) setAdvancedOpen(true) }, [advancedReason])
  const duration = sourceDuration(metadata?.duration)
  const recommendedCount = recommendedClipCount(metadata?.duration)
  const frame = layout.frame ?? metadata?.thumbnail ?? null
  const embedKey = `${kind}:${kind === 'file' ? `${file?.name}:${file?.size}` : url.trim()}`
  return <section className={showTrigger ? 'gc-entry' : 'gc-entry gc-entry--headless'}>
    {showTrigger && <><h1>{t('Create clips from a video')}</h1>
    <button type="button" className="gc-primary" onClick={() => setOpen(true)}>{t('Generate clips')}</button></>}
    <Dialog className="gc-dialog" open={open} onClose={close} title={<span className="gc-header"><span>{t('Generate clips')}</span>
      <span className="gc-step">{metadata ? t('Check the settings, then generate') : t('Pick a video')}</span></span>}>
      <button type="button" className="gc-close" aria-label={t('Close')} onClick={close}>×</button>
      {!metadata ? <>
        <h2>{t('VIDEO SOURCE')}</h2>
        <p className="gc-muted">{t('Long videos become clips. Shorts under 3 minutes get edited.')}</p>
        <div className="gc-tabs" role="group" aria-label={t('Video source')}>
          <button type="button" aria-pressed={kind === 'link'} disabled={busy} onClick={() => { if (kind !== 'link') { invalidate(); setKind('link') } }}>{t('URL')}</button>
          <button type="button" aria-pressed={kind === 'file'} disabled={busy} onClick={() => { if (kind !== 'file') { invalidate(); setKind('file') } }}>{t('UPLOAD FILE')}</button>
        </div>
        {kind === 'link' ? <>
          <label className="gc-field">{t('VIDEO URL')}<input type="url" value={url} placeholder={t('Enter a video URL…')} disabled={busy} onChange={e => { invalidate(); setUrl(e.target.value) }}
            onKeyDown={event => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
              event.preventDefault()
              void inspect()
            }} /></label>
          <p className="gc-muted"><em>{t('Supports YouTube, Twitch, Kick and Bilibili video URLs.')}</em></p>
          <label className="gc-processing-toggle gc-rights"><input type="checkbox" checked={rights} onChange={e => setRights(e.target.checked)} />
            {t('I own this video or have permission to use it (for example my own stream or a video licensed to me).')}</label>
          <details className="gc-browser"><summary>{t('Browser cookies (optional)')}</summary>
            <select aria-label={t('Browser cookies (optional)')} value={browser} disabled={busy} onChange={e => { invalidate(); setBrowser(e.target.value) }}>
              <option value="">{t('None')}</option>{['chrome', 'edge', 'firefox', 'safari'].map(name => <option key={name} value={name}>{name}</option>)}
            </select>
          </details>
        </> : <label className="gc-file">{t('Choose a video file.')}<input type="file" aria-label={t('UPLOAD FILE')} accept=".mp4,.mov,.mkv,.webm,.avi" disabled={busy} onChange={e => { invalidate(); setFile(e.target.files?.[0] || null) }} /><small>MP4 / MOV / MKV / WEBM / AVI</small></label>}
        {busy && <p className="gc-muted" role="status">{t('Reading video information...')}</p>}
        {!busy && sourceReason && <p className="gc-block-reason" role="status">{sourceReason}</p>}
        {error && <p className="gc-error" role="alert">{error}</p>}
        <div className="gc-footer"><button type="button" className="gc-back" onClick={close}>{t('Cancel')}</button>
          <button type="button" className="gc-primary" disabled={busy || !!sourceReason} title={sourceReason || undefined} onClick={() => void inspect()}>{t(error ? 'Retry preview' : 'Preview video')}</button>
        </div>
      </> : <>
        <div className="gc-source-card">
          <SourcePreview file={kind === 'file' ? file : null} thumbnail={metadata.thumbnail} />
          <div className="gc-source-card__info">
            <strong className="gc-video-title">{metadata.title || file?.name || url}</strong>
            <p className="gc-muted">{t('Duration: {{duration}}', { duration })} · {t('{{count}} recommended clips', { count: recommendedCount })}</p>
            {kind === 'link' && <a className="gc-source-link" href={url.trim()} target="_blank" rel="noreferrer">{t('Watch original video')}</a>}
            <button type="button" className="gc-link" onClick={() => invalidate()}>{t('Change video')}</button>
          </div>
        </div>
        <h2>{t('CLIP TYPE')}</h2>
        <p className="gc-muted">{t('How the vertical clip is framed. Stream and Gaming put the facecam above the gameplay.')}</p>
        <div className="gc-layouts" role="group" aria-label={t('CLIP TYPE')}>
          {([
            ['default', t('Default clips'), t('Centered crop with a blurred background.')],
            ['auto', t('Auto Detection'), t('Choose a layout from the video content.')],
            ['speaker', t('Speaker Detection'), t('Follow the active speaker.')],
            ['gaming', t('Gaming'), t('Small facecam on top, gameplay fills most of the screen (30 / 70).')],
            ['stream', t('Stream'), t('Facecam and gameplay share the screen half and half (50 / 50).')],
            ['commentary', t('Commentary (floating cam)'), t('Starts on your face, then your camera floats over the gameplay in a blue frame that pulses with your voice, with zooms and arrows on what you point at.')],
          ] as const).map(([value, label, description]) =>
            <button key={value} type="button" aria-pressed={clipType === value} onClick={() => setClipType(value)}>
              <span className={`gc-layout-icon gc-layout-icon--${value}`} aria-hidden="true"><i /><i /></span>
              <span className="gc-layout-copy"><strong>{label}</strong><small>{description}</small></span>
            </button>
          )}
        </div>
        <h2>{t('CAPTION STYLE')}</h2>
        <label className="gc-processing-toggle"><input type="checkbox" checked={captions} onChange={e => setCaptions(e.target.checked)} /> {t('Captions on the video')}</label>
        <CaptionStylePage enabled={captions} font={captionFont} onFont={setCaptionFont}
          mode={captionMode} onMode={setCaptionMode} color={highlightColor} onColor={setHighlightColor}
          position={captionPosition} onPosition={setCaptionPosition} banner={banner}
          size={captionSize} onSize={setCaptionSize} look={colorLook} onLook={setColorLook} lookFrame={frame}
          streamShare={splitType ? streamShare / 100 : undefined}
          split={splitType ? { frame: layout.frame, ...splitPlan(crops[0] || FALLBACK_CAMERA, crops[1] || null, streamShare / 100, sourceSize) } : undefined}
          layoutEditor={cameraType ? <>
            {layout.status === 'loading' && <p className="gc-muted" role="status">{t('Finding the camera…')}</p>}
            <LayoutBoxEditor mode={splitType ? 'split' : 'camera'} frame={layout.frame} source={sourceSize} camera={crops[0] || FALLBACK_CAMERA} gameplay={crops[1] || null}
              share={streamShare / 100} onCamera={setCameraBox} onGameplay={setGameplayBox} onShare={share => setStreamShare(Math.round(share * 100))}
              note={layout.note || undefined} />
          </> : undefined} />
        <HookStylePanel enabled={hook} onEnabled={setHook} value={hookLook} onChange={setHookLook} frame={frame} />
        <details className="gc-advanced" open={advancedOpen} onToggle={event => setAdvancedOpen((event.currentTarget as HTMLDetailsElement).open)}>
          <summary>{t('Advanced options')} <span className="gc-muted">{t('Time window, specific moments, parts, stock footage, banner')}</span></summary>
          {cameraType && <>
            {splitType && <label className="gc-stream-share">{t('Camera height')} {streamShare}%
              <input type="range" min="1" max="99" value={streamShare} onChange={e => setStreamShare(Number(e.target.value))} />
            </label>}
            {([
              ['Manual camera crop (%)', streamRegion, setStreamRegion],
              ['Manual gameplay crop (%)', gameplayRegion, setGameplayRegion],
            ] as const).map(([label, fields, setFields], cropIndex) => <details key={label}>
              <summary>{t(label)}</summary>
              {metadata.thumbnail && <div className="gc-crop-preview">
                <img src={metadata.thumbnail} alt={t('Video preview')} referrerPolicy="no-referrer" />
                {crops[cropIndex] && <span style={{
                  left: crops[cropIndex]![0] * 100 + '%', top: crops[cropIndex]![1] * 100 + '%',
                  width: crops[cropIndex]![2] * 100 + '%', height: crops[cropIndex]![3] * 100 + '%',
                }} />}
              </div>}
              <div className="gc-stream-region">
                {([t('Left'), t('Top'), t('Width'), t('Height')]).map((field, index) =>
                  <label key={index}>{field}<input type="number" min="0" max="100" step="any" value={fields[index]}
                    onChange={e => setFields(previous => previous.map((value, i) => i === index ? e.target.value : value))} /></label>
                )}
              </div>
              {crops[cropIndex] === undefined && <p role="alert">{t('Enter a crop inside the source frame.')}</p>}
            </details>)}
          </>}
          <h3>{t('Time window')}</h3>
          <TimeWindowPage total={total} value={sourceWindow} onChange={updateWindow} />
          <h3>{t('Parts and specific moments')}</h3>
          <label className="gc-parts"><input type="checkbox" checked={partsMode} onChange={e => setPartsMode(e.target.checked)} /> {t('Parts Mode')}</label>
          <p className="gc-muted">{t('Split the video in order and keep the final short part.')}</p>
          <MomentsPage window={sourceWindow} partsMode={partsMode} partDuration={partDuration} onPartDuration={updatePartDuration}
            boundaries={partBoundaries} onBoundaries={setPartBoundaries} validParts={validParts} count={clipCount} onCount={setCount}
            manual={manual} onManual={updateManual} onAdd={addManual} validManual={validManual}
            manualOnly={manualOnly} onManualOnly={setManualOnly} />
          <h3>{t('PROCESSING OPTIONS')}</h3>
          <div className="gc-timing">
            {([
              ['Enable stock footage', stock, setStock, 'Adds a matching stock video to a clip when it fits. Needs your free Pexels key.'],
              ['Cut silence', cutSilence, setCutSilence, 'Removes long pauses inside each clip.'],
              ['Social banner', banner, setBanner, 'Shows your @handle on every clip.'],
            ] as const).map(([label, checked, update, hint]) => <div className="gc-option" key={label}>
              <label className="gc-processing-toggle">
                <input type="checkbox" checked={checked} onChange={e => update(e.target.checked)} /> {t(label)}
              </label>
              <small className="gc-option__hint">{t(hint)}</small>
            </div>)}
            {stock && stockKey === false && <p className="gc-error" role="alert">{t('Stock footage needs your free Pexels key. Add it in Settings → Project defaults, then generate.')}{' '}
              <a href="#/settings/project" onClick={() => setStockKey(null)}>{t('Open settings')}</a></p>}
            {stock && <a href="https://www.pexels.com/videos/" target="_blank" rel="noreferrer">{t('Videos provided by Pexels')}</a>}
            {banner && <label className="gc-field gc-handle">{t('Social handle')}
              <input type="text" value={handle} maxLength={200} required placeholder="@yourname" aria-invalid={!handle.trim()}
                onChange={e => setHandle(e.target.value)} /></label>}
            <fieldset><legend>{t('Title style')}</legend>
              {(['clickbait', 'descriptive'] as const).map(style => <label className="gc-processing-toggle" key={style}>
                <input type="radio" name="generation-title-style" checked={titleStyle === style}
                  onChange={() => setTitleStyle(style)} /> {t(style === 'clickbait' ? 'Clickbait' : 'Descriptive')}
              </label>)}
            </fieldset>
          </div>
        </details>
        <h2>{t('Format and quality')}</h2>
        <div className="gc-choice-row" role="radiogroup" aria-label={t('Format')}>
          {([
            ['vertical', t('Vertical 9:16'), t('TikTok, Reels and Shorts (one file for all three)')],
            ['landscape', t('Landscape 16:9'), t('YouTube and other wide players')],
            ['both', t('Both'), t('A vertical and a landscape file for every clip')],
          ] as const).map(([value, label, hint]) => <button type="button" key={value} role="radio" aria-checked={format === value} aria-pressed={format === value} onClick={() => setFormat(value)}>
            <strong>{label}</strong><small>{hint}</small>
          </button>)}
        </div>
        <div className="gc-choice-row" role="radiogroup" aria-label={t('Quality')}>
          {([
            ['compact', t('Light'), t('Small file, quick to share')],
            ['standard', t('Standard'), t('Good for every platform')],
            ['high', t('High'), t('Biggest file, sharpest picture')],
          ] as const).map(([value, label, hint]) => <button type="button" key={value} role="radio" aria-checked={quality === value} aria-pressed={quality === value} onClick={() => setQuality(value)}>
            <strong>{label}</strong><small>{hint}</small>
          </button>)}
        </div>
        <p className="gc-muted">{t('Nothing starts before you press Generate videos.')}</p>
        {generation && <CreativeImport key={embedKey} {...props} initialSource={generation}
          embedded={{ blockReason: advancedReason, onStart: rememberLayout, onDone: () => close(), platforms: [...FORMAT_PLATFORMS[format]] }} />}
      </>}
    </Dialog>
  </section>
}

function SourcePreview({ file, thumbnail }: { file: File | null; thumbnail?: string | null }) {
  const [objectUrl, setObjectUrl] = useState<string>()
  const [playbackFailed, setPlaybackFailed] = useState(false)
  useEffect(() => {
    if (!file) return
    const src = URL.createObjectURL(file)
    setObjectUrl(src)
    return () => URL.revokeObjectURL(src)
  }, [file])
  return file && objectUrl && !playbackFailed
    ? <video className="gc-preview" aria-label={t('Video preview')} src={objectUrl} poster={thumbnail ?? undefined} controls playsInline preload="metadata" onError={() => setPlaybackFailed(true)} />
    : <><SourceImage thumbnail={thumbnail} />{playbackFailed && <p className="gc-muted" role="status">{t('Playback is unavailable in this format. You can still use the video.')}</p>}</>
}

function SourceImage({ thumbnail }: { thumbnail?: string | null }) {
  const [failed, setFailed] = useState(false)
  useEffect(() => setFailed(false), [thumbnail])
  return thumbnail && !failed ? <img className="gc-preview" src={thumbnail} alt={t('Video preview')} referrerPolicy="no-referrer" onError={() => setFailed(true)} />
    : <div className="gc-preview gc-no-preview">{t('Preview image unavailable')}</div>
}
