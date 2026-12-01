const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadTs } = require('./load-ts.cjs')
const { parseMomentList } = loadTs('../src/features/studio/momentImport.ts', {}, __dirname)

const sample = `# Clip inventory

### Clip 1
- **Title:** SPEED AT 90% AFTER 47 HOURS STRAIGHT! 😱 #IShowSpeed #GTA6
- **Timeframe:** \`00:00:17\` - \`00:02:10\`
- **Description:** IShowSpeed enters the final stretch after streaming for 47 hours. #GamingMoments

---

### Clip 2
- **Title:** SPEED LEARNS COFFEE CAN EXPIRE AFTER 48 HOURS! ☕🤣
- **Timeframe:** \`00:03:42\` - \`00:04:30\`
- **Description:** Speed debates cold coffee while playing. #FunnyGaming
`

test('parses the uploaded Markdown clip-list shape with exact copy and timestamps', () => {
  const rows = parseMomentList(sample, 'clip-list.md')
  assert.equal(rows.length, 2)
  assert.deepEqual([rows[0].title, rows[0].start, rows[0].end, rows[0].description, rows[0].selected], [
    'SPEED AT 90% AFTER 47 HOURS STRAIGHT! 😱 #IShowSpeed #GTA6', 17, 130,
    'IShowSpeed enters the final stretch after streaming for 47 hours. #GamingMoments', true,
  ])
  assert.deepEqual([rows[1].start, rows[1].end], [222, 270])
})

test('parses all 12 entries from the user supplied Markdown file with exact metadata', () => {
  const source = fs.readFileSync(path.join(__dirname, 'fixtures/ishowspeed_gta_6_viral_clips_list.md'), 'utf8')
  const rows = parseMomentList(source, 'ishowspeed_gta_6_viral_clips_list.md')
  assert.equal(rows.length, 12)
  assert.ok(rows.every(row => row.selected && row.title && row.description && row.start != null && row.end != null && row.end > row.start))
  assert.equal(rows[0].title, 'SPEED AT 90% AFTER 47 HOURS STRAIGHT! 😱 #IShowSpeed #GTA6 #GTA6Gameplay #StreamHighlights #Shorts')
  assert.equal(rows[0].start, 17)
  assert.equal(rows[0].end, 130)
})

test('accepts JSON, CSV, and plain pasted labeled text', () => {
  assert.equal(parseMomentList(JSON.stringify({ clips: [{ name: 'Exact title', start: '01:02', end: '02:03', desc: 'Exact body' }] }), 'clips.json')[0].start, 62)
  assert.equal(parseMomentList('title,start,end,description\n"Quoted, title",00:00:02,00:00:05,"Body, with comma"', 'clips.csv')[0].title, 'Quoted, title')
  const pasted = parseMomentList('Title: Pasted title\nTime: 00:01:00 to 00:01:30\nDescription: Pasted description')
  assert.deepEqual([pasted[0].start, pasted[0].end, pasted[0].description, pasted[0].selected], [60, 90, 'Pasted description', true])
})

test('marks incomplete and duplicate rows unchecked so the user can repair them', () => {
  const rows = parseMomentList(`### Clip 1\nTitle: One\nTimeframe: 00:00:01 - 00:00:05\nDescription: First\n\n### Clip 2\nTitle: Two\nTimeframe: 00:00:01 - 00:00:05\nDescription: Second\n\n### Clip 3\nTitle: Three\nTimeframe: missing\nDescription: Third`)
  assert.equal(JSON.stringify(rows.map(row => [row.selected, row.issue])), JSON.stringify([[true, undefined], [false, 'duplicate-time-range'], [false, 'missing-time']]))
})
