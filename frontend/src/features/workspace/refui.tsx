import { useRef, useState, type ReactNode } from 'react'
import { t } from '../../i18n'

// Port of the app-zophous-ai reference src/workspace/ui.jsx: the same markup and class names.

export function plural(n: number, one: string, many = `${one}s`) {
  return `${n} ${n === 1 ? t(one) : t(many)}`
}

export function PageHead({ title, sub, children }: { title: ReactNode; sub?: ReactNode; children?: ReactNode }) {
  return <div className="ws-head">
    <div className="ws-min0">
      <h1 className="ws-h1">{title}</h1>
      {sub && <p className="ws-sub ws-sub--wide">{sub}</p>}
    </div>
    {children && <div className="pg-head-actions">{children}</div>}
  </div>
}

export function Panel({ title, aside, count, children, className = '', id }: { title?: ReactNode; aside?: ReactNode; count?: ReactNode; children?: ReactNode; className?: string; id?: string }) {
  return <section className={`ws-panel ${className}`} aria-labelledby={id ? `${id}-t` : undefined}>
    {(title || aside) && <header className="ws-panel__head">
      <div className="ws-panel__title-row">
        {title && <h2 id={id ? `${id}-t` : undefined} className="ws-panel__title">{title}</h2>}
        {count != null && <span className="ws-count">{count}</span>}
      </div>
      {aside && <span className="ws-panel__aside">{aside}</span>}
    </header>}
    {children}
  </section>
}

const guideKey = (id: string) => `autoclip.guide.${id}`
const guideHidden = (id: string) => { try { return localStorage.getItem(guideKey(id)) === '1' } catch { return false } }

/** "How X works" box with numbered steps; Got it hides it for good (per computer). */
export function Guide({ id, title, steps, tip }: { id: string; title: string; steps: ReactNode[]; tip?: ReactNode }) {
  const [hidden, setHidden] = useState(() => guideHidden(id))
  if (hidden) return null
  const dismiss = () => { setHidden(true); try { localStorage.setItem(guideKey(id), '1') } catch { /* private mode */ } }
  return <section className="pg-guide" aria-label={title}>
    <div className="pg-guide__head">
      <h2 className="pg-guide__title">{title}</h2>
      <button type="button" className="ws-icon-btn" aria-label={t('Close guide')} onClick={dismiss}>✕</button>
    </div>
    <ol className="pg-guide__steps">
      {steps.map((step, index) => <li key={index}><span className="pg-guide__n">{index + 1}.</span> {step}</li>)}
    </ol>
    {tip && <p className="pg-guide__tip"><b>{t('Tip:')}</b> {tip}</p>}
    <button type="button" className="pg-btn-brand ws-btn ws-btn--sm" onClick={dismiss}>{t('Got it')}</button>
  </section>
}

/** A button that opens the file picker and hands back the chosen files. */
export function FilePick({ accept = 'video/*,image/*', multiple, onFiles, className = 'ws-btn ws-btn--outline ws-btn--sm', children, disabled }: {
  accept?: string; multiple?: boolean; onFiles: (files: File[]) => void; className?: string; children: ReactNode; disabled?: boolean
}) {
  const ref = useRef<HTMLInputElement>(null)
  return <>
    <button type="button" className={className} disabled={disabled} onClick={() => ref.current?.click()}>{children}</button>
    <input ref={ref} type="file" hidden accept={accept} multiple={multiple} onChange={event => {
      const files = [...(event.target.files ?? [])]
      event.target.value = ''
      if (files.length) onFiles(files)
    }} />
  </>
}

export function Modal({ title, onClose, children, foot, size = 'sm' }: { title: ReactNode; onClose: () => void; children?: ReactNode; foot?: ReactNode; size?: 'sm' | 'md' | 'lg' }) {
  return <div className="ws-modal" role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined} onClick={onClose}>
    <div className={`ws-modal__panel ws-modal__panel--${size}`} onClick={event => event.stopPropagation()}>
      <h2 className="ws-modal__title">{title}</h2>
      {children}
      {foot && <div className="ws-modal__foot">{foot}</div>}
    </div>
  </div>
}

export function Seg<T extends string>({ options, value, onChange, label }: { options: { value: T; label: ReactNode }[]; value: T; onChange: (value: T) => void; label: string }) {
  return <div className="wz-seg" role="group" aria-label={label}>
    {options.map(option => <button key={option.value} type="button" className={value === option.value ? 'is-on' : ''} aria-pressed={value === option.value} onClick={() => onChange(option.value)}>{option.label}</button>)}
  </div>
}

export function fmtWhen(ms: number) {
  return new Date(ms).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}
