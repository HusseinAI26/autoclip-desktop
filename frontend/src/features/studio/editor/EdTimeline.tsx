import { useEffect, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from 'react'
import { t } from '../../../i18n'
import { usesCustomCaptions } from '../looks'
import { studioApi } from '../api'
import { canSplitScene, draftError, fitSceneAudioKeyframes, splitScene, type Draft, type Scene, type SubtitleCue } from '../types'
import { sceneFrames, timelineMap } from '../timelineMap'
import { mediaRoleLabels, type MediaLayer } from '../studioMedia'
import { textKindLabels, type TextLayer } from '../TextLayerPanel'
import { EdIcon } from './EdIcon'

// The reference editor timeline (app-zophous-ai EditorPage.jsx Timeline): tool row (split, split left/right,
// separate audio, duplicate, freeze, delete, bookmark, undo, redo · One Click Edit · Main scene · snap,
// ripple, zoom), a label column and lanes: element rows, Text track, Captions track and the Main Track.
// Every control edits the real AutoClip draft; scene edits keep the old EditorTimeline rules.

export type EdSel = 'main' | 'title' | 'captions' | `text:${string}` | `media:${string}`

const KIND_COLOR: Record<string, string> = { text: '#34d399', card: '#7c3aed', sticker: '#f59e0b', broll: '#3b82f6', logo: '#ef6a7a',
  banner: '#ef6a7a', intro: '#14b8a6', outro: '#14b8a6', sound: '#10b981' }
const STICKER_KINDS = new Set(['tag', 'stamp'])
const laneOf = (layer: TextLayer) => layer.kind === 'text' ? 'text' : STICKER_KINDS.has(layer.kind) ? 'sticker' : 'card'
const mmss = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`
const inkOn = (hex: string) => {
  const n = parseInt(hex.slice(1), 16)
  return ((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000 > 150 ? '#000' : '#fff'
}

type Drag = { id: string; mode: 'move' | 'l' | 'r'; x0: number; start: number; duration: number }

export default function EdTimeline({ projectId, sourceDuration, draft, cues, words, selected, sel, onSelect, sourceTime, playhead,
  rendered, onSeek, onSeekMedia, onEdit, patch, onAudio, undo, redo, onOneClick, playheadLocked }: {
  projectId: string; sourceDuration?: number; draft: Draft; cues: SubtitleCue[]; words: SubtitleCue[]
  selected: number; sel: EdSel; onSelect: (sel: EdSel) => void; sourceTime: number; playhead: number; rendered: boolean
  onSeek: (index: number, time: number) => void; onSeekMedia: (time: number) => void
  onEdit: (scenes: Scene[], selectedId: string) => void; patch: (changes: Partial<Draft>) => void
  onAudio: () => void; undo?: () => void; redo?: () => void; onOneClick: () => void; playheadLocked?: boolean
}) {
  const [ripple, setRipple] = useState(true)
  const [snap, setSnap] = useState(true)
  const [zoom, setZoom] = useState(1)
  const [drag, setDrag] = useState<Drag | null>(null)
  const [ghost, setGhost] = useState<{ start: number; duration: number } | null>(null)
  const [dragging, setDragging] = useState<string>()
  const edge = useRef<{ id: string; side: 'start' | 'end'; x: number } | null>(null)
  const bookmarkKey = 'autoclip.bookmarks.' + projectId + '.' + draft.id
  const [bookmarks, setBookmarks] = useState<{ sceneId: string; time: number; note: string }[]>(() => {
    try {
      const items: unknown = JSON.parse(localStorage.getItem(bookmarkKey) || '[]')
      return Array.isArray(items) ? items.filter(item => item && typeof item.sceneId === 'string' &&
        Number.isFinite(item.time) && typeof item.note === 'string') : []
    } catch { return [] }
  })
  useEffect(() => {
    try { localStorage.setItem(bookmarkKey, JSON.stringify(bookmarks)) } catch { /* Keep the session copy. */ }
  }, [bookmarkKey, bookmarks])

  const segments = timelineMap(draft.scenes)
  const length = segments[segments.length - 1]?.end ?? 0
  const current = segments[selected] ?? segments[0]
  const valid = !draftError(draft)
  const pps = 28 * zoom
  const width = Math.max(length * pps + 40, 600)
  const textLayers = draft.text_layers ?? []
  const mediaLayers = draft.media_layers ?? []
  const selText = sel.startsWith('text:') ? textLayers.find(layer => 'text:' + layer.id === sel) : undefined
  const selMedia = sel.startsWith('media:') ? mediaLayers.find(layer => 'media:' + layer.id === sel) : undefined
  const splitAt = current ? Math.max(current.scene.start, Math.min(current.scene.end, sourceTime)) : 0
  const canCut = !!current && !rendered && valid && canSplitScene(current.scene, splitAt)

  const cut = (keep: 'both' | 'left' | 'right', time = splitAt) => {
    if (!current || rendered || !canSplitScene(current.scene, time)) return
    const next = splitScene({ ...draft, scenes: [current.scene] }, 0, time, crypto.randomUUID())
    if (next.scenes.length !== 2) return
    const replacement = keep === 'both' ? next.scenes : [next.scenes[keep === 'left' ? 0 : 1]]
    if (draft.scenes.length - 1 + replacement.length > 30) return
    if (!ripple && keep !== 'both') {
      const item = replacement[0]
      const removed = Math.max(0, sceneFrames(current.scene) - sceneFrames(item))
      if (keep === 'left') {
        item.freeze_frames = current.scene.freeze_frames
        item.gap_after_frames = (current.scene.gap_after_frames ?? 0) + removed
      } else {
        item.gap_before_frames = (current.scene.gap_before_frames ?? 0) + removed
        if (item.audio_gain_keyframes?.length) {
          const delay = item.gap_before_frames / 30
          item.audio_gain_keyframes = item.audio_gain_keyframes.map(frame => ({ ...frame, time: frame.time + delay }))
        }
      }
    }
    onEdit(draft.scenes.flatMap((scene, index) => index === current.index ? replacement : [scene]), replacement[0].id)
  }
  const trim = (side: 'start' | 'end', time: number) => {
    if (!current) return
    const scene = current.scene
    const proposed = side === 'start' ? Math.max(0, time) : Math.min(sourceDuration ?? scene.end, time)
    if (!Number.isFinite(proposed) || proposed === scene[side]) return
    if ((side === 'start' && proposed > scene.start) || (side === 'end' && proposed < scene.end)) {
      cut(side === 'start' ? 'right' : 'left', proposed)
      return
    }
    const extension = { ...scene, [side]: proposed }
    const frameDelta = sceneFrames(extension) - sceneFrames(scene)
    const gap = side === 'start' ? 'gap_before_frames' : 'gap_after_frames'
    if (!ripple && frameDelta > (scene[gap] ?? 0)) return
    if (!ripple) extension[gap] = (scene[gap] ?? 0) - frameDelta
    if (side === 'start' && scene.crop_track?.length) {
      if (scene.crop_track.length >= 400) return
      const shift = scene.start - proposed
      extension.crop_track = [{ ...scene.crop_track[0], start: 0, ease: 0 },
        ...scene.crop_track.map(point => ({ ...point, start: point.start + shift }))]
    }
    const scenes = draft.scenes.map(item => item.id === scene.id ? extension : item)
    if (!draftError({ ...draft, scenes }, sourceDuration)) onEdit(scenes, scene.id)
  }
  const removeScene = () => {
    if (!current || draft.scenes.length < 2) return
    const scenes: Scene[] = []
    let gap = 0
    for (const scene of draft.scenes) {
      if (scene.id === current.scene.id) {
        if (!ripple) gap += sceneFrames(scene) + (scene.freeze_frames ?? 0) + (scene.gap_before_frames ?? 0) + (scene.gap_after_frames ?? 0)
      } else {
        scenes.push(gap ? { ...scene, gap_before_frames: (scene.gap_before_frames ?? 0) + gap } : scene)
        gap = 0
      }
    }
    if (gap) {
      const last = scenes[scenes.length - 1]
      scenes[scenes.length - 1] = { ...last, gap_after_frames: (last.gap_after_frames ?? 0) + gap }
    }
    onEdit(scenes, scenes[Math.min(current.index, scenes.length - 1)].id)
  }
  const newId = () => crypto.randomUUID().replace(/-/g, '')
  const layerAt = playhead
  const tool = {
    split: () => {
      if (selText && layerAt > selText.start + .05 && layerAt < selText.start + selText.duration - .05) {
        const left = { ...selText, duration: layerAt - selText.start }
        const right = { ...selText, id: newId(), start: layerAt, duration: selText.start + selText.duration - layerAt }
        if (textLayers.length < 12) patch({ text_layers: textLayers.flatMap(item => item.id === selText.id ? [left, right] : [item]) })
      } else if (selMedia && layerAt > selMedia.start + .05 && layerAt < selMedia.start + selMedia.duration - .05) {
        const left = { ...selMedia, duration: layerAt - selMedia.start }
        const right = { ...selMedia, id: newId(), start: layerAt, duration: selMedia.start + selMedia.duration - layerAt }
        if (mediaLayers.length < 12) patch({ media_layers: mediaLayers.flatMap(item => item.id === selMedia.id ? [left, right] : [item]) })
      } else if (canCut && draft.scenes.length < 30) cut('both')
    },
    left: canCut ? () => cut('right') : undefined,
    right: canCut ? () => cut('left') : undefined,
    dup: () => {
      if (selText && textLayers.length < 12) patch({ text_layers: [...textLayers, { ...selText, id: newId(), start: Math.min(selText.start + selText.duration, Math.max(0, length - .05)) }] })
      else if (selMedia && mediaLayers.length < 12) patch({ media_layers: [...mediaLayers, { ...selMedia, id: newId(), start: Math.min(selMedia.start + selMedia.duration, Math.max(0, length - .05)) }] })
      else if (current && draft.scenes.length < 30) onEdit([...draft.scenes, { ...current.scene, id: crypto.randomUUID() }], current.scene.id)
    },
    freeze: () => {
      if (!current || rendered) return
      const frames = current.scene.freeze_frames ? 0 : 30
      const scenes = draft.scenes.map(scene => scene.id === current.scene.id ? fitSceneAudioKeyframes({ ...scene, freeze_frames: frames }) : scene)
      if (!draftError({ ...draft, scenes })) onEdit(scenes, current.scene.id)
    },
    del: () => {
      if (selText) { patch({ text_layers: textLayers.filter(item => item.id !== selText.id) }); onSelect('main') }
      else if (selMedia) { patch({ media_layers: mediaLayers.filter(item => item.id !== selMedia.id) }); onSelect('main') }
      else if (sel === 'title') patch({ title_visible: false })
      else if (sel === 'captions') patch(draft.packaging && !usesCustomCaptions(draft.generation_options) ? { packaging: { ...draft.packaging, captions_enabled: false } } : { subtitles: false })
      else removeScene()
    },
    mark: () => { if (current && !rendered) setBookmarks(items => [...items, { sceneId: current.scene.id, time: splitAt, note: '' }]) },
  }
  const canDelete = !!selText || !!selMedia || sel === 'title' || sel === 'captions' || draft.scenes.length > 1
  const tools: [string, string, (() => void) | undefined, boolean?][] = [
    ['Split element', 'scissors', (selText || selMedia || canCut) ? tool.split : undefined],
    ['Split left', 'splitLeft', tool.left],
    ['Split right', 'splitRight', tool.right],
    [draft.original_audio ? 'Separate audio' : 'Restore source audio', 'audioLines', onAudio, !draft.original_audio],
    ['Duplicate element', 'copy', tool.dup],
    [current?.scene.freeze_frames ? 'Remove freeze frame' : 'Freeze frame', 'snowflake', rendered ? undefined : tool.freeze, !!current?.scene.freeze_frames],
    ['Delete element', 'trash', canDelete ? tool.del : undefined],
    ['Add bookmark', 'bookmark', rendered ? undefined : tool.mark],
    ['Undo', 'undo', undo],
    ['Redo', 'redo', redo],
  ]

  // Reference shortcuts: S split, Delete removes, Ctrl+D duplicates (space/undo/save live in the editor).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (target && (/INPUT|TEXTAREA|SELECT/.test(target.tagName) || target.isContentEditable)) return
      const key = event.key.toLowerCase()
      const mod = event.ctrlKey || event.metaKey
      if (key === 's' && !mod && !event.altKey) { event.preventDefault(); tool.split() }
      else if ((key === 'delete' || key === 'backspace') && canDelete) { event.preventDefault(); tool.del() }
      else if (key === 'd' && mod) { event.preventDefault(); tool.dup() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  const seekFrom = (event: RPointerEvent<HTMLElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    let time = (event.clientX - rect.left) / pps
    if (snap) {
      time = Math.round(time * 30) / 30
      const boundary = segments.find(segment => Math.abs(segment.start - time) <= 4 / pps)
      if (boundary) time = boundary.start
    }
    onSeekMedia(Math.max(0, Math.min(length, time)))
  }
  const startDrag = (event: RPointerEvent<HTMLElement>, id: string, mode: Drag['mode'], start: number, duration: number) => {
    if (event.button !== 0) return
    event.stopPropagation()
    onSelect(id as EdSel)
    setDrag({ id, mode, x0: event.clientX, start, duration })
    setGhost({ start, duration })
    try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* the window still gets the moves */ }
  }
  const dragMove = (event: RPointerEvent<HTMLElement>) => {
    if (!drag) return
    let delta = (event.clientX - drag.x0) / pps
    if (snap) delta = Math.round(delta * 4) / 4
    const end = drag.start + drag.duration
    if (drag.mode === 'move') setGhost({ start: Math.max(0, Math.min(length - .05, drag.start + delta)), duration: drag.duration })
    else if (drag.mode === 'l') { const start = Math.max(0, Math.min(end - .1, drag.start + delta)); setGhost({ start, duration: end - start }) }
    else setGhost({ start: drag.start, duration: Math.max(.1, Math.min(length - drag.start, drag.duration + delta)) })
  }
  const dragEnd = () => {
    if (drag && ghost && (ghost.start !== drag.start || ghost.duration !== drag.duration)) {
      const fields = { start: Math.round(ghost.start * 1000) / 1000, duration: Math.round(ghost.duration * 1000) / 1000 }
      if (drag.id === 'title') patch({ title_duration: Math.max(.5, Math.min(10, fields.duration)) })
      else if (drag.id.startsWith('text:')) patch({ text_layers: textLayers.map(item => 'text:' + item.id === drag.id ? { ...item, ...fields } : item) })
      else if (drag.id.startsWith('media:')) patch({ media_layers: mediaLayers.map(item => 'media:' + item.id === drag.id ? { ...item, ...fields } : item) })
    }
    setDrag(null); setGhost(null)
  }
  const bar = (id: string, start: number, duration: number, label: string, color: string, opts: { move?: boolean; left?: boolean } = {}) => {
    const live = drag?.id === id && ghost ? ghost : { start, duration }
    return <div key={id} className={`ed-el${sel === id ? ' is-sel' : ''}`} title={label}
      style={{ left: live.start * pps, width: Math.max(6, live.duration * pps), background: color, color: inkOn(color) }}
      onPointerDown={event => opts.move === false ? (event.stopPropagation(), onSelect(id as EdSel)) : startDrag(event, id, 'move', start, duration)}
      onPointerMove={dragMove} onPointerUp={dragEnd} onClick={() => onSeekMedia(start)}>
      {opts.left !== false && <button type="button" aria-label={t('Left resize handle')} className="ed-el__h ed-el__h--l"
        onPointerDown={event => startDrag(event, id, 'l', start, duration)} onPointerMove={dragMove} onPointerUp={dragEnd} />}
      <span>{label}</span>
      <button type="button" aria-label={t('Right resize handle')} className="ed-el__h ed-el__h--r"
        onPointerDown={event => startDrag(event, id, 'r', start, duration)} onPointerMove={dragMove} onPointerUp={dragEnd} />
    </div>
  }

  const rows: [string, ReactNode[]][] = []
  const push = (key: string, node: ReactNode) => {
    const row = rows.find(item => item[0] === key)
    if (row) row[1].push(node); else rows.push([key, [node]])
  }
  for (const layer of mediaLayers.filter(item => item.start < length)) push(layer.role,
    bar('media:' + layer.id, layer.start, Math.min(layer.duration, length - layer.start), t(mediaRoleLabels[layer.role]), KIND_COLOR[layer.role] ?? '#3b82f6'))
  for (const layer of textLayers.filter(item => item.start < length)) push(laneOf(layer),
    bar('text:' + layer.id, layer.start, Math.min(layer.duration, length - layer.start), layer.kind === 'text' ? layer.text : `${t(textKindLabels[layer.kind])} · ${layer.text.split('\n')[0]}`, KIND_COLOR[laneOf(layer)]))
  const rowIcon = (key: string) => key === 'sound' ? '♪' : key === 'sticker' ? '☺' : key === 'card' ? '▦' : key === 'text' ? 'T' : '▣'
  const ticks: number[] = []
  for (let s = 0; s <= length; s += zoom >= 2 ? 1 : 3) ticks.push(s)
  const titleShown = !!draft.hook && draft.title_visible !== false && !draft.packaging
  const captionsOn = draft.packaging && !usesCustomCaptions(draft.generation_options) ? draft.packaging.captions_enabled !== false : draft.subtitles
  const captionItems = (words.length ? words : cues)
  const markAt = (item: { sceneId: string; time: number }) => {
    const at = segments.find(segment => segment.scene.id === item.sceneId && item.time >= segment.scene.start && item.time <= segment.scene.end)
    return at ? { at, media: at.mediaStart + (item.time - at.scene.start) / (at.scene.speed ?? 1) } : undefined
  }

  return <div className="ed-timeline" aria-label={t('Editor timeline')}>
    <div className="ed-tools">
      <div className="ed-row">{tools.map(([label, icon, fn, on]) => <button key={icon} type="button" className={`ed-ib${on ? ' is-on' : ''}`}
        title={t(label)} aria-label={t(label)} disabled={!fn} onClick={fn}><EdIcon name={icon} /></button>)}</div>
      <div className="ed-row">
        <button type="button" className="ed-oce" title={t('Run One Click Edit on this clip')} onClick={onOneClick}><EdIcon name="zap" size={14} /> {t('One Click Edit')}</button>
        <button type="button" className={`ed-btn${sel === 'main' ? ' is-on' : ''}`} onClick={() => { onSelect('main'); if (current) onSeek(current.index, current.scene.start) }}>{t('Main scene')}</button>
      </div>
      <div className="ed-row">
        <button type="button" className={`ed-ib${snap ? ' is-on' : ''}`} aria-pressed={snap} title={t('Auto snapping')} aria-label={t('Auto snapping')} onClick={() => setSnap(!snap)}><EdIcon name="magnet" /></button>
        <button type="button" className={`ed-ib${ripple ? ' is-on' : ''}`} aria-pressed={ripple} title={t('Ripple editing')} aria-label={t('Ripple editing')} onClick={() => setRipple(!ripple)}><EdIcon name="link" /></button>
        <button type="button" className="ed-ib" aria-label={t('Zoom out')} title={t('Zoom out')} onClick={() => setZoom(Math.max(.5, zoom - .5))}><EdIcon name="zoomOut" /></button>
        <input type="range" aria-label={t('Timeline zoom')} min="0.5" max="4" step="0.5" value={zoom} onChange={event => setZoom(Number(event.target.value))} className="ed-zoom" />
        <button type="button" className="ed-ib" aria-label={t('Zoom in')} title={t('Zoom in')} onClick={() => setZoom(Math.min(4, zoom + .5))}><EdIcon name="zoomIn" /></button>
      </div>
    </div>
    <div className="ed-tracks">
      <div className="ed-labels">
        <div className="ed-labels__ruler" />
        {rows.map(([key]) => <div key={key} className="ed-labels__row" title={t('{{name}} track', { name: key })}>{rowIcon(key)}</div>)}
        <div className="ed-labels__row" title={t('Text track')}>T</div>
        <div className="ed-labels__row" title={t('Captions track')}>CC</div>
        <div className="ed-labels__row ed-labels__row--main" title={t('Main Track')}>🎞</div>
      </div>
      <div className="ed-lanes" style={{ width }}>
        <div className="ed-ruler" role="slider" aria-label={t('Timeline ruler')} aria-valuenow={Math.round(playhead)} aria-valuemin={0}
          aria-valuemax={Math.round(length)} tabIndex={0} onPointerDown={seekFrom}>
          {ticks.map(s => <span key={s} style={{ left: s * pps }}>{mmss(s)}</span>)}
          {bookmarks.map((item, index) => {
            const mark = markAt(item)
            return mark ? <i key={index} className="ed-bm" style={{ left: mark.media * pps }} title={t('Bookmark {{time}} · right-click to remove', { time: mmss(mark.media) })}
              onPointerDown={event => { event.stopPropagation(); onSeek(mark.at.index, item.time) }}
              onContextMenu={event => { event.preventDefault(); setBookmarks(items => items.filter((_, i) => i !== index)) }} /> : null
          })}
        </div>
        {rows.map(([key, nodes]) => <div key={key} className="ed-lane" aria-label={t('{{name}} track', { name: key })}>{nodes}</div>)}
        <div className="ed-lane" aria-label={t('Text track')}>
          {titleShown && bar('title', 0, Math.min(length, draft.title_duration ?? 4), draft.hook.replace(/\n/g, ' '), '#2bb39a', { left: false })}
        </div>
        <div className="ed-lane ed-lane--cap" aria-label={t('Captions track')} onPointerDown={() => onSelect('captions')}>
          {captionsOn && segments.flatMap(({ scene, mediaStart, mediaEnd }) => captionItems.filter(item => item.end > scene.start && item.start < scene.end).map((item, index) => {
            const rate = scene.speed ?? 1
            const start = mediaStart + (Math.max(item.start, scene.start) - scene.start) / rate
            const end = Math.min(mediaEnd, mediaStart + (Math.min(item.end, scene.end) - scene.start) / rate)
            return end > start ? <button key={scene.id + ':' + index} type="button" title={item.text}
              className={`ed-word${sel === 'captions' ? ' is-sel' : ''}`} style={{ left: start * pps, width: Math.max(4, (end - start) * pps) }}
              onClick={() => onSeekMedia(start)}>{item.text}</button> : null
          }))}
        </div>
        <div className="ed-lane ed-lane--main" aria-label={t('Main Track')}>
          {segments.map(({ scene, index, mediaStart, mediaEnd }) => {
            const isCurrent = index === current?.index
            return <div key={scene.id} role="button" tabIndex={0} draggable={!rendered}
              className={`ed-main ac-ed-scene${sel === 'main' && isCurrent ? ' is-sel' : ''}`}
              title={scene.label || t('Scene {{index}}', { index: index + 1 })}
              style={{ left: mediaStart * pps, width: Math.max(8, (mediaEnd - mediaStart) * pps),
                backgroundImage: `url("${studioApi.timelinePreview(projectId, 'frame', Math.round((scene.start + scene.end) * 500) / 1000)}"), linear-gradient(90deg, #26445a, #3b6f8f)` }}
              onClick={() => { onSelect('main'); onSeek(index, scene.start) }}
              onKeyDown={event => { if (event.key === 'Enter') { onSelect('main'); onSeek(index, scene.start) } }}
              onDragStart={event => { event.dataTransfer.setData('text/plain', scene.id); setDragging(scene.id) }}
              onDragOver={event => { if (dragging) event.preventDefault() }}
              onDrop={event => {
                event.preventDefault()
                if (!dragging || dragging === scene.id) return
                const from = draft.scenes.findIndex(item => item.id === dragging)
                const scenes = [...draft.scenes]
                const [moved] = scenes.splice(from, 1)
                scenes.splice(index, 0, moved)
                onEdit(scenes, moved.id)
                setDragging(undefined)
              }} onDragEnd={() => setDragging(undefined)}>
              {draft.original_audio && !scene.audio_muted && <img className="ed-wave ac-ed-wave" alt="" loading="lazy" draggable={false}
                src={studioApi.timelinePreview(projectId, 'waveform', scene.start, scene.end - scene.start)}
                onError={event => { event.currentTarget.style.visibility = 'hidden' }} />}
              <span>{index + 1}. {scene.label || t('Scene')}{scene.freeze_frames ? ' · ' + t('Freeze') : ''}{scene.speed && scene.speed !== 1 ? ` · ${scene.speed}x` : ''}</span>
              {isCurrent && !rendered && (['start', 'end'] as const).map(side => <button key={side} type="button"
                aria-label={t(side === 'start' ? 'Trim start edge' : 'Trim end edge')}
                className={`ed-el__h ed-el__h--${side === 'start' ? 'l' : 'r'} ac-ed-trim`}
                onClick={event => event.stopPropagation()}
                onPointerDown={event => {
                  if (event.button !== 0) return
                  event.stopPropagation()
                  edge.current = { id: scene.id, side, x: event.clientX }
                  event.currentTarget.setPointerCapture(event.pointerId)
                }}
                onPointerUp={event => {
                  const hold = edge.current
                  edge.current = null
                  if (!hold || hold.id !== scene.id) return
                  const raw = scene[hold.side] + (event.clientX - hold.x) / pps * (scene.speed ?? 1)
                  trim(hold.side, snap ? Math.round(raw * 30) / 30 : raw)
                }}
                onLostPointerCapture={() => { edge.current = null }}
                onKeyDown={event => {
                  if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
                  event.preventDefault()
                  trim(side, scene[side] + (event.key === 'ArrowRight' ? 4 / 30 : -4 / 30))
                }} />)}
            </div>
          })}
        </div>
        <div className="ed-playhead" role="slider" aria-label={t('Timeline playhead')} aria-valuenow={Math.round(playhead)} style={{ left: playhead * pps }}>
          <button type="button" aria-label={t('Drag playhead')} className="ed-playhead__knob" disabled={playheadLocked}
            onPointerDown={event => {
              const lanes = event.currentTarget.closest('.ed-lanes')?.getBoundingClientRect()
              if (!lanes) return
              event.currentTarget.setPointerCapture(event.pointerId)
              const move = (ev: PointerEvent) => onSeekMedia(Math.max(0, Math.min(length, (ev.clientX - lanes.left) / pps)))
              const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up) }
              window.addEventListener('pointermove', move)
              window.addEventListener('pointerup', up)
            }} />
        </div>
      </div>
    </div>
  </div>
}

export type { MediaLayer, TextLayer }
