import { useEffect, useRef, useState } from 'react'
import { t } from '../../i18n'
import { Btn } from '../../ui'
import { studioApi } from './api'
import { frameTimecode } from './PlayerBar'
import { canSplitScene, draftError, fitSceneAudioKeyframes, splitScene, type Draft, type Scene, type SubtitleCue } from './types'
import { sceneFrames, timelineMap, timelineSeek } from './timelineMap'
import './editor-timeline.css'
import { mediaRoleLabels } from './studioMedia'

export default function EditorTimeline({ projectId, sourceDuration, draft, cues, words, selected, sourceTime, rendered, playSequence, onPlaySequence, onSeek, onEdit, onAudio, onCaptions }: {
  projectId: string; sourceDuration?: number; draft: Draft; cues: SubtitleCue[]; words: SubtitleCue[]; selected: number; sourceTime: number; rendered: boolean
  playSequence: boolean; onPlaySequence: (value: boolean) => void
  onSeek: (index: number, time: number) => void; onEdit: (scenes: Scene[], selectedId: string) => void
  onAudio: () => void; onCaptions: () => void
}) {
  const [freezeSeconds, setFreezeSeconds] = useState('1')
  const [showMedia, setShowMedia] = useState(false)
  const [contextScene, setContextScene] = useState<string>()
  const edge = useRef<{ id: string; side: 'start' | 'end'; x: number; px: number } | null>(null)
  const [ripple, setRipple] = useState(true)
  const [zoom, setZoom] = useState('1')
  const [snap, setSnap] = useState(true)
  const [multi, setMulti] = useState<string[]>([])
  const [dragging, setDragging] = useState<string>()
  const [bookmarkNote, setBookmarkNote] = useState('')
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
  const valid = !draftError(draft)
  const segments = timelineMap(draft.scenes)
  const length = segments[segments.length - 1]?.end ?? 0
  const current = segments[selected] ?? segments[0]
  if (!current || !Number.isFinite(length) || !length || !valid) return null
  const playhead = Math.max(0, Math.min(length, rendered ? sourceTime :
    current.mediaStart + Math.max(0, Math.min(current.mediaEnd - current.mediaStart, (sourceTime - current.scene.start) / (current.scene.speed ?? 1)))))
  const selectedIds = multi.length && multi.includes(current.scene.id) ? multi : [current.scene.id]
  const targets = new Set(selectedIds)
  const focus = (time: number) => {
    let offset = time
    if (snap) {
      offset = Math.round(time * 30) / 30
      const boundary = segments.find(segment => Math.abs(segment.start - offset) <= 1 / 30)
      if (boundary) offset = boundary.start
    }
    const point = timelineSeek(segments, offset)
    if (point) onSeek(point.index, point.time)
  }
  const choose = (index: number, extend: boolean) => {
    const scene = draft.scenes[index]
    setMulti(extend ? [...new Set([...selectedIds, scene.id])] : [])
    onSeek(index, scene.start)
  }
  const splitAt = Math.max(current.scene.start, Math.min(current.scene.end, sourceTime))
  const canCut = !rendered && canSplitScene(current.scene, splitAt)
  const cut = (keep: 'both' | 'left' | 'right', time = splitAt) => {
    if (rendered || !canSplitScene(current.scene, time)) return
    const id = crypto.randomUUID()
    // Split also rebases shot keyframes on the newly trimmed interval.
    const next = splitScene({ ...draft, scenes: [current.scene] }, 0, time, id)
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
    const scenes = draft.scenes.flatMap((scene, index) => index === current.index ? replacement : [scene])
    setMulti([])
    onEdit(scenes, replacement[0].id)
  }
  const trim = (side: 'start' | 'end', time: number) => {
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
  const duplicate = () => {
    if (draft.scenes.length + targets.size > 30) return
    const copies = draft.scenes.filter(scene => targets.has(scene.id)).map(scene => ({ ...scene, id: crypto.randomUUID() }))
    if (!copies.length) return
    onEdit([...draft.scenes, ...copies], copies[0].id)
    setMulti([])
  }
  const remove = () => {
    const scenes: Scene[] = []
    let gap = 0
    for (const scene of draft.scenes) {
      if (targets.has(scene.id)) {
        if (!ripple) gap += sceneFrames(scene) + (scene.freeze_frames ?? 0) +
          (scene.gap_before_frames ?? 0) + (scene.gap_after_frames ?? 0)
      } else {
        scenes.push(gap ? { ...scene, gap_before_frames: (scene.gap_before_frames ?? 0) + gap } : scene)
        gap = 0
      }
    }
    if (!scenes.length) return
    if (gap) {
      const last = scenes[scenes.length - 1]
      scenes[scenes.length - 1] = { ...last, gap_after_frames: (last.gap_after_frames ?? 0) + gap }
    }
    onEdit(scenes, scenes[Math.min(current.index, scenes.length - 1)].id)
    setMulti([])
  }
  const move = (targetId: string) => {
    if (!dragging || dragging === targetId) return
    const index = draft.scenes.findIndex(scene => scene.id === dragging)
    const to = draft.scenes.findIndex(scene => scene.id === targetId)
    if (index < 0 || to < 0) return
    const scenes = [...draft.scenes]
    const [scene] = scenes.splice(index, 1)
    scenes.splice(to, 0, scene)
    onEdit(scenes, scene.id)
    setMulti([])
    setDragging(undefined)
  }
  const freeze = () => {
    const frames = Math.round(Number(freezeSeconds) * 30)
    if (!Number.isInteger(frames) || frames < 0 || frames > 300) return
    const scenes = draft.scenes.map(scene => scene.id === current.scene.id
      ? fitSceneAudioKeyframes({ ...scene, freeze_frames: frames }) : scene)
    if (!draftError({ ...draft, scenes })) onEdit(scenes, current.scene.id)
  }
  const percent = (value: number) => value / length * 100 + '%'
  const position = (start: number, end: number) => ({ left: percent(start), width: percent(end - start) })
  return <section className="studio-timeline" aria-label={t('Editor timeline')}
    onKeyDown={event => {
      if (event.target !== event.currentTarget) return
      if (event.key.toLowerCase() === 's' && canCut && draft.scenes.length < 30) { event.preventDefault(); cut('both') }
      if (event.key === 'Delete' && draft.scenes.some(scene => !targets.has(scene.id))) { event.preventDefault(); remove() }
    }} tabIndex={0}>
    <div className="studio-actions">
      <strong>{t('Timeline')}</strong><label><input type="checkbox" checked={ripple} onChange={event => setRipple(event.target.checked)} /> {t('Ripple trim and delete')}</label><label><input type="checkbox" checked={showMedia} onChange={event => setShowMedia(event.target.checked)} /> {t('Thumbnails and waveform')}</label><small>{t('Focus timeline: S splits, Delete removes. Shift-click adds to the selection.')}</small>
      <label><input type="checkbox" checked={playSequence} onChange={event => onPlaySequence(event.target.checked)} /> {t('Play across scenes')}</label>
      <label>{t('Zoom')} <select value={zoom} onChange={event => setZoom(event.target.value)}>
        {[1, 2, 4, 8].map(value => <option key={value}>{value}</option>)}
      </select></label>
      <label><input type="checkbox" checked={snap} onChange={event => setSnap(event.target.checked)} /> {t('Snap to frames and cuts')}</label>
      <output>{frameTimecode(playhead)} / {frameTimecode(length)}</output>
    </div>
    <div className="studio-timeline-scroll">
      <div className="studio-timeline-lanes" style={{ width: Number(zoom) * 100 + '%' }}>
        <div className="studio-timeline-row studio-timeline-ruler">
          {[0, .25, .5, .75, 1].map(value => <span key={value}>{frameTimecode(length * value)}</span>)}
          <input aria-label={t('Seek timeline')} type="range" min={0} max={length} step="any" value={playhead}
            onChange={event => focus(Number(event.target.value))} />
        </div>
        <div className="studio-timeline-row" aria-label={t('Video track')}>
          {segments.map(({ scene, index, mediaStart: start, mediaEnd: end }) => <button className="studio-timeline-clip" type="button"
            style={position(start, end)} aria-pressed={targets.has(scene.id)} key={scene.id} draggable
            onContextMenu={event => { event.preventDefault(); choose(index, false); setContextScene(scene.id) }}
            title={scene.label || t('Scene {{index}}', { index: index + 1 })}
            onClick={event => choose(index, event.shiftKey || event.ctrlKey || event.metaKey)}
            onDragStart={event => { event.dataTransfer.setData('text/plain', scene.id); setDragging(scene.id) }}
            onDragOver={event => { if (dragging) event.preventDefault() }}
            onDrop={event => { event.preventDefault(); move(scene.id) }} onDragEnd={() => setDragging(undefined)}>
            {showMedia && <img className="studio-timeline-image" alt="" loading="lazy"
              src={studioApi.timelinePreview(projectId, 'frame', Math.round((scene.start + scene.end) * 500) / 1000)}
              onError={event => { event.currentTarget.style.visibility = 'hidden' }} />}
            <span>{index + 1}. {scene.label || t('Scene')}{scene.freeze_frames ? ' · ' + t('Freeze') : ''}</span>
          </button>)}
          {!rendered && (['start', 'end'] as const).map(side => <button key={side} type="button"
            aria-label={t(side === 'start' ? 'Trim start edge' : 'Trim end edge')}
            className="studio-trim-edge" style={{ left: percent(side === 'start' ? current.mediaStart : current.mediaEnd) }}
            onPointerDown={event => {
              if (event.button !== 0) return
              const px = event.currentTarget.parentElement?.getBoundingClientRect().width
              if (!px) return
              edge.current = { id: current.scene.id, side, x: event.clientX, px }
              event.currentTarget.setPointerCapture(event.pointerId)
            }}
            onPointerUp={event => {
              const drag = edge.current
              edge.current = null
              if (!drag || drag.id !== current.scene.id) return
              const delta = (event.clientX - drag.x) / drag.px * length
              const raw = current.scene[drag.side] + delta * (current.scene.speed ?? 1)
              trim(drag.side, snap ? Math.round(raw * 30) / 30 : raw)
            }}
            onLostPointerCapture={() => { edge.current = null }}
            onKeyDown={event => {
              if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
              event.preventDefault()
              trim(side, current.scene[side] + (event.key === 'ArrowRight' ? 4 / 30 : -4 / 30))
            }} />)}
        </div>
        <div className="studio-timeline-row" aria-label={t('Audio track')}>
          {draft.original_audio && segments.map(({ scene, mediaStart: start, mediaEnd: end }) =>
            <span className="studio-timeline-clip studio-timeline-audio" key={scene.id} style={position(start, end)}>
              {showMedia && <img className="studio-timeline-image" alt={t('Scene waveform')} loading="lazy"
                key={scene.start + ':' + scene.end}
                src={studioApi.timelinePreview(projectId, 'waveform', scene.start, scene.end - scene.start)}
                onError={event => { event.currentTarget.style.visibility = 'hidden' }} />}
            </span>)}
        </div>
        <div className="studio-timeline-row" aria-label={t('Text and caption track')}>
          {draft.hook && <span className="studio-timeline-clip studio-timeline-hook"
            style={position(0, Math.min(segments[0].end, draft.title_duration ?? 4))}>{draft.hook}</span>}
          {draft.subtitles && segments.flatMap(({ scene, mediaStart: start, mediaEnd: end }) => cues.filter(cue => cue.end > scene.start && cue.start < scene.end)
            .map((cue, index) => {
              const left = start + (Math.max(scene.start, cue.start) - scene.start) / (scene.speed ?? 1)
              const right = Math.min(end, start + (Math.min(scene.end, cue.end) - scene.start) / (scene.speed ?? 1))
              if (right <= left) return null
              return <span className="studio-timeline-clip studio-timeline-caption" key={scene.id + ':' + index}
                style={position(left, right)} title={cue.text}>{cue.text}</span>
            }))}
        </div>
        {draft.subtitles && words.length > 0 && <div className="studio-timeline-row" aria-label={t('Word timing track')}>
          {segments.flatMap(({ scene, mediaStart, mediaEnd }) => words.filter(word => word.end > scene.start && word.start < scene.end)
            .map((word, index) => {
              const rate = scene.speed ?? 1
              const start = mediaStart + (Math.max(word.start, scene.start) - scene.start) / rate
              const end = Math.min(mediaEnd, mediaStart + (Math.min(word.end, scene.end) - scene.start) / rate)
              return end > start ? <span key={scene.id + ':' + index} className="studio-timeline-clip"
                style={position(start, end)} title={word.text}>{word.text}</span> : null
            }))}
        </div>}
        {draft.packaging && <div className="studio-timeline-row" aria-label={t('Composition track')}>
          {segments.map(({ scene, index, start, end }) => <span key={scene.id} className="studio-timeline-clip"
            style={position(start, end)}>{t('Composition')} {index + 1} · {draft.packaging?.template}</span>)}
        </div>}
        {draft.text_layers?.filter(layer => layer.start < length).map(layer =>
          <div key={layer.id} className="studio-timeline-row">
            <button type="button" className="studio-timeline-clip studio-timeline-hook"
              style={position(layer.start, Math.min(length, layer.start + layer.duration))}
              onClick={() => focus(layer.start)}>{layer.text}</button>
          </div>)}
        {draft.media_layers?.filter(layer => layer.start < length).map(layer =>
          <div key={layer.id} className="studio-timeline-row" aria-label={t(mediaRoleLabels[layer.role])}>
            <button type="button" className="studio-timeline-clip studio-timeline-media"
              style={position(layer.start, Math.min(length, layer.start + layer.duration))}
              onClick={() => focus(layer.start)}>{t(mediaRoleLabels[layer.role])}</button>
          </div>)}
        <span className="studio-timeline-playhead" style={{ left: percent(playhead) }} aria-hidden />
      </div>
    </div>
    <div className="studio-actions">
      <Btn size="sm" disabled={!canCut || draft.scenes.length >= 30} onClick={() => cut('both')}>{t('Split')}</Btn>
      <Btn size="sm" disabled={!canCut} onClick={() => cut('left')}>{t('Keep left')}</Btn>
      <Btn size="sm" disabled={!canCut} onClick={() => cut('right')}>{t('Keep right')}</Btn>
      <Btn size="sm" disabled={draft.scenes.length + targets.size > 30} onClick={duplicate}>{t('Duplicate at end')}</Btn>
      <Btn size="sm" disabled={draft.scenes.every(scene => targets.has(scene.id))} onClick={remove}>{t('Delete selected')}</Btn>
      <Btn size="sm" onClick={onAudio}>{t(draft.original_audio ? 'Mute source audio' : 'Restore source audio')}</Btn>
      {!draft.packaging && !draft.generation_options?.processing_configured &&
        <Btn size="sm" onClick={onCaptions}>{t(draft.subtitles ? 'Hide captions' : 'Show captions')}</Btn>}
    </div>
    <div className="studio-actions">
      <label>{t('Scene speed')} <select value={current.scene.speed ?? 1} disabled={rendered} onChange={event => {
        const speed = Number(event.target.value)
        const scenes = draft.scenes.map(scene => scene.id === current.scene.id ? fitSceneAudioKeyframes({ ...scene, speed }) : scene)
        if (!draftError({ ...draft, scenes })) onEdit(scenes, current.scene.id)
      }}>{[.5, .75, 1, 1.25, 1.5, 2].map(speed => <option key={speed} value={speed}>{speed}x</option>)}</select></label>
      <label>{t('Freeze final frame (seconds)')} <input type="number" min="0" max="10" step=".1"
        value={freezeSeconds} onChange={event => setFreezeSeconds(event.target.value)} /></label>
      <Btn size="sm" disabled={rendered || freezeSeconds.trim() === '' || Number(freezeSeconds) < 0 || Number(freezeSeconds) > 10}
        onClick={freeze}>{t('Apply freeze')}</Btn>
      <small>{t('The added hold is silent and visible in the rendered preview. Set zero to remove it.')}</small>
    </div>
    {contextScene === current.scene.id && <div className="studio-actions" role="group" aria-label={t('Scene context actions')}>
      <Btn size="sm" onClick={() => { duplicate(); setContextScene(undefined) }}>{t('Duplicate at end')}</Btn>
      <Btn size="sm" disabled={draft.scenes.length === 1} onClick={() => { remove(); setContextScene(undefined) }}>{t('Delete scene')}</Btn>
      <Btn size="sm" onClick={() => setContextScene(undefined)}>{t('Close')}</Btn>
    </div>}
    <details className="studio-details">
      <summary>{t('Bookmarks')}</summary>
      <label>{t('Bookmark note')} <input maxLength={160} value={bookmarkNote} onChange={event => setBookmarkNote(event.target.value)} /></label>
      <Btn size="sm" disabled={rendered} onClick={() => {
        setBookmarks(items => [...items, { sceneId: current.scene.id, time: splitAt, note: bookmarkNote.trim() }])
        setBookmarkNote('')
      }}>{t('Add bookmark')}</Btn>
      {bookmarks.map((item, key) => {
        const at = segments.find(segment => segment.scene.id === item.sceneId && item.time >= segment.scene.start && item.time <= segment.scene.end)
        return <div className="studio-actions" key={key}>
          <Btn size="sm" disabled={!at} onClick={() => { if (at) onSeek(at.index, item.time) }}>
            {item.note || t('Bookmark')} {at ? frameTimecode(at.mediaStart + (item.time - at.scene.start) / (at.scene.speed ?? 1)) : t('Outside the edit')}
          </Btn>
          <Btn size="sm" onClick={() => setBookmarks(items => items.filter((_, index) => index !== key))}>{t('Remove bookmark')}</Btn>
        </div>
      })}
    </details>
  </section>
}

