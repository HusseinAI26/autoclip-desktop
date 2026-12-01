import { type ReactNode, type PointerEvent, type KeyboardEvent, useRef, useState } from 'react'

type Panels = { left: number; right: number; main: number }
const initial: Panels = { left: 25, right: 25, main: 50 }
const key = 'autoclip-editor-panels-v1'
function bounded(p: Partial<Panels>): Panels {
  const value = (n: unknown, fallback: number, min: number, max: number) =>
    typeof n === 'number' && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback
  const left = value(p.left, 25, 15, 40)
  return { left, right: value(p.right, 25, 15, Math.min(40, 70 - left)), main: value(p.main, 50, 30, 75) }
}
function read(): Panels {
  try { const raw: unknown = JSON.parse(localStorage.getItem(key) ?? '{}'); return bounded(raw && typeof raw === 'object' ? raw : {}) }
  catch { return initial }
}

/** Layout only: callers supply functional panels, never placeholder controls. */
export default function EditorPanels({ tools, left, preview, right, timeline, labels }: {
  tools?: ReactNode; left: ReactNode; preview: ReactNode; right: ReactNode; timeline: ReactNode
  labels: { tools: string; preview: string; properties: string; timeline: string; reset: string; resize: string; storageError: string }
}) {
  const root = useRef<HTMLDivElement>(null)
  const [panels, setPanels] = useState(read)
  const [storageError, setStorageError] = useState(false)
  const update = (next: Panels) => {
    const safe = bounded(next); setPanels(safe)
    try { localStorage.setItem(key, JSON.stringify(safe)); setStorageError(false) }
    catch { setStorageError(true) }
  }
  const drag = (axis: keyof Panels, event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !root.current) return
    const node = event.currentTarget, rect = root.current.getBoundingClientRect()
    node.setPointerCapture(event.pointerId)
    const move = (e: globalThis.PointerEvent) => {
      const size = axis === 'main' ? (e.clientY - rect.top) / rect.height * 100
        : axis === 'left' ? (e.clientX - rect.left) / rect.width * 100 : (rect.right - e.clientX) / rect.width * 100
      update({ ...panels, [axis]: size })
    }
    const stop = () => { node.removeEventListener('pointermove', move); node.removeEventListener('lostpointercapture', stop) }
    node.addEventListener('pointermove', move); node.addEventListener('lostpointercapture', stop)
  }
  const keyboard = (axis: keyof Panels, e: KeyboardEvent<HTMLDivElement>) => {
    const vertical = axis === 'main'
    const decrease = e.key === (vertical ? 'ArrowUp' : 'ArrowLeft')
    const increase = e.key === (vertical ? 'ArrowDown' : 'ArrowRight')
    if (!decrease && !increase && e.key !== 'Home' && e.key !== 'End') return
    e.preventDefault()
    const value = e.key === 'Home' ? (vertical ? 30 : 15) : e.key === 'End' ? (vertical ? 75 : 40)
      : panels[axis] + (increase ? 1 : -1) * (axis === 'right' ? -1 : 1) * (e.shiftKey ? 5 : 1)
    update({ ...panels, [axis]: value })
  }
  const separator = (axis: keyof Panels) => <div role="separator" tabIndex={0}
    className={`ac-editor-divider ac-editor-divider--${axis}`} aria-label={`${labels.resize}: ${axis === 'main' ? labels.timeline : axis === 'left' ? labels.tools : labels.properties}`}
    aria-controls={`ac-editor-${axis === 'main' ? 'main' : axis}`} aria-orientation={axis === 'main' ? 'horizontal' : 'vertical'}
    aria-valuemin={axis === 'main' ? 30 : 15} aria-valuemax={axis === 'main' ? 75 : axis === 'right' ? Math.min(40, 70 - panels.left) : 40}
    aria-valuenow={Math.round(panels[axis])} onPointerDown={e => drag(axis, e)} onKeyDown={e => keyboard(axis, e)} />
  return <div className="ac-editor-panels" ref={root} style={{ gridTemplateRows: `minmax(0, ${panels.main}fr) 6px minmax(0, ${100 - panels.main}fr)` }}>
    <div id="ac-editor-main" className="ac-editor-main" style={{ gridTemplateColumns: `minmax(0, ${panels.left}fr) 6px minmax(0, ${100 - panels.left - panels.right}fr) 6px minmax(0, ${panels.right}fr)` }}>
      <section id="ac-editor-left" className="ac-editor-tools" aria-label={labels.tools}>{tools && <nav>{tools}</nav>}<div>{left}</div></section>
      {separator('left')}
      <section className="ac-editor-preview" aria-label={labels.preview}>{preview}</section>
      {separator('right')}
      <section id="ac-editor-right" className="ac-editor-properties" aria-label={labels.properties}>{right}</section>
    </div>
    {separator('main')}
    <section className="ac-editor-timeline" aria-label={labels.timeline}>
      <button type="button" className="ac-editor-reset" onClick={() => update(initial)}>{labels.reset}</button>
      {storageError && <span role="status">{labels.storageError}</span>}{timeline}
    </section>
  </div>
}
