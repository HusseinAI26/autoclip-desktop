import api from '../../services/api'

export type MediaRole = 'broll' | 'logo' | 'banner' | 'intro' | 'outro' | 'sound' | 'sticker'
export type MediaProvider = 'pexels' | 'commons'
export interface MediaLayer {
  id: string
  asset_id: string
  role: MediaRole
  start: number
  duration: number
  gain: number
  fade: number
  muted: boolean
  sticker_motion?: 'none' | 'bounce'
  sticker_size?: number
  sticker_x?: number
  sticker_y?: number
}
export interface MediaAsset {
  id: string
  name: string
  kind: 'video' | 'image' | 'audio'
  duration: number | null
  width: number | null
  height: number | null
  size: number
  relative_path?: string
  notes: string
  favorite: boolean
  missing: boolean
  source?: string | null
  credit?: string | null
  license_url?: string | null
  license_label?: string
  provider?: 'local' | MediaProvider
}
export interface ProviderMedia {
  id: number
  name: string
  preview: string
  duration: number | null
  source: string
  credit: string
  license_url: string
  license_label: string
}
const endpoint = (project: string) => '/studio/' + encodeURIComponent(project) + '/media'
export const mediaApi = {
  list: (project: string, signal?: AbortSignal): Promise<MediaAsset[]> => api.get(endpoint(project), { signal, retry: false }),
  file: (project: string, id: string, version?: number) => api.defaults.baseURL + endpoint(project) + '/' + id + '/file' +
    (version === undefined ? '' : '?v=' + version),
  upload: (project: string, file: File, relink?: string): Promise<MediaAsset> => {
    const body = new FormData()
    body.append('media', file)
    if (!relink && file.webkitRelativePath) body.append('relative_path', file.webkitRelativePath)
    return api.post(endpoint(project) + (relink ? '/' + relink + '/relink' : ''), body, { timeout: 0, headers: { 'Content-Type': 'multipart/form-data' } })
  },
  update: (project: string, id: string, values: Partial<Pick<MediaAsset, 'favorite' | 'notes' | 'license_label'>>): Promise<MediaAsset> =>
    api.patch(endpoint(project) + '/' + id, values),
  search: (project: string, provider: MediaProvider, q: string): Promise<ProviderMedia[]> =>
    api.get(endpoint(project) + '/providers/' + provider, { params: { q }, retry: false }),
  import: (project: string, provider: MediaProvider, id: number): Promise<MediaAsset> =>
    api.post(endpoint(project) + '/providers/' + provider + '/' + id),
}

export const mediaRoleLabels: Record<MediaRole, string> = {
  broll: 'B-roll', logo: 'Logo', banner: 'Banner', intro: 'Intro', outro: 'Outro', sound: 'Sound', sticker: 'Sticker',
}

export function rolesFor(asset: MediaAsset): MediaRole[] {
  if (asset.kind === 'audio') return ['sound']
  return asset.kind === 'image' ? ['broll', 'logo', 'banner', 'intro', 'outro', 'sticker'] : ['broll', 'intro', 'outro']
}

export function mediaLength(layer: MediaLayer, asset: MediaAsset, total: number) {
  return Math.max(0, Math.min(layer.duration, total - layer.start, asset.duration ?? total))
}
