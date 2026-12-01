// Plan 3: built-in stickers are real colour images, not text glyphs. The emoji is drawn once to a
// transparent PNG and stored in the project's media library; the editor preview and the exporter
// (media_layers.apply) then show that exact PNG, so the sticker looks the same in both.
import { mediaApi, type MediaAsset, type MediaLayer } from './studioMedia'

export const STICKER_PX = 512

export function stickerFileName(label: string) {
  return 'sticker-' + label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '.png'
}

export async function drawSticker(emoji: string, size = STICKER_PX): Promise<Blob> {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas is unavailable')
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  context.font = `${Math.round(size * .78)}px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif`
  context.fillText(emoji, size / 2, size * .54)
  return await new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('PNG encoding failed')), 'image/png'))
}

export async function stickerAsset(project: string, label: string, emoji: string, assets: MediaAsset[]): Promise<MediaAsset> {
  const name = stickerFileName(label)
  const existing = assets.find(asset => asset.name === name && asset.kind === 'image' && !asset.missing)
  if (existing) return existing
  const blob = await drawSticker(emoji)
  return await mediaApi.upload(project, new File([blob], name, { type: 'image/png' }))
}

export function stickerLayer(asset: MediaAsset, playhead: number, length: number): MediaLayer | null {
  if (length < .05) return null
  const start = Math.min(Math.max(0, length - .05), Math.max(0, playhead))
  return { id: crypto.randomUUID().replace(/-/g, ''), asset_id: asset.id, role: 'sticker', start,
    duration: Math.max(.05, Math.min(2.5, length - start)), gain: .35, fade: 0, muted: false,
    sticker_motion: 'bounce', sticker_size: .22, sticker_x: .5, sticker_y: .3 }
}
