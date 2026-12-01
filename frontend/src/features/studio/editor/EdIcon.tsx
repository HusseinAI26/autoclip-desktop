// Line icons for the clip editor (reference app-zophous-ai editorData.js TAB_ICONS + the lucide set the
// reference editor uses), drawn as plain SVG paths so AutoClip needs no icon package.
export const TABS = ['Media', 'B-roll', 'Brand', 'Cards', 'AI edit', 'Sounds', 'Text', 'Stickers', 'Effects', 'Transitions', 'Captions', 'Settings'] as const
export type EdTab = typeof TABS[number]

const P: Record<string, string> = {
  Media: 'M3 7h4l2-3h6l2 3h4v13H3z M12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8',
  'B-roll': 'M3 5h18v14H3z M3 9h18 M8 5v4 M14 5v4',
  Brand: 'M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L2 12V2h10l8.6 8.6a2 2 0 0 1 0 2.8z M7 7h.01',
  Cards: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  'AI edit': 'M12 3l1.8 5.4L19 10l-5.2 1.6L12 17l-1.8-5.4L5 10l5.2-1.6z',
  Sounds: 'M9 18V5l12-2v13 M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6 M18 19a3 3 0 1 0 0-6 3 3 0 0 0 0 6',
  Text: 'M4 7V4h16v3 M9 20h6 M12 4v16',
  Stickers: 'M12 22a10 10 0 1 1 10-10 M8 14s1.5 2 4 2 4-2 4-2 M9 9h.01 M15 9h.01',
  Effects: 'M5 3v4 M3 5h4 M6 17v4 M4 19h4 M13 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z',
  Transitions: 'M13 17l5-5-5-5 M6 17l5-5-5-5',
  Captions: 'M3 5h18v14H3z M7 15h4 M13 15h4 M7 11h10',
  Settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6 M12 2v3 M12 19v3 M4.2 4.2l2.1 2.1 M17.7 17.7l2.1 2.1 M2 12h3 M19 12h3 M4.2 19.8l2.1-2.1 M17.7 6.3l2.1-2.1',
  back: 'M19 12H5 M12 19l-7-7 7-7',
  restore: 'M3 12a9 9 0 1 0 3-6.7L3 8 M3 3v5h5',
  send: 'M22 2 11 13 M22 2l-7 20-4-9-9-4z',
  download: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4 M7 10l5 5 5-5 M12 15V3',
  skipBack: 'M19 20 9 12l10-8z M5 19V5',
  rewind: 'M11 19 2 12l9-7z M22 19l-9-7 9-7z',
  play: 'M6 3l14 9-14 9z',
  pause: 'M6 4h4v16H6z M14 4h4v16h-4z',
  fastForward: 'M13 19l9-7-9-7z M2 19l9-7-9-7z',
  skipForward: 'M5 4l10 8-10 8z M19 5v14',
  maximize: 'M8 3H5a2 2 0 0 0-2 2v3 M21 8V5a2 2 0 0 0-2-2h-3 M3 16v3a2 2 0 0 0 2 2h3 M16 21h3a2 2 0 0 0 2-2v-3',
  scissors: 'M6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6 M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6 M20 4 8.1 15.9 M14.5 14.5 20 20 M8.1 8.1 12 12',
  splitLeft: 'M3 19V5 M13 6l-6 6 6 6 M7 12h14',
  splitRight: 'M17 12H3 M11 18l6-6-6-6 M21 5v14',
  audioLines: 'M2 10v3 M6 6v11 M10 3v18 M14 8v7 M18 5v13 M22 10v3',
  copy: 'M8 8h12v12H8z M4 16V4h12',
  snowflake: 'M12 2v20 M2 12h20 M4.9 4.9l14.2 14.2 M19.1 4.9 4.9 19.1',
  trash: 'M3 6h18 M8 6V4h8v2 M6 6l1 14h10l1-14',
  bookmark: 'M19 21l-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z',
  undo: 'M9 14 4 9l5-5 M4 9h10.5a5.5 5.5 0 0 1 0 11H11',
  redo: 'M15 14l5-5-5-5 M20 9H9.5a5.5 5.5 0 0 0 0 11H13',
  zap: 'M13 2 3 14h9l-1 8 10-12h-9z',
  magnet: 'M6 15a6 6 0 0 0 12 0V4h-4v11a2 2 0 0 1-4 0V4H6z M6 8h4 M14 8h4',
  link: 'M9 17H7A5 5 0 0 1 7 7h2 M15 7h2a5 5 0 0 1 0 10h-2 M8 12h8',
  zoomOut: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16 M21 21l-4.3-4.3 M8 11h6',
  zoomIn: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16 M21 21l-4.3-4.3 M11 8v6 M8 11h6',
  camera: 'M3 7h4l2-3h6l2 3h4v13H3z M12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8',
}

export function EdIcon({ name, size = 16 }: { name: string; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75}
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={P[name] ?? ''} /></svg>
}
