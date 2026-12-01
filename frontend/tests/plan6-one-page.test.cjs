// Plan 6: one-page wizard, live style tiles on your own frame, clear messages.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const src = (...parts) => fs.readFileSync(path.join(__dirname, '..', 'src', ...parts), 'utf8')

test('the wizard has no step counter, no second review page and hides advanced options', () => {
  const wizard = src('features', 'studio', 'GenerateClipsEntry.tsx')
  assert.doesNotMatch(wizard, /Step \{\{step\}\} \/ 7|Review generation|setStep\(/)
  assert.match(wizard, /<details className="gc-advanced" open=\{advancedOpen\}/)
  assert.match(wizard, /useEffect\(\(\) => \{ if \(advancedReason\) setAdvancedOpen\(true\) \}/)
  assert.match(wizard, /<CreativeImport key=\{embedKey\} \{\.\.\.props\} initialSource=\{generation\}/)
  assert.match(wizard, /embedded=\{\{ blockReason: advancedReason, onStart: rememberLayout/)
})

test('the embedded Generate block has no page title and its button says why it is grey', () => {
  const page = src('features', 'studio', 'CreativeImport.tsx')
  assert.match(page, /\{!embedded && <><h1 className="ac-title">/)
  assert.match(page, /disabled=\{!!embedded\?\.blockReason\} title=\{embedded\?\.blockReason \|\| undefined\}/)
  assert.match(page, /embedded\?\.onStart\?\.\(\)\r?\n\s+const flowId/)
})

test('hook style tiles are drawn on the user\'s frame by the exporter renderer', () => {
  const panel = src('features', 'studio', 'HookStylePanel.tsx')
  assert.match(panel, /studioApi\.hookPreview!\(t\('Your hook'\), \{ \.\.\.value, hook_design: design/)
  assert.match(panel, /className="gc-hook__tile-frame" src=\{frame\}/)
})

test('Gaming and Stream explain different layouts', () => {
  const wizard = src('features', 'studio', 'GenerateClipsEntry.tsx')
  assert.match(wizard, /\(30 \/ 70\)/)
  assert.match(wizard, /\(50 \/ 50\)/)
})

test('the local transcription label is English at the API boundary', () => {
  const table = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'backend', 'core', 'english_messages.json'), 'utf8'))
  assert.equal(table['本地 small'], 'Local small')
  assert.equal(table['本地 large-v3-turbo'], 'Local large-v3-turbo')
})

test('the end of the wizard is format + quality; the platform picker and editing-style library are gone from it', () => {
  const wizard = src('features', 'studio', 'GenerateClipsEntry.tsx')
  assert.match(wizard, /vertical: \['tiktok', 'youtube_shorts'\],\s+landscape: \['original'\],\s+both: \['tiktok', 'youtube_shorts', 'original'\]/)
  assert.match(wizard, /platforms: \[\.\.\.FORMAT_PLATFORMS\[format\]\]/)
  assert.match(wizard, /export_quality: quality/)
  const page = src('features', 'studio', 'CreativeImport.tsx')
  assert.match(page, /!embedded && \(!remembered \|\| platformOpen\) && <PlatformPicker/)
  assert.match(page, /!embedded && !partsMode && templatesOn && platforms\.some\([^\n]*<TemplatePicker/)
  assert.match(page, /const templateFields = embedded \? \{ html_template: 'classic' as const \}/)
  assert.match(page, /!embedded && !partsMode && <ReadinessLine/)
})

test('Download all opens a per-clip format and quality dialog', () => {
  const board = src('features', 'studio', 'ClipsBoard.tsx')
  assert.match(board, /title=\{t\('Download clips'\)\}/)
  assert.match(board, /studioApi\.save\(projectId, \{ \.\.\.draft, export_quality: choice\.quality \}\)/)
  assert.match(board, /const LANDSCAPE_IDS = \['original', 'youtube_long', 'bilibili'\]/)
})
