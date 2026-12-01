export interface ImportedMoment {
  title: string
  description: string
  start: number | null
  end: number | null
  selected: boolean
  issue?: string
}

const aliases: Record<string, 'title' | 'description' | 'start' | 'end' | 'timeframe'> = {
  title: 'title', name: 'title', cliptitle: 'title', headline: 'title', momenttitle: 'title', '\u0639\u0646\u0648\u0627\u0646': 'title', '\u0627\u0644\u0627\u0633\u0645': 'title',
  description: 'description', desc: 'description', summary: 'description', details: 'description', '\u0648\u0635\u0641': 'description', '\u0627\u0644\u0648\u0635\u0641': 'description',
  start: 'start', from: 'start', beginning: 'start', starttime: 'start', '\u0628\u062f\u0627\u064a\u0629': 'start', '\u0645\u0646': 'start',
  end: 'end', to: 'end', until: 'end', endtime: 'end', '\u0646\u0647\u0627\u064a\u0629': 'end', '\u0625\u0644\u0649': 'end', '\u0627\u0644\u0649': 'end',
  timeframe: 'timeframe', time: 'timeframe', range: 'timeframe', timestamps: 'timeframe', '\u0627\u0644\u0648\u0642\u062a': 'timeframe', '\u0627\u0644\u0645\u062f\u0629': 'timeframe',
}

function keyOf(value: unknown) {
  return String(value ?? '').toLocaleLowerCase().replace(/[\s_*`#.:：_-]/g, '')
}

function timestampSeconds(value: string): number | null {
  const text = value.trim().replace(',', '.')
  const numeric = /^(\d+(?:\.\d+)?)\s*(sec(?:ond)?s?|s|min(?:ute)?s?|m)$/i.exec(text)
  if (numeric) return Number(numeric[1]) * (/^m/i.test(numeric[2]) ? 60 : 1)
  if (/^\d+(?:\.\d+)?$/.test(text)) return Number(text)
  const parts = text.split(':')
  if (parts.length < 2 || parts.length > 3 || parts.some(part => !/^\d+(?:\.\d+)?$/.test(part))) return null
  const values = parts.map(Number)
  if (values[values.length - 1] >= 60 || (parts.length === 3 && values[1] >= 60)) return null
  return parts.length === 3 ? values[0] * 3600 + values[1] * 60 + values[2] : values[0] * 60 + values[1]
}

const timeToken = String.raw`(?:\d{1,3}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?|\d+(?:\.\d+)?\s*(?:sec(?:ond)?s?|s|min(?:ute)?s?|m)`
const rangePattern = new RegExp(`(${timeToken})\\s*(?:-|to|until|through|\u0625\u0644\u0649|\u0627\u0644\u0649)\\s*(${timeToken})`, 'i')

function parseDelimited(text: string, delimiter: ',' | '\t' | ';' | '|') {
  const rows: string[][] = []
  let row: string[] = [], field = '', quoted = false
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (char === '"' && quoted && text[i + 1] === '"') { field += '"'; i++ }
    else if (char === '"') quoted = !quoted
    else if (!quoted && char === delimiter) { row.push(field.trim()); field = '' }
    else if (!quoted && (char === '\n' || char === '\r')) {
      if (char === '\r' && text[i + 1] === '\n') i++
      row.push(field.trim()); field = ''
      if (row.some(Boolean)) rows.push(row)
      row = []
    } else field += char
  }
  row.push(field.trim())
  if (row.some(Boolean)) rows.push(row)
  return rows
}

function fromFields(fields: Record<string, string>): ImportedMoment {
  let start = timestampSeconds(fields.start || '')
  let end = timestampSeconds(fields.end || '')
  if ((start == null || end == null) && fields.timeframe) {
    const match = rangePattern.exec(fields.timeframe)
    if (match) { start = timestampSeconds(match[1]); end = timestampSeconds(match[2]) }
  }
  const title = (fields.title || '').trim()
  const description = (fields.description || '').trim()
  const issue = !title ? 'missing-title' : start == null || end == null ? 'missing-time'
    : end <= start ? 'invalid-time-range' : undefined
  return { title, description, start, end, selected: !issue, ...(issue ? { issue } : {}) }
}

function objectMoments(value: unknown): ImportedMoment[] {
  const root = value as Record<string, unknown>
  const rows = Array.isArray(value) ? value : Array.isArray(root?.clips) ? root.clips
    : Array.isArray(root?.moments) ? root.moments : Array.isArray(root?.items) ? root.items : []
  return rows.filter(item => item && typeof item === 'object').map(item => {
    const fields: Record<string, string> = {}
    for (const [key, raw] of Object.entries(item as Record<string, unknown>)) {
      const field = aliases[keyOf(key)]
      if (field && (typeof raw === 'string' || typeof raw === 'number')) fields[field] = String(raw)
    }
    return fromFields(fields)
  })
}

function labeledFields(block: string): Record<string, string> {
  const fields: Record<string, string> = {}
  let active: 'title' | 'description' | 'start' | 'end' | 'timeframe' | undefined
  for (const rawLine of block.split(/\r?\n/)) {
    const line = rawLine.replace(/[\*`]/g, '').replace(/^\s*(?:[-*+]\s+|>\s*)/, '').trim()
    if (!line || /^[-*_]{3,}$/.test(line)) continue
    const match = /^([^:=：]{1,32})\s*[:=：]\s*(.*)$/.exec(line)
    if (match) {
      active = aliases[keyOf(match[1])]
      if (active) fields[active] = match[2].trim()
      else active = undefined
      continue
    }
    if (active === 'description' && line) fields.description += `${fields.description ? '\n' : ''}${line}`
  }
  const range = rangePattern.exec(block)
  if (range && (!fields.start || !fields.end)) fields.timeframe = `${range[1]} - ${range[2]}`
  return fields
}

function textMoments(text: string): ImportedMoment[] {
  const normalized = text.replace(/\r\n?/g, '\n').trim()
  if (!normalized) return []
  const oneLine = lineMoments(normalized)
  if (oneLine) return oneLine
  const headings = [...normalized.matchAll(/^\s{0,3}#{1,6}\s*(?:clip|moment|segment|\u0645\u0642\u0637\u0639|\u0644\u0642\u0637\u0629)\s*#?\s*\d+[^\n]*$/gim)]
  let blocks: string[]
  if (headings.length) {
    blocks = headings.map((heading, index) => normalized.slice(heading.index!, headings[index + 1]?.index ?? normalized.length))
  } else {
    const yamlStarts = [...normalized.matchAll(/^\s*-\s*(?:title|name|cliptitle|headline|العنوان|عنوان)\s*[:：]/gim)]
    const tableLines = normalized.split('\n').filter(line => /^\s*\|/.test(line))
    if (tableLines.length >= 2) return tableMoments(tableLines.join('\n'))
    if (yamlStarts.length > 1) blocks = yamlStarts.map((heading, index) => normalized.slice(heading.index!, yamlStarts[index + 1]?.index ?? normalized.length))
    else blocks = normalized.split(/\n\s*\n+/).filter(Boolean)
    if (blocks.length === 1 && /(?:title|name|العنوان)\s*[:：]/i.test(normalized)) {
      blocks = normalized.split(/(?=^\s*(?:title|name|clip title|العنوان|اسم المقطع)\s*[:：])/gim).filter(Boolean)
    }
  }
  return blocks.map(labeledFields).filter(fields => Object.keys(fields).length).map(fromFields)
}

/** Plan 1: the simple list, one clip per line: "Title 1:23 - 2:45", "1:23-2:45 Title" or
 * "1:23 - 2:45 | Title | optional description". Used only when most lines carry a time range
 * and no line uses labeled fields (title:, start:, ...). */
function lineMoments(text: string): ImportedMoment[] | null {
  const lines = text.split('\n').map(line => line.trim()).filter(line => line && !/^[-*_]{3,}$/.test(line) && !/^\s*\|/.test(line))
  if (!lines.length) return null
  const labeled = lines.some(line => {
    const match = /^([^:=：]{1,32})\s*[:=：]/.exec(line.replace(/^\s*(?:[-*+]\s+|>\s*)/, '').replace(/[\*`]/g, ''))
    return !!match && !!aliases[keyOf(match[1])]
  })
  if (labeled || /^\s{0,3}#{1,6}\s/m.test(text)) return null
  const ranged = lines.filter(line => rangePattern.test(line))
  if (!ranged.length || ranged.length < Math.ceil(lines.length * 0.6)) return null
  return ranged.map((line, index) => {
    const match = rangePattern.exec(line)!
    const rest = `${line.slice(0, match.index)} ${line.slice(match.index + match[0].length)}`
      .replace(/^\s*(?:\d+[.)]\s+|[-*+•]\s+)/, '').trim()
    const cells = rest.split(/\s*[|\t]\s*|\s+[—–]\s+/)
      .map(cell => cell.replace(/^[\s:,;\-–—()[\]]+|[\s:,;\-–—()[\]]+$/g, '')).filter(Boolean)
    return fromFields({ title: cells[0] || `Clip ${index + 1}`, description: cells.slice(1).join(' '), timeframe: `${match[1]} - ${match[2]}` })
  })
}

function tableMoments(text: string): ImportedMoment[] {
  const rows = text.split('\n').map(line => line.trim().replace(/^\||\|$/g, '').split('|').map(cell => cell.trim()))
  const header = rows.shift()?.map(keyOf) ?? []
  const fields = header.map(name => aliases[name])
  return rows.filter(row => !row.every(cell => /^[-: ]*$/.test(cell))).map(row => {
    const value: Record<string, string> = {}
    row.forEach((cell, index) => { if (fields[index]) value[fields[index]!] = cell })
    if (!value.timeframe && (value.start || value.end)) value.timeframe = ''
    return fromFields(value)
  })
}

function delimitedMoments(text: string): ImportedMoment[] {
  const lines = text.split(/\r?\n/).filter(line => line.trim())
  const sample = lines.slice(0, 4).join('\n')
  const delimiter = (['\t', ';', '|', ','] as const).map(value => ({ value, count: (sample.match(new RegExp(value === '\t' ? '\\t' : `\\${value}`, 'g')) || []).length }))
    .sort((a, b) => b.count - a.count)[0]?.value ?? ','
  const rows = parseDelimited(text, delimiter)
  const header = rows.shift()?.map(keyOf) ?? []
  const fields = header.map(name => aliases[name])
  if (!fields.some(Boolean)) return textMoments(text)
  return rows.map(row => {
    const value: Record<string, string> = {}
    row.forEach((cell, index) => { if (fields[index]) value[fields[index]!] = cell })
    return fromFields(value)
  })
}

export function parseMomentList(text: string, fileName = ''): ImportedMoment[] {
  let trimmed = text.replace(/^\uFEFF/, '').trim()
  if (!trimmed) return []
  const extension = fileName.toLowerCase().split('.').pop()
  if (extension === 'html' || extension === 'htm') {
    text = text.replace(/<br\s*\/?\s*>/gi, '\n').replace(/<\/(?:p|div|li|h[1-6]|tr)>/gi, '\n').replace(/<[^>]*>/g, ' ')
      .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
  } else if (extension === 'rtf') {
    text = text.replace(/\\par\b/g, '\n').replace(/\\'[0-9a-f]{2}/gi, ' ').replace(/\\[a-z]+-?\d* ?/gi, '').replace(/[{}]/g, '')
  }
  trimmed = text.trim()
  if (extension === 'jsonl') {
    try { return validateDuplicates(text.split(/\r?\n/).filter(Boolean).flatMap(line => objectMoments(JSON.parse(line)))) }
    catch { return [] }
  }
  if (extension === 'json' || /^[\[{]/.test(trimmed)) {
    try { const result = objectMoments(JSON.parse(trimmed)); if (result.length) return validateDuplicates(result) } catch { /* Try text formats below. */ }
  }
  if (['csv', 'tsv'].includes(extension || '')) return validateDuplicates(delimitedMoments(trimmed))
  if (extension === 'md' || extension === 'markdown' || trimmed.includes('|')) return validateDuplicates(textMoments(trimmed))
  return validateDuplicates(textMoments(trimmed))
}

function validateDuplicates(rows: ImportedMoment[]) {
  const seen = new Set<string>()
  return rows.map(row => {
    if (row.start == null || row.end == null || row.issue) return row
    const key = `${row.start}:${row.end}`
    if (!seen.has(key)) { seen.add(key); return row }
    return { ...row, selected: false, issue: 'duplicate-time-range' }
  })
}
