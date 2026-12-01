import { type ReactNode, useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { t } from '../../i18n'
import LanguageSelect from '../../components/LanguageSelect'
import { useTheme } from '../../context/ThemeContext'
import { UpdateToast, useAppUpdate } from '../../desktop/UpdatePrompt'
import { useKeepAwakeHeld } from '../studio/KeepAwakeGuard'
import { Icon as UiIcon } from '../../ui'
import { sectionFor, newClipPath, type Section } from './sections'
import './ref/tokens.css'
import './ref/workspace.css'
import './ref/pages.css'
import './workspace.css'

// Layout from the app-zophous-ai reference (src/workspace/Workspace.jsx): sidebar groups, top bar
// with "paste a link + Generate clips", one main column. No sign-in screen in AutoClip.

const I: Record<string, ReactNode> = {
  home: <><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><polyline points="9 22 9 12 15 12 15 22" /></>,
  clips: <><circle cx="6" cy="6" r="3" /><circle cx="6" cy="18" r="3" /><line x1="20" y1="4" x2="8.12" y2="15.88" /><line x1="14.47" y1="14.48" x2="20" y2="20" /><line x1="8.12" y1="8.12" x2="12" y2="12" /></>,
  studio: <><rect x="2" y="5" width="20" height="14" rx="2" /><path d="M10 9.5v5l4.5-2.5z" /></>,
  posts: <><rect x="3" y="4" width="18" height="18" rx="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" /></>,
  brand: <><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" /><line x1="7" y1="7" x2="7.01" y2="7" /></>,
  settings: <><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1" /></>,
  system: <><rect x="3" y="4" width="18" height="12" rx="2" /><line x1="8" y1="20" x2="16" y2="20" /><line x1="12" y1="16" x2="12" y2="20" /></>,
}

function Icon({ name, size = 18 }: { name: string; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{I[name]}</svg>
}

type NavItem = { key: Section; label: string; to: string; icon: string; hint?: string }
const navGroups = (): { heading: string | null; items: NavItem[] }[] => [
  { heading: null, items: [{ key: 'home', label: t('Home'), to: '/', icon: 'home' }] },
  { heading: t('Create'), items: [
    { key: 'clips', label: t('Clips'), to: '/clips', icon: 'clips', hint: t('Fast clips from a link or upload') },
    { key: 'studio', label: t('Studio'), to: '/studio', icon: 'studio', hint: t('Edit your clips frame by frame') },
    { key: 'posts', label: t('Posts'), to: '/posts', icon: 'posts' },
    { key: 'brand', label: t('Brand'), to: '/brand', icon: 'brand', hint: t('Outro, captions and defaults for every project') },
  ] },
  { heading: t('Account'), items: [
    { key: 'settings', label: t('Settings'), to: '/settings', icon: 'settings' },
    { key: 'system', label: t('System settings'), to: '/settings/system', icon: 'system' },
  ] },
]

function TopBar() {
  const navigate = useNavigate()
  const [link, setLink] = useState('')
  const { theme, toggleTheme } = useTheme()
  const appUpdate = useAppUpdate()
  const updatePending = appUpdate.phase === 'downloading' || appUpdate.phase === 'ready' || appUpdate.phase === 'failed' || appUpdate.phase === 'restarting'
  const keepAwakeHeld = useKeepAwakeHeld()
  return <div className="ws-topbar">
    <form className="ws-topbar__form" onSubmit={event => {
      event.preventDefault()
      navigate(newClipPath(link))
      setLink('')
    }}>
      <label htmlFor="paste-link" className="sr-only">{t('Link to a long video or stream')}</label>
      <input id="paste-link" type="url" inputMode="url" autoComplete="off" value={link} onChange={event => setLink(event.target.value)}
        placeholder={t('Paste a YouTube, Twitch or Kick link')} className="ws-topbar__input" />
      <button type="submit" className="ws-btn ws-btn--outline">{t('Generate clips')}</button>
    </form>
    <div className="ac-topbar-tools">
      {keepAwakeHeld && <span className="ac-keep-awake-pill" title={t("Working — sleep blocked")}>{t("Working — sleep blocked")}</span>}
      {updatePending && <div className="ac-update-anchor">
        <button type="button" className="ac-update-icon" aria-expanded={appUpdate.toastVisible} aria-label={t("Update available")}
          onClick={() => appUpdate.toastVisible ? appUpdate.snooze() : appUpdate.openUpdate()}><UiIcon.Up size={16} /></button>
        <UpdateToast />
      </div>}
      <LanguageSelect />
      <button type="button" className="ws-icon-btn" onClick={toggleTheme}
        aria-label={theme === 'dark' ? t("Switch to light mode") : t("Switch to dark mode")} title={theme === 'dark' ? t("Switch to light mode") : t("Switch to dark mode")}>
        {theme === 'dark' ? '☀' : '☾'}
      </button>
    </div>
  </div>
}

export default function WorkspaceShell({ children }: { children: ReactNode }) {
  useTranslation()
  const location = useLocation()
  const section = sectionFor(location.pathname)
  // A new page starts at its top (the main column keeps its scroll otherwise).
  useEffect(() => { document.getElementById('workspace-content')?.scrollTo?.(0, 0) }, [location.pathname])
  useEffect(() => {
    document.documentElement.dataset.workspace = 'studio'
    document.documentElement.classList.add('in-workspace')
    return () => { delete document.documentElement.dataset.workspace; document.documentElement.classList.remove('in-workspace') }
  }, [])
  return <div className="ws ac-ws">
    <a className="ac-workspace-skip" href="#workspace-content" onClick={event => {
      event.preventDefault()
      document.getElementById('workspace-content')?.focus()
    }}>{t('Skip to content')}</a>
    <aside className="ws-sidebar">
      <div className="ws-sidebar__brand">
        <Link to="/" className="wordmark" aria-label="AutoClip"><span className="wordmark__text">AutoClip</span></Link>
      </div>
      <nav className="ws-nav" aria-label={t('Main navigation')}>
        {navGroups().map((group, index) => <div key={group.heading ?? index}>
          {group.heading && <p className="ws-nav__heading">{group.heading}</p>}
          {group.items.map(item => <Link key={item.key} to={item.to} title={item.hint} aria-current={section === item.key ? 'page' : undefined}
            className={`ws-nav__item${section === item.key ? ' is-active' : ''}`}><Icon name={item.icon} />{item.label}</Link>)}
        </div>)}
      </nav>
    </aside>
    <div className="ws-body">
      <TopBar />
      <main id="workspace-content" tabIndex={-1} className="ws-main ac-ws-main">{children}</main>
    </div>
  </div>
}
