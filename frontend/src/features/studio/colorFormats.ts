export type ColorFormat = 'HEX' | 'RGB' | 'HSL' | 'HSV'
export type RGB = readonly [number, number, number]

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

export function parseHex(value: string): RGB | null {
  const normalized = value.trim().replace(/^#/, '')
  if (!/^(?:[\da-f]{3}|[\da-f]{6})$/i.test(normalized)) return null
  const full = normalized.length === 3 ? [...normalized].map(char => char + char).join('') : normalized
  return [0, 2, 4].map(index => Number.parseInt(full.slice(index, index + 2), 16)) as unknown as RGB
}

export function rgbToHex([r, g, b]: RGB): string {
  return `#${[r, g, b].map(value => clamp(Math.round(value), 0, 255).toString(16).padStart(2, '0')).join('').toUpperCase()}`
}

function parseComponents(value: string): number[] | null {
  const body = value.trim().replace(/^(rgb|hsl|hsv)a?\(/i, '').replace(/\)$/, '')
  const parts = body.split(/[,\s/]+/).filter(Boolean)
  if (parts.length !== 3) return null
  const values = parts.map(part => Number.parseFloat(part.replace(/deg|%/gi, '')))
  return values.every(Number.isFinite) ? values : null
}

export function rgbToHsl([red, green, blue]: RGB): [number, number, number] {
  const r = red / 255, g = green / 255, b = blue / 255
  const max = Math.max(r, g, b), min = Math.min(r, g, b), delta = max - min
  let h = 0
  if (delta) h = max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4
  h = (h * 60 + 360) % 360
  const l = (max + min) / 2
  const s = delta === 0 ? 0 : delta / (1 - Math.abs(2 * l - 1))
  return [Math.round(h), Math.round(s * 100), Math.round(l * 100)]
}

export function rgbToHsv([red, green, blue]: RGB): [number, number, number] {
  const r = red / 255, g = green / 255, b = blue / 255
  const max = Math.max(r, g, b), min = Math.min(r, g, b), delta = max - min
  let h = 0
  if (delta) h = max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4
  return [Math.round((h * 60 + 360) % 360), Math.round(max === 0 ? 0 : delta / max * 100), Math.round(max * 100)]
}

export function formatColor(hex: string, format: ColorFormat): string {
  const rgb = parseHex(hex) ?? [0, 0, 0]
  if (format === 'HEX') return rgbToHex(rgb)
  if (format === 'RGB') return rgb.join(', ')
  const values = format === 'HSL' ? rgbToHsl(rgb) : rgbToHsv(rgb)
  return values.join(', ')
}

export function parseColorInput(value: string, format: ColorFormat): string | null {
  if (format === 'HEX') {
    const rgb = parseHex(value)
    return rgb ? rgbToHex(rgb) : null
  }
  const parts = parseComponents(value)
  if (!parts) return null
  if (format === 'RGB') {
    if (parts.some(part => part < 0 || part > 255)) return null
    return rgbToHex(parts as unknown as RGB)
  }
  const [rawHue, second, third] = parts
  const h = ((rawHue % 360) + 360) % 360
  if (second < 0 || second > 100 || third < 0 || third > 100) return null
  const s = second / 100
  const v = format === 'HSV' ? third / 100 : (third / 100) + s * Math.min(third / 100, 1 - third / 100)
  const saturation = format === 'HSV' ? s : (v === 0 ? 0 : 2 * (1 - (third / 100) / v))
  const c = v * saturation, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = v - c
  const sector = Math.floor(h / 60)
  const values: RGB = sector === 0 ? [c, x, 0] : sector === 1 ? [x, c, 0] : sector === 2 ? [0, c, x] : sector === 3 ? [0, x, c] : sector === 4 ? [x, 0, c] : [c, 0, x]
  return rgbToHex(values.map(channel => (channel + m) * 255) as unknown as RGB)
}
