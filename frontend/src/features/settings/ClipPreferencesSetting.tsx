import { useEffect, useState } from 'react'
import { message } from 'antd'
import { settingsApi, type ClipPreferences } from '../../services/api'
import { t } from '../../i18n'
import { Btn, Row } from '../../ui'

const SIGNALS: Record<string, string> = { loud: 'loud moments', shout: 'shouting', laugh: 'laughter', motion: 'fast action', chat: 'chat reactions', speech: 'plain talk' }

/** Plan 7: what the clip finder learned from the clips you downloaded and the ones you hid. */
export default function ClipPreferencesSetting() {
  const [info, setInfo] = useState<ClipPreferences | null>(null)
  useEffect(() => { settingsApi.getClipPreferences().then(setInfo).catch(() => setInfo(null)) }, [])
  if (!info) return null
  const parts = [
    info.length ? t('you keep clips of about {{a}}–{{b}} s', { a: info.length[0], b: info.length[1] }) : '',
    info.liked.length ? t('you like {{list}}', { list: info.liked.map(s => t(SIGNALS[s] || s)).join(', ') }) : '',
    info.disliked.length ? t('you hide clips with {{list}}', { list: info.disliked.map(s => t(SIGNALS[s] || s)).join(', ') }) : '',
  ].filter(Boolean)
  const hint = info.ready && parts.length
    ? t('Learned so far: {{what}}. New sets lean this way.', { what: parts.join('; ') })
    : t('Download the clips you like and press "Not for me" on the ones you don\'t. After a few choices, new sets follow your taste.')
  return <Row stack label={t('Learning from your clips')} hint={hint}>
    <div className="ac-stock-key">
      <span className="studio-muted">{t('{{kept}} kept · {{removed}} hidden', { kept: info.kept, removed: info.removed })}</span>
      <Btn size="sm" disabled={!info.kept && !info.removed} onClick={async () => {
        try { setInfo(await settingsApi.resetClipPreferences()); message.success(t('Forgotten. AutoClip starts learning again.')) } catch { message.error(t('Could not save, please try again')) }
      }}>{t('Reset')}</Btn>
    </div>
  </Row>
}
