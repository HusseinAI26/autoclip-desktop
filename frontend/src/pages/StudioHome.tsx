import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { t } from '../i18n'
import api, { projectApi } from '../services/api'
import { useProjectStore, type Project } from '../store/useProjectStore'
import { useProjectPolling } from '../hooks/useProjectPolling'
import { readRememberedPlatforms } from '../features/studio/platformMemory'
import { clipSetPath } from '../features/workspace/sections'
import { FilePick, Guide, Modal, Panel, Seg } from '../features/workspace/refui'

// Exact port of the app-zophous-ai reference src/workspace/StudioPage.jsx (StudioHome): Your video ·
// Look (+ Theme / Balance) · Options (Brand library, Your b-roll, Instructions) · Edit my video ·
// Your videos. "Edit my video" makes a real AutoClip job per video: the whole video becomes one
// edited clip (manual range), the Look picks the AutoClip template, the Theme the caption colour,
// Instructions (and the Mix balance) go to the job instruction, and b-roll lands in the project's
// media library for the editor.
export const STUDIO_VISITED_KEY = 'autoclip.studio.visited'
const MAX_SECS = 7 * 60
const MAX_BROLL = 10
const BROLL_BYTES = 50 * 1024 * 1024

type LookKey = 'explainer' | 'mix' | 'hyper' | 'classic'
type Theme = 'Blueprint' | 'Paper' | 'Neon' | 'Brand'
export const LOOKS: { key: LookKey; name: string; text: string; badge?: string; themes?: Theme[]; template: 'editorial' | 'news' | 'street' | 'classic' }[] = [
  { key: 'explainer', name: 'Explainer', text: 'Diagrams build on your words', themes: ['Blueprint', 'Paper', 'Neon', 'Brand'], template: 'editorial' },
  { key: 'mix', name: 'Mix', text: 'Diagrams plus big moments, smooth', badge: 'BIG', themes: ['Blueprint', 'Paper', 'Neon', 'Brand'], template: 'news' },
  { key: 'hyper', name: 'Hyper', text: 'Cuts, zooms, bold captions', badge: 'EVERY', template: 'street' },
  { key: 'classic', name: 'Classic', text: 'Clean cuts and captions', badge: 'clean captions', template: 'classic' },
]
export const THEME_COLOR: Record<Theme, string> = { Blueprint: '#8ACFF3', Paper: '#FFFFFF', Neon: '#CCFF00', Brand: '#FF55A6' }

/** The whole video as one manual clip. The browser reads the length a little longer than the
 * server's probe (container rounding), so end just inside it or the import is refused. */
export const studioClipEnd = (seconds: number) => Math.max(1, Math.floor(seconds * 10) / 10 - 0.05)

const mmss = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`

/** Reads a video file's length in the browser; nothing is uploaded until "Edit my video". */
function probe(file: File): Promise<{ file: File; name: string; secs: number }> {
  return new Promise(resolve => {
    const url = URL.createObjectURL(file)
    const video = document.createElement('video')
    video.preload = 'metadata'
    const done = (secs: number) => { URL.revokeObjectURL(url); resolve({ file, name: file.name, secs }) }
    video.onloadedmetadata = () => done(Number.isFinite(video.duration) ? video.duration : 0)
    video.onerror = () => done(0)
    video.src = url
  })
}

function LookCard({ look, on, onPick }: { look: typeof LOOKS[number]; on: boolean; onPick: () => void }) {
  return <button type="button" aria-label={t(look.name)} aria-pressed={on} className={`pg-look${on ? ' is-on' : ''}`} onClick={onPick}>
    <span className={`pg-look__art pg-look__art--${look.key}`}>
      {(look.key === 'explainer' || look.key === 'mix') && <span className="pg-look__diagram" aria-hidden="true"><i /><i /><i /></span>}
      {look.key !== 'explainer' && <span className="pg-look__person" aria-hidden="true" />}
      {look.key === 'explainer' && <span className="pg-look__pip" aria-hidden="true" />}
      {look.badge && <span className="pg-look__badge">{look.badge}</span>}
    </span>
    <span className="pg-look__name">{t(look.name)}</span>
    <span className="pg-look__text">{t(look.text)}</span>
  </button>
}

const studioLook = (project: Project): LookKey | undefined =>
  (project.processing_config?.smart_import?.generation_options?.studio_look || project.settings?.smart_import?.generation_options?.studio_look) || undefined
const studioJob = (project: Project) => !!studioLook(project) || /^Studio · /.test(project.name)

export default function StudioHome() {
  useTranslation()
  const navigate = useNavigate()
  const { projects, setProjects, deleteProject } = useProjectStore()
  const [videos, setVideos] = useState<{ file: File; name: string; secs: number }[]>([])
  const [look, setLook] = useState<LookKey>('explainer')
  const [theme, setTheme] = useState<Theme>('Blueprint')
  const [broll, setBroll] = useState<File[]>([])
  const [instructions, setInstructions] = useState('')
  const [openOpt, setOpenOpt] = useState<'broll' | 'instructions' | null>(null)
  const [balance, setBalance] = useState(40)
  const [drag, setDrag] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [toDelete, setToDelete] = useState<Project | null>(null)
  const { refreshNow } = useProjectPolling({ onProjectsUpdate: list => setProjects(list || []), enabled: true, interval: 15000 })
  try { localStorage.setItem(STUDIO_VISITED_KEY, '1') } catch { /* private mode */ }
  const total = videos.reduce((sum, video) => sum + video.secs, 0)
  const tooLong = total > MAX_SECS
  const current = LOOKS.find(item => item.key === look)!
  const jobs = useMemo(() => [...(projects || [])].filter(studioJob).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)), [projects])

  const addVideos = async (files: File[]) => {
    const picked = files.filter(file => file.type.startsWith('video/') || /\.(mp4|mov|avi|mkv|webm|wmv|flv)$/i.test(file.name))
    const probed = await Promise.all(picked.map(probe))
    setVideos(list => [...list, ...probed])
  }

  const start = async () => {
    setBusy(true); setError('')
    const instruction = [instructions.trim(), look === 'mix' ? `Balance: Explainer ${100 - balance}% · Hyper ${balance}%` : ''].filter(Boolean).join('\n')
    const platforms = readRememberedPlatforms() || ['youtube_shorts']
    let lastProject = ''
    try {
      for (const video of videos) {
        const end = studioClipEnd(video.secs)
        const options = {
          clip_type: 'speaker', manual_clips: [{ start: 0, end, title: video.name.replace(/\.[^.]+$/, ''), description: '' }], clip_count: 1,
          processing_configured: true, captions: true, caption_style_configured: true, caption_mode: look === 'hyper' ? 'word_pop' : 'karaoke',
          highlight_color: current.themes ? THEME_COLOR[theme] : '#FFD700', text_hook: true, title_style: 'clickbait', studio_look: look,
        }
        const form = new FormData()
        form.append('video', video.file)
        form.append('name', `Studio · ${video.name.replace(/\.[^.]+$/, '')}`)
        form.append('auto_start', 'true')
        form.append('html_template', current.template)
        if (instruction) form.append('instruction', instruction.slice(0, 1000))
        for (const platform of platforms) form.append('platforms', platform)
        form.append('generation_options', JSON.stringify(options))
        const created = await api.post('/studio/import', form) as unknown as { project_id: string }
        lastProject = created.project_id
        for (const file of broll) {
          const media = new FormData()
          media.append('media', file)
          await api.post(`/studio/${encodeURIComponent(created.project_id)}/media`, media).catch(() => undefined)
        }
      }
      setVideos([]); setBroll([]); setInstructions('')
      await refreshNow()
      if (lastProject) navigate(clipSetPath(lastProject))
    } catch (failure) {
      setError(String((failure as { response?: { data?: { detail?: string } } })?.response?.data?.detail || (failure as Error)?.message || t('Could not start the edit. Try again.')))
    } finally { setBusy(false) }
  }

  return <div className="ws-page">
    <div className="ws-head"><div className="ws-min0">
      <h1 className="ws-h1">{t('Studio')}</h1>
      <p className="ws-sub ws-sub--wide">{t('Add a talking-head video and pick a look. Everything is edited on this computer.')}</p>
    </div></div>
    <Guide id="studio" title={t('How Studio works')}
      steps={[t('Drop in one or more talking-head videos.'), t('Pick a look: Explainer, Mix, Hyper or Classic.'), t('Studio edits each one. Then post, schedule or download.'), t('Open any clip in the editor to change its hook, captions or timing.')]}
      tip={t('Each edited video opens as its own set under Clips.')} />

    <section className="ws-panel pg-studio">
      <div className="pg-studio__col">
        <h2 className="ws-panel__title pg-mb">{t('Your video')}</h2>
        <div className={`pg-drop${drag ? ' is-drag' : ''}`}
          onDragOver={event => { event.preventDefault(); setDrag(true) }} onDragLeave={() => setDrag(false)}
          onDrop={event => { event.preventDefault(); setDrag(false); void addVideos([...event.dataTransfer.files]) }}>
          {videos.length === 0 ? <>
            <span className="pg-ink pg-strong">{t('Drop a video here, or choose one')}</span>
            <FilePick accept="video/*" multiple onFiles={files => void addVideos(files)}>{t('Choose a video')}</FilePick>
            <p className="ws-panel__aside pg-center">{t('One or more, up to 7:00 in total. Talking to the camera works best.')}</p>
          </> : <ul className="pg-files">
            {videos.map((video, index) => <li key={index}>
              <span className="pg-ellipsis">{video.name}</span>
              <span className="ws-panel__aside">{mmss(video.secs)}</span>
              <button type="button" className="ws-icon-btn" aria-label={t('Remove {{name}}', { name: video.name })} onClick={() => setVideos(list => list.filter((_, other) => other !== index))}>✕</button>
            </li>)}
            <li className="pg-files__foot">
              <span className={tooLong ? 'ws-danger-soft' : 'ws-panel__aside'}>{mmss(total)} / 7:00</span>
              <FilePick accept="video/*" multiple onFiles={files => void addVideos(files)}>{t('Add more')}</FilePick>
            </li>
          </ul>}
        </div>
      </div>

      <div className="pg-studio__col pg-studio__col--mid">
        <h2 className="ws-panel__title pg-mb">{t('Look')}</h2>
        <div className="pg-looks">{LOOKS.map(item => <LookCard key={item.key} look={item} on={look === item.key} onPick={() => setLook(item.key)} />)}</div>
        {current.themes && <div className="pg-row pg-mt">
          <span className="ws-panel__aside">{t('Theme')}</span>
          <Seg options={current.themes.map(value => ({ value, label: t(value) }))} value={theme} onChange={setTheme} label={t('Explainer theme')} />
        </div>}
        {look === 'mix' && <div className="pg-balance pg-mt">
          <div className="pg-row-between">
            <label htmlFor="mix-bal" className="ws-panel__aside">{t('Balance')}</label>
            <span className="ws-panel__aside">{t('Explainer {{a}}% · Hyper {{b}}%', { a: 100 - balance, b: balance })}</span>
          </div>
          <input id="mix-bal" type="range" min="20" max="80" value={balance} onChange={event => setBalance(Number(event.target.value))} />
          <div className="pg-row-between"><span className="ws-panel__aside">{t('More Explainer')}</span><span className="ws-panel__aside">{t('More Hyper')}</span></div>
        </div>}
      </div>

      <div className="pg-studio__col">
        <h2 className="ws-panel__title pg-mb">{t('Options')}</h2>
        <div className="pg-opt">
          <div>
            <p className="pg-ink pg-strong">{t('Brand library')}</p>
            <p className="ws-panel__aside">{t('Logo, banner, outro and captions, for every edit')}</p>
          </div>
          <Link to="/brand" className="pg-link pg-strong">{t('Edit brand')}</Link>
        </div>
        <div className="pg-opt">
          <div className="ws-min0">
            <p className="pg-ink pg-strong">{t('Your b-roll')}</p>
            <p className="ws-panel__aside pg-ellipsis">{broll.length ? broll.map(file => file.name).join(', ') : t('None')}</p>
          </div>
          <button type="button" className="pg-link pg-strong" aria-label={openOpt === 'broll' ? t('Close b-roll') : t('Add b-roll')} onClick={() => setOpenOpt(value => value === 'broll' ? null : 'broll')}>{openOpt === 'broll' ? t('Close') : t('Add')}</button>
        </div>
        <div className="pg-opt">
          <div className="ws-min0">
            <p className="pg-ink pg-strong">{t('Instructions')}</p>
            <p className="ws-panel__aside pg-ellipsis">{instructions || t('None')}</p>
          </div>
          <button type="button" className="pg-link pg-strong" aria-label={openOpt === 'instructions' ? t('Close instructions') : t('Add instructions')} onClick={() => setOpenOpt(value => value === 'instructions' ? null : 'instructions')}>{openOpt === 'instructions' ? t('Close') : t('Add')}</button>
        </div>
        <div className="pg-studio__go">
          <button type="button" className="ws-btn ws-btn--fill pg-full" disabled={!videos.length || tooLong || busy} onClick={() => void start()}>
            {busy ? t('Starting…') : videos.length > 1 ? t('Edit my {{count}} videos', { count: videos.length }) : t('Edit my video')}
          </button>
          <p className="ws-panel__aside pg-center">{!videos.length ? t('Add a video to start.') : tooLong ? t('Keep it under 7:00 in total.') : `${t(current.name)} ${t('look')}${current.themes ? ` · ${t(theme)}` : ''}`}</p>
          {error && <p className="ws-danger-soft pg-center" role="alert">{error}</p>}
        </div>
      </div>
      {openOpt === 'broll' && <div className="pg-studio__extra">
        <div className="pg-row-between">
          <h3 className="pg-ink pg-strong">{t('Your b-roll for this edit')}</h3>
          <span className="ws-panel__aside">{t('Up to 10 pictures or short videos, 50 MB each')}</span>
        </div>
        {broll.length > 0 && <div className="pg-chips pg-mt-sm">
          {broll.map((file, index) => <button key={index} type="button" className="pg-chip" aria-label={t('Remove {{name}}', { name: file.name })} onClick={() => setBroll(list => list.filter((_, other) => other !== index))}>{file.name} ✕</button>)}
        </div>}
        <FilePick accept="video/*,image/*" multiple className="ws-btn ws-btn--outline ws-btn--sm pg-mt-sm" disabled={broll.length >= MAX_BROLL}
          onFiles={files => setBroll(list => [...list, ...files.filter(file => file.size <= BROLL_BYTES)].slice(0, MAX_BROLL))}>{t('Add pictures or videos')}</FilePick>
        <p className="ws-panel__aside pg-mt-sm">{t('Added to this edit’s media library; place them on the timeline in the editor.')}</p>
      </div>}
      {openOpt === 'instructions' && <div className="pg-studio__extra">
        <div className="pg-row-between">
          <h3 className="pg-ink pg-strong">{t('Instructions')}</h3>
          <span className="ws-panel__aside">{t('Optional')}</span>
        </div>
        <textarea aria-label={t('Instructions')} className="wz-input pg-textarea pg-mt-sm" maxLength={900}
          placeholder={t('Anything the edit should know. For example, keep the part about pricing.')} value={instructions} onChange={event => setInstructions(event.target.value)} />
      </div>}
    </section>

    <Panel title={t('Your videos')} aside={t('Kept until you delete them')} className="pg-stack-gap" count={jobs.length || null}>
      {jobs.length === 0 ? <p className="ws-empty">{t('Your edited videos show up here.')}</p> : <ul>
        {jobs.map(job => <li key={job.id} className="ws-row">
          <Link to={clipSetPath(job.id)} className="ws-row__open">
            <span className="ws-thumb ws-thumb--row" style={{ background: 'linear-gradient(135deg,#1f3b52,#8acff3)' }} />
            <span className="ws-min0">
              <span className="ws-row__title">{job.name.replace(/^Studio · /, '')}</span>
              <span className="ws-row__meta">
                {job.status === 'completed' ? `${t(LOOKS.find(item => item.key === studioLook(job))?.name || 'Classic')} · ${t('Ready')}`
                  : job.status === 'failed' ? <span className="ws-danger-soft">{t("This edit couldn't be made. Open it to try again.")}</span>
                  : <span className="ws-row__cutting"><span className="ws-spinner" aria-hidden="true" />{t('Editing your video…')}</span>}
              </span>
            </span>
          </Link>
          <button type="button" className="ws-icon-btn" aria-label={t('Delete video')} onClick={() => setToDelete(job)}>✕</button>
        </li>)}
      </ul>}
    </Panel>
    {toDelete && <Modal title={t('Delete video')} onClose={() => setToDelete(null)} foot={<>
      <button type="button" className="ws-btn ws-btn--ghost" onClick={() => setToDelete(null)}>{t('Cancel')}</button>
      <button type="button" className="ws-btn ws-btn--danger" onClick={async () => {
        const job = toDelete
        setToDelete(null)
        try { await projectApi.deleteProject(job.id); deleteProject(job.id) } catch { setError(t("Could not delete project")) }
      }}>{t('Delete')}</button>
    </>}><p className="ws-panel__aside">{t('Delete this edited video from this computer?')}</p></Modal>}
  </div>
}
