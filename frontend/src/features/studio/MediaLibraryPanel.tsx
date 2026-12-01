import { useState } from 'react'
import { t } from '../../i18n'
import { Btn } from '../../ui'
import { errorText } from './errorText'
import { mediaApi, mediaRoleLabels, rolesFor, type MediaAsset, type MediaLayer, type MediaProvider, type ProviderMedia } from './studioMedia'
import type { Draft } from './types'
import './media-panel.css'

const tabs = ['Media', 'B-roll', 'Brand', 'Sounds'] as const
const accept = '.mp4,.mov,.webm,.png,.jpg,.jpeg,.mp3,.wav,.m4a,.aac,.ogg,.oga,.opus,.flac'

export default function MediaLibraryPanel({ project, draft, assets, file, playhead, length, patch, onAsset, refresh, catalogError, fixedTab }: {
  project: string; draft: Draft; assets: MediaAsset[]; file: (id: string) => string; playhead: number; length: number
  patch: (fields: Partial<Draft>) => void; onAsset: (asset: MediaAsset) => void; refresh: () => void; catalogError: string
  /** The editor rail picks the tab; the panel then hides its own tab row. */ fixedTab?: typeof tabs[number]
}) {
  const [chosen, setTab] = useState<typeof tabs[number]>(fixedTab ?? 'Media')
  const tab = fixedTab ?? chosen
  const [remote, setRemote] = useState(false)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<ProviderMedia[] | null>(null)
  const [selected, setSelected] = useState('')
  const [preview, setPreview] = useState('')
  const [favorites, setFavorites] = useState(false)
  const [working, setWorking] = useState(false)
  const [message, setMessage] = useState('')
  const layers = draft.media_layers ?? []
  const layer = layers.find(item => item.id === selected)
  const provider: MediaProvider | undefined = tab === 'B-roll' ? 'pexels' : tab === 'Sounds' ? 'commons' : undefined
  const palette = draft.brand_palette?.length ? draft.brand_palette : [draft.brand_color ?? '#FFFFFF', '#000000', '#FF7C42']
  const updateLayer = (fields: Partial<MediaLayer>) => patch({
    media_layers: layers.map(item => item.id === selected ? { ...item, ...fields } : item),
  })
  const run = async (action: () => Promise<void>) => {
    setMessage('')
    setWorking(true)
    try { await action() } catch (error) { setMessage(errorText(error)) } finally { setWorking(false) }
  }
  const upload = (files: FileList | null, folder: boolean, relink?: string) => {
    const inputs = Array.from(files ?? [])
    if (!inputs.length) return
    void run(async () => {
      const errors: string[] = []
      let count = 0
      for (const input of inputs) {
        if (folder && !accept.split(',').some(extension => input.name.toLowerCase().endsWith(extension))) continue
        try { onAsset(await mediaApi.upload(project, input, relink)); count++ }
        catch (error) { errors.push(input.name + ' — ' + errorText(error)) }
      }
      setMessage([t('Files imported') + ' ' + count + '/' + inputs.length, ...errors].join('\n'))
    })
  }
  const editAsset = (asset: MediaAsset, fields: Partial<Pick<MediaAsset, 'notes' | 'favorite' | 'license_label'>>) =>
    void run(async () => onAsset(await mediaApi.update(project, asset.id, fields)))
  const insert = (asset: MediaAsset, role: MediaLayer['role']) => {
    if (layers.length >= 12 || length < .05 || (asset.duration ?? 3) < .05) return
    const start = Math.min(playhead, Math.max(0, length - .05))
    const duration = Math.max(.05, Math.min(length - start, asset.duration ?? 3, role === 'sound' ? length : 3))
    const id = crypto.randomUUID().replace(/-/g, '')
    patch({ media_layers: [...layers, { id, asset_id: asset.id, role, start, duration, gain: .35, fade: 0, muted: false }] })
    setSelected(id)
  }
  const clearSearch = () => { setQuery(''); setPreview(''); setResults(null); setMessage('') }
  const shown = assets.filter(asset => {
    if (tab === 'Sounds' && asset.kind !== 'audio') return false
    if ((tab === 'Brand' || tab === 'B-roll') && asset.kind === 'audio') return false
    return (!favorites || asset.favorite) && [asset.name, asset.notes, asset.relative_path, asset.license_label, asset.credit]
      .some(value => value?.toLowerCase().includes(query.trim().toLowerCase()))
  })
  const player = (kind: MediaAsset['kind'], url: string) => kind === 'image' ? <img src={url} alt={t('Preview')} />
    : kind === 'video' ? <video src={url} controls playsInline preload="metadata" onError={() => setMessage(t('Media preview could not play.'))}/>
      : <audio src={url} controls preload="metadata" onError={() => setMessage(t('Media preview could not play.'))}/>

  return <div className="studio-media-panel">
    {!fixedTab && <div className="studio-actions">
      {tabs.map(item => <button type="button" className="ac-btn" key={item} disabled={working} aria-pressed={item === tab}
        onClick={() => { setTab(item); setRemote(false); setFavorites(false); clearSearch() }}>{t(item)}</button>)}
    </div>}
    {tab === 'Brand' && <div className="studio-actions">
      <span>{t('Brand colors')}</span>
      {palette.map((color, index) => <input type="color" key={index} value={color} aria-label={t('Brand color') + ' ' + (index + 1)}
        onChange={event => patch({ brand_palette: palette.map((value, i) => i === index ? event.target.value : value) })}/>)}
      <Btn size="sm" onClick={() => patch({ brand_color: palette[0], title_accent: palette[0] })}>{t('Apply first color to title artwork')}</Btn>
    </div>}
    <fieldset className="studio-fieldset" disabled={working}>
      <div className="studio-actions">
        {provider && <label>{t('Provider')} <select value={remote ? provider : 'local'}
          onChange={event => { setRemote(event.target.value !== 'local'); clearSearch() }}>
          <option value="local">{t('Local library')}</option>
          <option value={provider}>{provider === 'pexels' ? 'Pexels' : 'Wikimedia Commons'}</option>
        </select></label>}
        {!remote && <>
          <label>{t('Import media files')} <input type="file" multiple accept={accept}
            onChange={event => { upload(event.currentTarget.files, false); event.currentTarget.value = '' }}/></label>
          <label>{t('Import media folder')} <input type="file" multiple ref={node => node?.setAttribute('webkitdirectory', '')}
            onChange={event => { upload(event.currentTarget.files, true); event.currentTarget.value = '' }}/></label>
          <Btn size="sm" onClick={refresh}>{t('Refresh media')}</Btn>
        </>}
      </div>
      <form className="studio-actions" onSubmit={event => {
        event.preventDefault()
        if (remote && provider && query.trim()) void run(async () => { setResults(null); setResults(await mediaApi.search(project, provider, query.trim())) })
      }}>
        <label>{t('Search media')} <input type="search" value={query} maxLength={160} onChange={event => { setQuery(event.target.value); setResults(null) }}/></label>
        {remote ? <button className="ac-btn" disabled={!query.trim()}>{t('Search')}</button>
          : <label><input type="checkbox" checked={favorites} onChange={event => setFavorites(event.target.checked)}/> {t('Favorites only')}</label>}
      </form>
      {working && <p role="status">{t('Working with media…')}</p>}
      {message && <p className="studio-media-message" role="status">{message}</p>}
      {!remote && catalogError && <p role="alert">{catalogError}</p>}
      <div className="studio-media-list">
        {!remote && !shown.length && <p>{t('No matching local media.')}</p>}
        {!remote && shown.map(asset => <article key={asset.id}>
          <strong>{asset.source ? <a href={asset.source} target="_blank" rel="noreferrer">{asset.name} · {asset.credit}</a> : asset.name}</strong>
          <small>{[asset.relative_path, asset.width && asset.height && asset.width + ' × ' + asset.height,
            asset.duration != null && asset.duration.toFixed(2) + ' s', (asset.size / 1048576).toFixed(2) + ' MiB'].filter(Boolean).join(' · ')}</small>
          <small>{asset.license_url ? <a href={asset.license_url} target="_blank" rel="noreferrer">{asset.license_label || t('License')}</a>
            : asset.license_label || t('License unspecified')}</small>
          {preview === asset.id && !asset.missing && player(asset.kind, file(asset.id))}
          <div className="studio-actions">
            {asset.missing ? <label>{t('Missing media file')} · {t('Relink media')} <input type="file"
              onChange={event => { upload(event.currentTarget.files, false, asset.id); event.currentTarget.value = '' }}/></label> : <>
              <Btn size="sm" onClick={() => setPreview(preview === asset.id ? '' : asset.id)}>{t(preview === asset.id ? 'Close preview' : 'Preview media')}</Btn>
              {rolesFor(asset).filter(role => tab === 'Brand' ? !['broll', 'sticker'].includes(role) : tab !== 'B-roll' || role === 'broll').map(role =>
                <Btn size="sm" key={role} disabled={layers.length >= 12 || length < .05 || (asset.duration ?? 3) < .05}
                  onClick={() => insert(asset, role)}>{t('Insert {{role}} at playhead', { role: t(mediaRoleLabels[role]) })}</Btn>)}
              {layer && layer.asset_id !== asset.id && rolesFor(asset).includes(layer.role) &&
                <Btn size="sm" onClick={() => updateLayer({ asset_id: asset.id })}>{t('Replace selected layer')}</Btn>}
            </>}
            <Btn size="sm" onClick={() => editAsset(asset, { favorite: !asset.favorite })}>{t(asset.favorite ? 'Remove favorite' : 'Add favorite')}</Btn>
          </div>
          <details><summary>{t('Media notes and license')}</summary>
            <label className="studio-field">{t('Notes')} <textarea key={asset.notes} defaultValue={asset.notes} maxLength={1000}
              onBlur={event => { if (event.target.value !== asset.notes) editAsset(asset, { notes: event.target.value }) }}/></label>
            {(!asset.provider || asset.provider === 'local') && <label className="studio-field">{t('License')} <input key={asset.license_label}
              defaultValue={asset.license_label ?? ''} maxLength={240} onBlur={event => {
                if (event.target.value !== (asset.license_label ?? '')) editAsset(asset, { license_label: event.target.value })
              }}/></label>}
          </details>
        </article>)}
        {remote && provider && <>
          <a href={provider === 'pexels' ? 'https://www.pexels.com/videos/' : 'https://commons.wikimedia.org/wiki/Commons:Audio'}
            target="_blank" rel="noreferrer">{provider === 'pexels' ? t('Videos provided by Pexels') : 'Wikimedia Commons'}</a>
          {results?.length === 0 && <p>{t('No supported provider results.')}</p>}
          {results?.map(item => <article key={item.id}>
            <a href={item.source} target="_blank" rel="noreferrer">{item.name} · {item.credit}</a>
            <a href={item.license_url} target="_blank" rel="noreferrer">{item.license_label || t('License')}</a>
            {preview === String(item.id) && player(provider === 'pexels' ? 'video' : 'audio', item.preview)}
            <div className="studio-actions">
              <Btn size="sm" onClick={() => setPreview(preview === String(item.id) ? '' : String(item.id))}>
                {t(preview === String(item.id) ? 'Close preview' : 'Preview media')}</Btn>
              <Btn size="sm" onClick={() => void run(async () => {
                onAsset(await mediaApi.import(project, provider, item.id))
                setRemote(false); clearSearch()
              })}>{t('Save to media library')}</Btn>
            </div>
          </article>)}
        </>}
      </div>
    </fieldset>
    {layers.length > 0 && <label>{t('Edit media layer')} <select value={selected} onChange={event => setSelected(event.target.value)}>
      <option value="">{t('Select a layer')}</option>
      {layers.map((item, index) => <option key={item.id} value={item.id}>{index + 1}. {t(mediaRoleLabels[item.role])} · {assets.find(asset => asset.id === item.asset_id)?.name}</option>)}
    </select></label>}
    {layer && <div className="studio-actions">
      <NumberField label="Layer start (s)" value={layer.start} min={0} max={Math.max(0, length - .05)} update={start => updateLayer({ start })}/>
      <NumberField label="Layer length (s)" value={layer.duration} min={.05} max={1800} update={duration => updateLayer({ duration })}/>
      {layer.role === 'sticker' && <>
        <label>{t('Sticker motion')} <select value={layer.sticker_motion ?? 'none'} onChange={event => {
          updateLayer({ sticker_motion: event.target.value === 'bounce' ? 'bounce' : 'none' })
        }}>
          <option value="none">{t('No effect')}</option>
          <option value="bounce">{t('Bounce')}</option>
        </select></label>
        <NumberField label="Sticker size (%)" value={(layer.sticker_size ?? .20) * 100} min={5} max={60}
          update={value => updateLayer({ sticker_size: value / 100 })}/>
      </>}
      {layer.role === 'sound' && <>
        <NumberField label="Volume (%)" value={layer.gain * 100} min={0} max={100} update={gain => updateLayer({ gain: gain / 100 })}/>
        <NumberField label="Fade in and out (s)" value={layer.fade} min={0} max={10} update={fade => updateLayer({ fade })}/>
        <label><input type="checkbox" checked={layer.muted} onChange={event => updateLayer({ muted: event.target.checked })}/> {t('Mute sound layer')}</label>
      </>}
      <Btn size="sm" onClick={() => { patch({ media_layers: layers.filter(item => item.id !== layer.id) }); setSelected('') }}>{t('Remove media layer')}</Btn>
    </div>}
  </div>
}

function NumberField({ label, value, min, max, update }: { label: string; value: number; min: number; max: number; update: (value: number) => void }) {
  return <label>{t(label)} <input key={value} type="number" min={min} max={max} step="any" defaultValue={Number(value.toFixed(6))}
    onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }}
    onBlur={event => {
      const input = event.currentTarget
      if (!Number.isFinite(input.valueAsNumber)) { input.value = String(value); return }
      const next = Math.min(max, Math.max(min, input.valueAsNumber))
      input.value = String(next)
      if (next !== value) update(next)
    }}/></label>
}
