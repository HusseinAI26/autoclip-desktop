import { useCallback, useEffect, useState } from 'react'
import { Switch, message } from 'antd'
import { settingsApi, type ArabicHQStatus } from '../../services/api'
import { t } from '../../i18n'
import { Btn, Row } from '../../ui'

/** Plan 4: optional Arabic HQ transcription (Cohere Transcribe Arabic + wav2vec2 word alignment). */
export default function ArabicHQSetting() {
  const [status, setStatus] = useState<ArabicHQStatus | null>(null)
  const load = useCallback(() => settingsApi.getArabicHQ().then(setStatus).catch(() => setStatus(null)), [])
  useEffect(() => { void load() }, [load])
  useEffect(() => {
    if (status?.status !== 'installing') return
    const timer = window.setInterval(() => void load(), 4000)
    return () => window.clearInterval(timer)
  }, [status?.status, load])
  const toggle = async (enabled: boolean) => {
    try { setStatus(await settingsApi.setArabicHQ(enabled)) } catch { message.error(t('Could not save, please try again')) }
  }
  const prepare = async () => {
    try { setStatus(await settingsApi.prepareArabicHQ()) } catch { message.error(t('Could not start the download, please try again')) }
  }
  const state = status?.status
  const hint = state === 'ready'
    ? t('Ready. Arabic videos are transcribed with Cohere Transcribe Arabic and word-aligned with wav2vec2. Other languages keep Whisper.')
    : state === 'installing' ? (status?.message || t('Preparing…'))
      : state === 'error' ? (status?.message || t('Preparation failed. Try again.'))
        : t('Stronger Arabic captions. One-time download of about {{gb}} GB; a NVIDIA GPU makes it fast. If it fails, Whisper is used.', { gb: status?.download_gb ?? 7.9 })
  return <Row label={t('Arabic HQ transcription')} hint={hint}>
    <div className="ac-stock-key">
      {state !== 'ready' && <Btn size="sm" disabled={state === 'installing'} loading={state === 'installing'} onClick={() => void prepare()}>{t('Prepare')}</Btn>}
      <Switch aria-label={t('Arabic HQ transcription')} checked={!!status?.enabled} disabled={!status} onChange={value => void toggle(value)} />
    </div>
  </Row>
}
