import { importUrlKind } from './pasteStart'
import type { GenerationOptions, SourceWindow } from './types'
import type { UrlInspectPreview } from './UrlPreview'

/** Plan 2: an uploaded file stays on the backend for the layout editor (inspect_token);
 * layout_key names the channel or recording series whose layout is remembered. */
export type SourceMetadata = Partial<UrlInspectPreview> & {
  inspect_token?: string | null; layout_key?: string | null; width?: number | null; height?: number | null
}
export type GenerationSource = { kind: 'link' | 'file'; url: string; file: File | null; browser: string; metadata: SourceMetadata; generationOptions?: GenerationOptions; sourceWindow?: SourceWindow }

export function validVideoUrl(url: string) { return importUrlKind(url) !== null }
/** Plan 4: about one clip per two minutes, at least 2 once the source is longer than 75 s
 * (4 minutes used to give a single clip). Mirrors backend moment_signals.sensible_count. */
export function recommendedClipCount(seconds: number | null | undefined) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return null
  if (seconds < 75) return 1
  return Math.min(100, Math.max(2, Math.ceil(seconds / 120)))
}
export function sourceDuration(seconds: number | null | undefined) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return null
  const total = Math.floor(seconds)
  const minutes = Math.floor(total / 60)
  return `${minutes}:${String(total % 60).padStart(2, '0')}`
}
