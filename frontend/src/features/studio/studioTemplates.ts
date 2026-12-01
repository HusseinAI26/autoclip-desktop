import type { Draft } from './types'

type Look = Required<Pick<Draft, 'aspect' | 'layout' | 'title_style' | 'title_motion' |
  'title_scale' | 'title_y' | 'title_accent' | 'subtitle_style' | 'title_template_version' | 'title_duration' | 'color_filter'>>

export interface StudioTemplate {
  name: string
  look: Look
}

const defaults: Look = {
  aspect: 'portrait', layout: 'crop', title_style: 'plain',
  title_motion: true, title_scale: 1, title_y: .12, title_accent: null,
  subtitle_style: 'clean', title_template_version: 1, title_duration: 4, color_filter: 'original',
}

const catalog: [string, Look['title_style'], Look['subtitle_style'], Look['layout']][] = [
  ['Minimal', 'plain', 'clean', 'fit'],
  ['Podcast', 'card', 'box', 'crop'],
  ['Cinematic', 'editorial', 'clean', 'blur'],
  ['Neon', 'neon', 'accent', 'crop'],
  ['Gaming', 'arena', 'bold', 'crop'],
  ['Pixel', 'pixel', 'bold', 'fit'],
  ['Comic', 'comic', 'bold', 'crop'],
  ['Impact', 'impact', 'accent', 'crop'],
  ['Frosted', 'frosted', 'box', 'blur'],
]

export const studioTemplates: StudioTemplate[] = catalog.map(([name, title_style, subtitle_style, layout]) => ({
  name, look: { ...defaults, title_style, subtitle_style, layout, title_template_version: 3 },
}))

export function draftLook(draft: Pick<Draft, keyof Look>): Look {
  return {
    title_duration: draft.title_duration ?? 4, color_filter: draft.color_filter ?? "original",
    aspect: draft.aspect, layout: draft.layout, title_style: draft.title_style ?? defaults.title_style,
    title_motion: draft.title_motion ?? defaults.title_motion, title_scale: draft.title_scale ?? defaults.title_scale,
    title_y: draft.title_y ?? defaults.title_y, title_accent: draft.title_accent ?? null,
    subtitle_style: draft.subtitle_style ?? defaults.subtitle_style,
    title_template_version: draft.title_template_version ?? defaults.title_template_version,
  }
}

const storageKey = 'autoclip.studio.looks.v1'
export const templateLimit = 40
const between = (value: number, min: number, max: number) => Number.isFinite(value) && value >= min && value <= max

export function readTemplates(storage: Storage): StudioTemplate[] {
  try {
    const items: unknown = JSON.parse(storage.getItem(storageKey) ?? '[]')
    if (!Array.isArray(items)) return []
    return items.filter((entry: StudioTemplate) => {
      const s = entry?.look
      return typeof entry?.name === 'string' && entry.name.trim().length > 0 && entry.name.length <= 60 &&
        s && ['original', 'portrait', 'landscape'].includes(s.aspect) &&
        ['fit', 'crop', 'blur', 'window'].includes(s.layout) &&
        catalog.some(([, style]) => style === s.title_style) &&
        ['clean', 'bold', 'box', 'accent'].includes(s.subtitle_style) &&
        between(s.title_duration ?? 4, .5, 10) && ["original", "cinematic", "gaming", "warm", "clean", "mono", "muted", "vivid"].includes(s.color_filter ?? "original") &&
        typeof s.title_motion === 'boolean' && between(s.title_scale, .75, 1.2) &&
        between(s.title_y, .06, .70) && [1, 2, 3, 4, 5, 6].includes(s.title_template_version) &&
        (s.title_accent === null || (typeof s.title_accent === 'string' && /^#[0-9a-f]{6}$/i.test(s.title_accent)))
    }).slice(0, templateLimit).map(({ name, look }) => ({ name, look: draftLook(look) }))
  } catch {
    return []
  }
}

export function writeTemplates(storage: Storage, templates: StudioTemplate[]) {
  storage.setItem(storageKey, JSON.stringify(templates))
}
