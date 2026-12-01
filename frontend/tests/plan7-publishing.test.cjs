// Plan 7: originality badge + checklist, "Not for me" and kept choices, learning shown in Settings.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const src = (...parts) => fs.readFileSync(path.join(__dirname, '..', 'src', ...parts), 'utf8')

test('clip cards show the originality check and the details list the reasons with the rules', () => {
  const board = src('features', 'studio', 'ClipsBoard.tsx')
  assert.match(board, /studioApi\.originality\(projectId\)/)
  assert.match(board, /cl-card__orig cl-card__orig--\$\{report\.level\}/)
  assert.match(board, /report\.rules\.youtube/)
  assert.match(board, /report\.rules\.meta/)
})

test('"Not for me" hides the clip and records it; downloads count as kept', () => {
  const board = src('features', 'studio', 'ClipsBoard.tsx')
  assert.match(board, /const notForMe = \(group: ClipGroup\) => \{\s+feedback\(group, 'removed'\)/)
  assert.match(board, /markKept\(group\)\s+void deliver/)
  assert.match(board, /await deliver\(projectId, state\.jobId\); markKept\(group\)/)
  assert.match(src('pages', 'SettingsPage.tsx'), /<ClipPreferencesSetting \/>/)
})
