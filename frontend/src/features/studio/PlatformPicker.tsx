import { useEffect, useState } from 'react'
import { t } from '../../i18n'
import { studioApi } from './api'
import { platformLabel } from './platformLabel'
import { PLATFORM_IDS } from './platformMemory'
import type { PlatformStrategySummary } from './types'

const fallback: PlatformStrategySummary[] = [
  { id: 'tiktok', label: 'TikTok', aspect: 'portrait', duration_policy: 'short', min_recommended_duration_sec: 15, max_duration_sec: null, transport: 'upload_post', transport_platform: 'tiktok' },
  { id: 'youtube_shorts', label: 'YouTube Shorts', aspect: 'portrait', duration_policy: 'short', min_recommended_duration_sec: 15, max_duration_sec: 180, transport: 'upload_post', transport_platform: 'youtube' },
  { id: 'youtube_long', label: "YouTube video", aspect: 'landscape', duration_policy: 'long', min_recommended_duration_sec: 180, max_duration_sec: null, transport: 'upload_post', transport_platform: 'youtube' },
]

function summary(strategy: PlatformStrategySummary): string {
  if (strategy.duration_policy === 'long') return t("Full landscape video")
  if (strategy.duration_policy === 'short') return t("Short video")
  return t("Adaptive length")
}

export default function PlatformPicker({ value, onChange, disabled = false }: { value: string[]; onChange: (next: string[]) => void; disabled?: boolean }) {
  const [strategies, setStrategies] = useState<PlatformStrategySummary[]>(fallback)
  useEffect(() => {
    let active = true
    void studioApi.platformStrategies().then(data => { const shown = data.strategies.filter(item => (PLATFORM_IDS as readonly string[]).includes(item.id)); if (active && shown.length) setStrategies(shown) }).catch(() => undefined)
    return () => { active = false }
  }, [])
  const toggle = (id: string) => {
    if (disabled) return
    const selected = value.includes(id)
    const next = selected ? value.filter(item => item !== id) : [...value, id]
    onChange(next.length ? next : [id])
  }
  return <fieldset className="studio-platform-picker" disabled={disabled}>
    <legend>{t("Where will you post?")}</legend>
    <p className="studio-muted">{t("TikTok and YouTube Shorts are selected by default. They share one 9:16 file, so adding both costs no extra rendering.")}</p>
    <div className="studio-platform-options">
      {strategies.filter(strategy => strategy.id !== 'original').map(strategy => {
        const selected = value.includes(strategy.id)
        return <button type="button" key={strategy.id} className={`studio-platform-option${selected ? ' is-selected' : ''}`} aria-pressed={selected} onClick={() => toggle(strategy.id)}>
          <b>{platformLabel(strategy.id)}</b><span>{summary(strategy)}</span>
        </button>
      })}
    </div>
  </fieldset>
}
