// Clip type 6: "Commentary (floating cam)" after Stream, with a camera-only box editor.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const src = (...parts) => fs.readFileSync(path.join(__dirname, '..', 'src', ...parts), 'utf8')

test('the wizard offers Commentary right after Stream and treats it as a camera layout', () => {
  const wizard = src('features', 'studio', 'GenerateClipsEntry.tsx')
  const stream = wizard.indexOf("['stream', t('Stream')")
  const commentary = wizard.indexOf("['commentary', t('Commentary (floating cam)')")
  assert.ok(stream > 0 && commentary > stream)
  assert.match(wizard, /const cameraType = splitType \|\| clipType === 'commentary'/)
  assert.match(wizard, /<LayoutBoxEditor mode=\{splitType \? 'split' : 'camera'\}/)
  assert.match(wizard, /split=\{splitType \?/)
})

test('the camera-only editor hides the split controls and shows the floating result', () => {
  const editor = src('features', 'studio', 'LayoutBoxEditor.tsx')
  assert.match(editor, /\{mode === 'split' && <div className="lb-splits"/)
  assert.match(editor, /className="lb-float__cam"/)
  assert.match(src('features', 'studio', 'split-layout.css'), /border:3px solid #128DFF/)
})
