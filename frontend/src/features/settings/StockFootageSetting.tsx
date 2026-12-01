import { useEffect, useState } from 'react'
import { Input, message } from 'antd'
import { settingsApi, type StockFootageStatus } from '../../services/api'
import { t } from '../../i18n'
import { openExternalLink } from '../../utils/externalLinks'
import { Btn, Row } from '../../ui'

/** Plan 4: the user's own free Pexels key, so "Enable stock footage" really adds footage. */
export default function StockFootageSetting() {
  const [status, setStatus] = useState<StockFootageStatus | null>(null)
  const [key, setKey] = useState('')
  const [saving, setSaving] = useState(false)
  useEffect(() => { settingsApi.getStockFootage().then(setStatus).catch(() => setStatus(null)) }, [])
  const save = async (value: string) => {
    setSaving(true)
    try {
      const next = await settingsApi.setStockFootage(value)
      setStatus(next)
      setKey('')
      message.success(value ? t('Pexels key saved and checked.') : t('Pexels key removed.'))
    } catch (error: any) {
      message.error(error?.response?.data?.detail || t('Could not save, please try again'))
    } finally { setSaving(false) }
  }
  const hasKey = !!status?.has_key
  return <Row stack label={t('Stock footage (Pexels)')}
    hint={hasKey
      ? t('A Pexels key is set. Clips with "Enable stock footage" get a matching stock video.')
      : t('Stock footage needs your own free Pexels key. Without it, the stock footage option adds nothing.')}>
    <div className="ac-stock-key">
      <Input.Password aria-label={t('Pexels API key')} autoComplete="new-password" value={key}
        placeholder={hasKey ? t('Key saved — paste a new one to replace it') : t('Paste your Pexels API key')}
        onChange={event => setKey(event.target.value)} disabled={status?.source === 'environment'} />
      <Btn size="sm" disabled={!key.trim() || saving} loading={saving} onClick={() => void save(key.trim())}>{t('Save key')}</Btn>
      {hasKey && status?.source !== 'environment' && <Btn size="sm" disabled={saving} onClick={() => void save('')}>{t('Remove')}</Btn>}
      <Btn size="sm" onClick={() => void openExternalLink(status?.signup_url || 'https://www.pexels.com/api/')}>{t('Get a free key')}</Btn>
    </div>
  </Row>
}
