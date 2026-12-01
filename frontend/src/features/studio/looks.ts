import type { Draft, GenerationOptions } from './types'

// Plan 3: ready-made colour looks. The export grades with publish_export.LOOK_FILTERS (ffmpeg);
// the before/after thumbnails come from that same chain (/studio/look-preview, source-frame?look=).
// lookCss is only the live-playback approximation; "Exact frame" shows the real file frame.
export type Look = NonNullable<Draft['color_filter']>
export const READY_LOOKS: Look[] = ['original', 'cinematic', 'gaming', 'warm', 'clean']
export const ALL_LOOKS: Look[] = [...READY_LOOKS, 'mono', 'muted', 'vivid']
export const LOOK_LABELS: Record<Look, string> = {
  original: 'Original', cinematic: 'Cinematic', gaming: 'Gaming', warm: 'Warm', clean: 'Clean',
  mono: 'Black and white', muted: 'Muted', vivid: 'Vivid',
}
const CSS: Record<Look, string | undefined> = {
  original: undefined,
  cinematic: 'contrast(1.1) saturate(.85) brightness(.97) sepia(.08) hue-rotate(-8deg)',
  gaming: 'contrast(1.14) saturate(1.45) brightness(1.03)',
  warm: 'sepia(.18) saturate(1.12) brightness(1.01)',
  clean: 'contrast(1.05) brightness(1.04) saturate(1.06)',
  mono: 'grayscale(1)',
  muted: 'saturate(.65)',
  vivid: 'saturate(1.35)',
}
export const lookCss = (look?: Draft['color_filter']) => CSS[look ?? 'original']
export const isLook = (value: string): value is Look => (ALL_LOOKS as string[]).includes(value)

/** Mirror of backend render._uses_custom_captions: true when the user's caption style is burned. */
export function usesCustomCaptions(options?: GenerationOptions | null) {
  return !!options && (options.clip_type === 'stream' || !!options.caption_style_configured || !!options.processing_configured
    || options.caption_position != null || options.caption_font !== 'burbank' || options.caption_mode !== 'karaoke'
    || (options.highlight_color ?? '#FFD700').toUpperCase() !== '#FFD700')
}
