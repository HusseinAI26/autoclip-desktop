/** Which sidebar section a route belongs to (reference layout: Home · Create · Account). */
export type Section = 'home' | 'clips' | 'studio' | 'posts' | 'brand' | 'settings' | 'system'

export function sectionFor(pathname: string): Section {
  if (pathname === '/' || pathname === '') return 'home'
  if (/^\/studio(\/|$)/.test(pathname) || /^\/project\/[^/]+\/studio\//.test(pathname)) return 'studio'
  if (/^\/posts(\/|$)/.test(pathname) || /^\/project\/[^/]+\/publish(\/|$)/.test(pathname)) return 'posts'
  if (/^\/(brand|settings\/project)(\/|$)/.test(pathname)) return 'brand'
  if (/^\/settings\/system(\/|$)/.test(pathname)) return 'system'
  if (/^\/settings(\/|$)/.test(pathname)) return 'settings'
  // Clips: the list, a clip set (project), import review and the legacy /projects library.
  return 'clips'
}

/** Every "Generate clips" entry opens the one wizard on the Clips page (reference: ?newClip=1&url=). */
export function newClipPath(link = '', upload = false) {
  const url = link.trim()
  const params = new URLSearchParams({ newClip: '1' })
  if (/^https?:\/\//i.test(url)) params.set('url', url)
  if (upload) params.set('upload', '1')
  return `/clips?${params.toString()}`
}

/** A clip set (project) lives under Clips; the old /project/:id address keeps working. */
export const clipSetPath = (projectId: string) => `/clips/${encodeURIComponent(projectId)}`
