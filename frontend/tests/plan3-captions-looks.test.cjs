// Plan 3: caption style for every clip type, colour looks, and real image stickers.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadTs } = require('./load-ts.cjs')
const studio = p => path.join(__dirname, '../src/features/studio', p)
const looks = loadTs(studio('looks.ts'))

test('the four ready-made looks exist and every look has a live preview filter except Original', () => {
  assert.deepEqual(Array.from(looks.READY_LOOKS), ['original', 'cinematic', 'gaming', 'warm', 'clean'])
  for (const look of looks.ALL_LOOKS) assert.equal(!!looks.lookCss(look), look !== 'original', look)
  assert.equal(looks.isLook('cinematic'), true)
  assert.equal(looks.isLook('sepia'), false)
})

test('frontend looks match the exporter look list (publish_export.LOOKS)', () => {
  const source = fs.readFileSync(path.join(__dirname, '../../backend/services/publish_export.py'), 'utf8')
  const list = source.match(/^LOOKS = \(([^)]*)\)/m)[1].match(/'([a-z]+)'/g).map(item => item.slice(1, -1))
  assert.deepEqual(list, Array.from(looks.ALL_LOOKS))
})

test('usesCustomCaptions mirrors render._uses_custom_captions', () => {
  const base = { clip_type: 'default', caption_font: 'burbank', caption_mode: 'karaoke', highlight_color: '#FFD700' }
  assert.equal(looks.usesCustomCaptions(null), false)
  assert.equal(looks.usesCustomCaptions(base), false)
  assert.equal(looks.usesCustomCaptions({ ...base, caption_style_configured: true }), true)
  assert.equal(looks.usesCustomCaptions({ ...base, clip_type: 'stream' }), true)
  assert.equal(looks.usesCustomCaptions({ ...base, highlight_color: '#00e5ff' }), true)
  assert.equal(looks.usesCustomCaptions({ ...base, caption_position: [.5, .5] }), true)
})

test('editor no longer hides caption style or colour grade for template clips', () => {
  const editor = fs.readFileSync(studio('StudioEditor.tsx'), 'utf8')
  const panels = fs.readFileSync(studio('editor/EdPanels.tsx'), 'utf8')
  assert.doesNotMatch(editor, /draft\.packaging \? <p className="ed-note">\{t\('This clip uses a packaging template/)
  assert.doesNotMatch(editor, /const positionedCaptions = !draft\.packaging/)
  assert.doesNotMatch(editor, /const grade = draft\.packaging \? undefined/)
  assert.doesNotMatch(panels, /\{!draft\.packaging && <>\s*<p className="ed-h">\{t\('Color grade'\)\}/)
})

test('a built-in sticker becomes an image media layer, not a text glyph', () => {
  const stickers = loadTs(studio('stickerImages.ts'), { './studioMedia': { mediaApi: {} } })
  assert.equal(stickers.stickerFileName('Gaming community'), 'sticker-gaming-community.png')
  const layer = stickers.stickerLayer({ id: 'a'.repeat(32) }, 1, 10)
  assert.equal(layer.role, 'sticker')
  assert.equal(layer.asset_id, 'a'.repeat(32))
  assert.equal(layer.start, 1)
  assert.ok(layer.duration > 0 && layer.duration <= 2.5)
  assert.deepEqual([layer.sticker_x, layer.sticker_y], [.5, .3])
  assert.equal(stickers.stickerLayer({ id: 'b'.repeat(32) }, 0, .01), null)
})

test('wizard sends caption size and look with the generation options', () => {
  const wizard = fs.readFileSync(studio('GenerateClipsEntry.tsx'), 'utf8')
  assert.match(wizard, /caption_size: captionSize, color_look: colorLook/)
})
