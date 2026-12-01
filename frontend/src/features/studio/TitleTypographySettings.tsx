import { Select, Switch } from 'antd'
import { t } from '../../i18n'
import { Btn, Row } from '../../ui'
import ColorValueInput from './ColorValueInput'
import type { Draft, TitleTypography } from './types'

const defaults: TitleTypography = {
  size: 7, bold: false, italic: false, underline: false, align: 'center',
  spacing: 20, fill: '#FFFFFF', plate: false, padding: 2, radius: 2, border: 0, plate_offset: 0,
}

export default function TitleTypographySettings({ draft, patch }: { draft: Draft; patch: (changes: Partial<Draft>) => void }) {
  const style = draft.title_typography ?? defaults
  const update = (changes: Partial<TitleTypography>) => patch({ title_typography: { ...style, ...changes } })
  const numeric = (field: 'size' | 'spacing' | 'padding' | 'radius' | 'border' | 'plate_offset',
    label: string, min: number, max: number) => <Row stack label={label}>
    <input aria-label={label} type="range" min={min} max={max} value={style[field]}
      onChange={event => update({ [field]: Number(event.target.value) })} />
    <label><input aria-label={label + ' (%)'} type="number" min={min} max={max} step={1} value={style[field]}
      onChange={event => {
        const value = event.target.valueAsNumber
        if (Number.isInteger(value) && value >= min && value <= max) update({ [field]: value })
      }} /> %</label>
  </Row>
  return <>
    {numeric('size', t('Text size'), 2, 18)}
    {numeric('spacing', t('Line spacing'), 0, 80)}
    <Row label={t('Bold text')}><Switch checked={style.bold} onChange={bold => update({ bold })} /></Row>
    <Row label={t('Italic text')}><Switch checked={style.italic} onChange={italic => update({ italic })} /></Row>
    <Row label={t('Underline text')}><Switch checked={style.underline} onChange={underline => update({ underline })} /></Row>
    <Row label={t('Text alignment')}>
      <Select aria-label={t('Text alignment')} value={style.align} onChange={align => update({ align })}
        options={[{ value: 'left', label: t('Align left') }, { value: 'center', label: t('Align center') }, { value: 'right', label: t('Align right') }]} />
    </Row>
    <Row stack label={t('Text fill')}>
      <ColorValueInput label={t('Text fill')} value={style.fill} defaultValue={defaults.fill} onChange={fill => update({ fill })} />
    </Row>
    <Row label={t('Title background')}><Switch checked={style.plate} onChange={plate => update({ plate })} /></Row>
    {style.plate && <>
      <Row stack label={t('Title background color')}>
        <ColorValueInput label={t('Title background color')} value={draft.title_accent ?? '#181818'}
          defaultValue="#181818" onChange={title_accent => patch({ title_accent })} />
      </Row>
      {numeric('padding', t('Background padding'), 0, 8)}
      {numeric('radius', t('Background corner radius'), 0, 8)}
      {numeric('border', t('Background border width'), 0, 2)}
      {numeric('plate_offset', t('Background vertical offset'), -8, 8)}
    </>}
    <Btn size="sm" onClick={() => patch({ title_typography: defaults, title_accent: null })}>{t('Reset text style')}</Btn>
  </>
}
