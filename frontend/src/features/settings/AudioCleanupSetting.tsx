import { useEffect, useState } from 'react'
import { message } from 'antd'
import { settingsApi, type AudioCleanupStatus, type VideoEncoderStatus } from '../../services/api'
import { t } from '../../i18n'
import { Row } from '../../ui'

/** Plan 5: default voice clean-up, which optional models are present, and the export encoder. */
export default function AudioCleanupSetting() {
  const [status, setStatus] = useState<AudioCleanupStatus | null>(null)
  const [encoder, setEncoder] = useState<VideoEncoderStatus | null>(null)
  useEffect(() => {
    settingsApi.getAudioCleanup().then(setStatus).catch(() => setStatus(null))
    settingsApi.getVideoEncoder().then(setEncoder).catch(() => setEncoder(null))
  }, [])
  const save = async (denoise: AudioCleanupStatus['denoise'], music: AudioCleanupStatus['music']) => {
    try { setStatus(await settingsApi.setAudioCleanup(denoise, music)) } catch { message.error(t('Could not save, please try again')) }
  }
  if (!status) return null
  const notes = [
    status.denoise === 'strong' && !status.deepfilternet.available ? `${t('DeepFilterNet3 is not installed.')} ${t(status.deepfilternet.fallback)} ${status.deepfilternet.how_to}` : '',
    status.music === 'lower' && !status.demucs.available ? `${t('Demucs is not installed.')} ${t(status.demucs.fallback)} ${status.demucs.how_to}` : '',
  ].filter(Boolean)
  const encoderText = encoder ? (encoder.hardware
    ? t('Exports use the graphics card ({{name}}); if it fails, the processor takes over.', { name: encoder.encoder })
    : t('Exports use the processor (libx264).')) : ''
  return <Row stack label={t('Audio clean-up')}
    hint={[t('Every export is levelled to -14 LUFS with peaks at or below -1 dBTP.'), encoderText].filter(Boolean).join(' ')}>
    <div className="ac-stock-key">
      <label>{t('Noise removal')}{' '}
        <select aria-label={t('Noise removal')} value={status.denoise} onChange={event => void save(event.target.value as AudioCleanupStatus['denoise'], status.music)}>
          <option value="off">{t('Off')}</option><option value="light">{t('Light')}</option><option value="strong">{t('Strong (DeepFilterNet3)')}</option>
        </select></label>
      <label>{t('Game music')}{' '}
        <select aria-label={t('Game music')} value={status.music} onChange={event => void save(status.denoise, event.target.value as AudioCleanupStatus['music'])}>
          <option value="keep">{t('Keep as is')}</option><option value="lower">{t('Lower under the voice (Demucs)')}</option>
        </select></label>
    </div>
    {notes.map(note => <p className="studio-muted ac-audio-note" key={note}>{note}</p>)}
  </Row>
}
