// Plan 5: live remaining time, audio clean-up controls, light preview proxy.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadTs } = require('./load-ts.cjs')

const src = (...parts) => fs.readFileSync(path.join(__dirname, '..', 'src', ...parts), 'utf8')
const eta = () => loadTs(path.join(__dirname, '../src/features/studio/etaModel.ts'))

test('live remaining time follows the measured speed and blends with history early on', () => {
  const { liveRemainingSec } = eta()
  assert.equal(liveRemainingSec(50, 120), 120)
  assert.equal(liveRemainingSec(2, 120, 300), 300)
  assert.equal(liveRemainingSec(40, 10, 300), 300)
  assert.equal(liveRemainingSec(100, 500, 300), 0)
  // 10 %: weight .25 on live (900 s) and .75 on the 300 s prior
  assert.equal(liveRemainingSec(10, 100, 300), 450)
  assert.equal(liveRemainingSec(80, 400), 100)
})

test('remaining minutes: under a minute is null, unknown is undefined', () => {
  const { remainingMinutes } = eta()
  assert.equal(remainingMinutes(30), null)
  assert.equal(remainingMinutes(61), 2)
  assert.equal(remainingMinutes(undefined), undefined)
  assert.equal(remainingMinutes(-1), undefined)
})

test('render progress uses the whole batch speed for the remaining time', () => {
  const { studioRunProgress, renderRemainingSec } = loadTs(path.join(__dirname, '../src/features/studio/studioProgress.ts'))
  const now = Date.parse('2026-11-30T12:00:00Z')
  const at = sec => new Date(now - sec * 1000).toISOString()
  const jobs = [
    { status: 'completed', percent: 100, created_at: at(120) },
    { status: 'running', percent: 50, created_at: at(120) },
    { status: 'queued', percent: 0, created_at: at(120) },
    { status: 'queued', percent: 0, created_at: at(120) },
    { status: 'completed', percent: 100, created_at: at(9000) }, // an older wave is ignored
  ]
  // 37.5 % of this wave in 120 s -> 200 s left
  assert.equal(renderRemainingSec(jobs, now), 200)
  assert.equal(renderRemainingSec(jobs.map(job => ({ ...job, status: 'completed' })), now), null)
  const view = studioRunProgress({ analysis: { status: 'completed' }, generation: { created_at: at(300) }, jobs }, now)
  assert.equal(view.remainingSec, 200)
  assert.equal(view.etaMin, 4)
})

test('editor, settings and results show the plan 5 controls and text', () => {
  const editor = src('features', 'studio', 'StudioEditor.tsx')
  assert.match(editor, /audio_denoise/)
  assert.match(editor, /game_music/)
  assert.match(editor, /state\.recommended\) void preparePreview\(\)/)
  assert.match(src('pages', 'SettingsPage.tsx'), /<AudioCleanupSetting \/>/)
  assert.match(src('features', 'studio', 'StudioResults.tsx'), /remainingText\(progress\.remainingSec\)/)
  const en = JSON.parse(src('i18n', 'locales', 'en.json'))
  for (const key of ['Noise removal', 'Game music', 'About {{minutes}} min left', 'Audio clean-up',
    'DeepFilterNet3 is not installed, so the built-in noise filter was used.']) assert.equal(en[key], key)
})
