const { test } = require('node:test')
const assert = require('node:assert/strict')
const { loadTs } = require('./load-ts.cjs')
const { parseMomentList } = loadTs('../src/features/studio/momentImport.ts', {}, __dirname)

test('plan 1: one clip per line is understood (title + time on one line, description optional)', () => {
  const rows = parseMomentList(`Big crash 1:23 - 2:45
00:05:10-00:06:00 Funny chat moment
3. 1:00:00 - 1:01:30 | Boss fight | the final hit`)
  assert.equal(rows.length, 3)
  assert.deepEqual(JSON.parse(JSON.stringify(rows.map(r => [r.title, r.start, r.end, r.selected]))), [
    ['Big crash', 83, 165, true],
    ['Funny chat moment', 310, 360, true],
    ['Boss fight', 3600, 3690, true],
  ])
  assert.equal(rows[2].description, 'the final hit')
  assert.ok(rows.every(r => !r.issue))
})

test('plan 1: a line without a title gets a numbered name instead of an empty clip', () => {
  const rows = parseMomentList('0:10 - 0:40\n1:10 - 1:40')
  assert.deepEqual(JSON.parse(JSON.stringify(rows.map(r => r.title))), ['Clip 1', 'Clip 2'])
})

test('plan 1: labeled blocks are still parsed and no description is required', () => {
  const rows = parseMomentList('Title: One\nStart: 0:10\nEnd: 0:20\n\nTitle: Two\nStart: 0:30\nEnd: 0:50')
  assert.deepEqual(JSON.parse(JSON.stringify(rows.map(r => [r.title, r.start, r.end, r.selected]))), [['One', 10, 20, true], ['Two', 30, 50, true]])
})
