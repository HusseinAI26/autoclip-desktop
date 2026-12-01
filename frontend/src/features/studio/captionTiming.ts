import type { CaptionWord, GenerationOptions, SubtitleCue } from './types'

export function timedWords(cue: SubtitleCue, timing: SubtitleCue[]): CaptionWord[] {
  if (cue.words?.length) return cue.words
  const normalize = (text: string) => text.trim().replace(/\s+/g, ' ')
  const millisecond = (time: number) => Math.round(time * 1000)
  return timing.find(row => millisecond(row.start) === millisecond(cue.start) &&
    millisecond(row.end) === millisecond(cue.end) && normalize(row.text) === normalize(cue.text))?.words ?? []
}

export function captionFrame(words: CaptionWord[], time: number, mode: GenerationOptions['caption_mode']) {
  const tokens = words.filter(word => word.text.trim())
  const groups: CaptionWord[][] = []
  for (const token of tokens) {
    const previous = groups[groups.length - 1]
    const width = (text: string) => Array.from(text.trim()).length
    const count = previous?.reduce((sum, word) => sum + width(word.text) + 1, 0) ?? 0
    if (!previous || mode === 'word_pop' || previous.length >= 4 ||
      count + width(token.text) > 18 || /[.?!,;:]$/.test(previous[previous.length - 1].text.trim())) {
      groups.push([token])
    } else previous.push(token)
  }
  for (const group of groups) {
    for (let i = 0; i < group.length; i++) {
      const token = group[i]
      const next = group[i + 1]?.start ?? token.end
      const stop = Math.min(token.end, next)
      if (time < token.start || time >= next) continue
      const elapsed = (time - token.start) * 1000
      const grow = Math.min(65, Math.floor((stop - token.start) * 500))
      const settle = Math.min(130, Math.floor((stop - token.start) * 1000))
      const pop = mode === 'word_pop' && grow > 0 && settle > grow
      const scale = !pop || elapsed >= settle ? 1 : elapsed <= grow
        ? .85 + .23 * elapsed / grow : 1.08 - .08 * (elapsed - grow) / (settle - grow)
      return { group, active: time < stop ? i : -1, scale }
    }
  }
}
