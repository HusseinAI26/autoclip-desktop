import { Switch } from 'antd'
import { t } from '../../i18n'
import { Btn, Row } from '../../ui'
import ColorValueInput from './ColorValueInput'
import type { SceneGraphic } from './types'

const defaults: SceneGraphic = {
  x: .1, y: .1, width: .25, height: .1, fill: '#FFFFFF', stroke: '#000000', stroke_width: 0,
}

export default function SceneGraphicSettings({ graphic, onChange }: {
  graphic?: SceneGraphic | null
  onChange: (value: SceneGraphic | null) => void
}) {
  const update = (changes: Partial<SceneGraphic>) => {
    if (graphic) onChange({ ...graphic, ...changes })
  }
  return <>
    <Row label={t('Scene rectangle')}>
      <Switch aria-label={t('Scene rectangle')} checked={!!graphic} onChange={enabled => onChange(enabled ? defaults : null)} />
    </Row>
    {graphic && <>
      {([
        ['x', t('Video horizontal offset'), 0, 100],
        ['y', t('Video vertical offset'), 0, 100],
        ['width', t('Width'), 1, 100],
        ['height', t('Height'), 1, 100],
        ['stroke_width', t('Background border width'), 0, 5],
      ] as const).map(([field, label, min, max]) => <Row key={field} label={label}>
        <label><input type="number" aria-label={`${t('Scene rectangle')} · ${label} (%)`}
          key={graphic[field]} min={min} max={max} step={1} defaultValue={Math.round(graphic[field] * 100)}
          onBlur={event => {
            const value = event.currentTarget.valueAsNumber
            if (Number.isInteger(value) && value >= min && value <= max) update({ [field]: value / 100 })
            else event.currentTarget.value = event.currentTarget.defaultValue
          }}
          onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }} /> %</label>
      </Row>)}
      <Row stack label={t('Rectangle fill')}>
        <ColorValueInput label={t('Rectangle fill')} value={graphic.fill} defaultValue={defaults.fill}
          onChange={fill => update({ fill })} />
      </Row>
      {graphic.stroke_width > 0 && <Row stack label={t('Rectangle border')}>
        <ColorValueInput label={t('Rectangle border')} value={graphic.stroke} defaultValue={defaults.stroke}
          onChange={stroke => update({ stroke })} />
      </Row>}
      <Btn size="sm" onClick={() => onChange(defaults)}>{t('Reset')}</Btn>
    </>}
  </>
}
