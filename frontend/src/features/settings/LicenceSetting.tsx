import { useEffect, useState } from 'react'
import { Input, message } from 'antd'
import { settingsApi, type LicenceStatus } from '../../services/api'
import { t } from '../../i18n'
import { Btn, Row } from '../../ui'

/** Plan 8: offline licence activation (a signed key; no account or server). */
export default function LicenceSetting() {
  const [status, setStatus] = useState<LicenceStatus | null>(null)
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { settingsApi.getLicence().then(setStatus).catch(() => setStatus(null)) }, [])
  if (!status) return null
  const hint = !status.configured ? t('Developer build: licence activation is not set up.')
    : status.active ? t('Activated for {{name}} ({{plan}}).', { name: status.name || '—', plan: status.plan || 'standard' })
      : t('Not activated. Paste your licence key.')
  return <Row stack label={t('Licence')} hint={hint}>
    {status.configured && <div className="ac-stock-key">
      {!status.active && <><Input aria-label={t('Licence key')} value={key} placeholder="AC1.…" onChange={event => setKey(event.target.value)} />
        <Btn size="sm" disabled={!key.trim() || busy} loading={busy} onClick={async () => {
          setBusy(true)
          try { setStatus(await settingsApi.activateLicence(key.trim())); setKey(''); message.success(t('Activated. Thank you!')) }
          catch (error: any) { message.error(t(error?.response?.data?.detail || 'This licence key is not valid.')) }
          finally { setBusy(false) }
        }}>{t('Activate')}</Btn></>}
      {status.active && <Btn size="sm" onClick={async () => setStatus(await settingsApi.deactivateLicence())}>{t('Remove licence')}</Btn>}
    </div>}
  </Row>
}
