// Plan 4: clip count rule, Claude connectable, clip reasons on, stock footage key and Arabic HQ settings.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadTs } = require('./load-ts.cjs')

const src = (...parts) => fs.readFileSync(path.join(__dirname, '..', 'src', ...parts), 'utf8')

test('recommended clip count is about one per two minutes and at least two', () => {
  const source = loadTs(path.join(__dirname, '../src/features/studio/generationSource.ts'))
  assert.equal(source.recommendedClipCount(60), 1)
  assert.equal(source.recommendedClipCount(240), 2)
  assert.equal(source.recommendedClipCount(780), 7)
})

test('clip reasons are on by default', () => {
  const defaults = JSON.parse(src('analytics', 'flags.defaults.json'))
  assert.equal(defaults.clip_reasons, true)
})

test('Anthropic (Claude) is a connectable provider with Haiku as the cheap default', () => {
  const catalog = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'backend', 'presets', 'provider_presets.json'), 'utf8'))
  assert.equal(catalog.providers.anthropic.default_model, 'claude-haiku-5-5')
  assert.deepEqual(catalog.providers.anthropic.candidates.analysis, ['claude-haiku-5-5'])
  assert.match(src('features', 'settings', 'providers.ts'), /'anthropic'/)
  assert.match(src('features', 'settings', 'providerCatalogView.ts'), /'lmstudio', 'anthropic'/)
})

test('model trial defaults to the English sample', () => {
  assert.match(src('features', 'settings', 'modelSettingsApi.ts'), /language: opts\?\.language \|\| 'en'/)
})

test('settings offer the Pexels key and Arabic HQ; the wizard warns when stock footage has no key', () => {
  const page = src('pages', 'SettingsPage.tsx')
  assert.match(page, /<StockFootageSetting \/>/)
  assert.match(page, /<ArabicHQSetting \/>/)
  const wizard = src('features', 'studio', 'GenerateClipsEntry.tsx')
  assert.match(wizard, /stock && stockKey === false/)
  const en = JSON.parse(src('i18n', 'locales', 'en.json'))
  for (const key of ['Stock footage (Pexels)', 'Arabic HQ transcription', 'Stock footage needs your free Pexels key. Add it in Settings → Project defaults, then generate.']) {
    assert.equal(en[key], key)
  }
})

test('the clips board card shows why each clip was chosen', () => {
  const board = src('features', 'studio', 'ClipsBoard.tsx')
  assert.match(board, /useFlag\('clip_reasons'\)/)
  assert.match(board, /cl-card__reason/)
  assert.match(board, /export function clipEvidence/)
})

test('hook text: wizard panel for every clip, per-clip switch and an Edit hook button', () => {
  const wizard = src('features', 'studio', 'GenerateClipsEntry.tsx')
  assert.match(wizard, /<HookStylePanel enabled=\{hook\} onEnabled=\{setHook\}/)
  assert.match(wizard, /\.\.\.hookLook/)
  const panel = src('features', 'studio', 'HookStylePanel.tsx')
  for (const part of ['hook_design', 'hook_accent', 'hook_color', 'hook_plate', 'hook_scale', 'hook_y', 'hook_duration', 'hookPreview']) assert.match(panel, new RegExp(part))
  const board = src('features', 'studio', 'ClipsBoard.tsx')
  assert.match(board, /toggleHook\(group, event\.target\.checked\)/)
  assert.match(board, /editDraft\(group, 'hook'\)/)
  assert.match(src('features', 'studio', 'StudioEditor.tsx'), /openPanel !== 'hook'/)
  assert.match(src('features', 'studio', 'DraftSettingsPanel.tsx'), /studio-hook-settings/)
})
