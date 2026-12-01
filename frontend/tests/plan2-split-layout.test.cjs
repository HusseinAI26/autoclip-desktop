// Plan 2: camera/gameplay split — the same numbers as the exporter, and the step-7 box editor.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const React = require('react')
const { act } = React
const { loadTs } = require('./load-ts.cjs')
const h = React.createElement
const split = loadTs(path.join(__dirname, '../src/features/studio/splitLayout.ts'))
const near = (a, b, eps = 1e-6) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < eps, `${a} vs ${b}`))

test('split heights are exact 50/50, 40/60 and 30/70 of 1920', () => {
  assert.deepEqual(Array.from(split.splitHeights(1920, .5)), [960, 960])
  assert.deepEqual(Array.from(split.splitHeights(1920, .4)), [768, 1152])
  assert.deepEqual(Array.from(split.splitHeights(1920, .3)), [576, 1344])
})

test('camera fills its part (cover crop) and gameplay leaves the camera out — same as clip_layout.py', () => {
  const camera = [0, .426, .203, .222]
  const cam = split.coverRect(camera, [1920, 1080], [1080, 960])
  assert.ok(Math.abs(cam[2] * 1920 / (cam[3] * 1080) - 1080 / 960) < 1e-9)
  assert.ok(cam[0] >= 0 && cam[0] + cam[2] <= .203 + 1e-9)
  for (const share of [.5, .4, .3]) {
    const [, gameH] = split.splitHeights(1920, share)
    const game = split.gameplayRect(camera, [1920, 1080], [1080, gameH])
    assert.ok(game[0] >= .203 - 1e-9, `gameplay starts right of the camera at ${share}`)
    assert.ok(Math.abs(game[2] * 1920 / (game[3] * 1080) - 1080 / gameH) < 1e-9)
    assert.equal(split.splitPlan(camera, null, share, [1920, 1080]).hideCamera, false)
  }
  // Python: gameplay_rect((0,.426,.203,.222),(1920,1080),(1080,960)) == (0.203, 0, 0.6328125, 1)
  near(Array.from(split.gameplayRect(camera, [1920, 1080], [1080, 960])), [.203, 0, .6328125, 1])
})

test('showRect places the chosen source rectangle over the whole part', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(split.showRect([.25, .5, .5, .25]))), {
    position: 'absolute', maxWidth: 'none', maxHeight: 'none', width: '200%', height: '400%', left: '-50%', top: '-200%' })
})

function props(node) { return node[Object.keys(node).find(key => key.startsWith('__reactProps'))] }
function button(host, label) { return [...host.querySelectorAll('button')].find(node => node.textContent === label) }

async function mount(api) {
  const { Window } = require('happy-dom')
  const window = new Window({ url: 'http://localhost/' })
  const saved = {}
  for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT']) saved[key] = Object.getOwnPropertyDescriptor(globalThis, key)
  for (const [key, value] of Object.entries({ window, document: window.document, navigator: window.navigator, HTMLElement: window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  const forwarded = []
  const Entry = loadTs(path.join(__dirname, '../src/features/studio/GenerateClipsEntry.tsx'), {
    'react-i18next': { useTranslation() {} },
    '../../i18n': { t: (key, values) => key.replace(/{{(\w+)}}/g, (_, k) => String(values?.[k])) },
    '../../ui': { Dialog: ({ open, title, children }) => open ? h('div', { role: 'dialog' }, title, children) : null },
    './CreativeImport': { default: p => { forwarded.push(p); return h('div', null, 'Existing options') }, __esModule: true },
    './api': { studioApi: { captionFonts: async () => [], captionPreview: async () => { throw new Error('off') }, ...api }, errorText: e => e.message },
    './generate-clips.css': {},
  }).default
  const { createRoot } = require('react-dom/client')
  const host = window.document.createElement('div')
  window.document.body.append(host)
  const root = createRoot(host)
  await act(async () => root.render(h(Entry, { onImported: async () => {} })))
  return { host, forwarded, async close() {
    await act(async () => root.unmount())
    window.close()
    for (const [key, descriptor] of Object.entries(saved)) { if (!descriptor) delete globalThis[key]; else Object.defineProperty(globalThis, key, descriptor) }
  } }
}

async function toStep7(view, typeIndex) {
  await act(async () => button(view.host, 'Generate clips').click())
  await act(async () => button(view.host, 'UPLOAD FILE').click())
  const file = new File(['v'], 'Speed GTA 12-03.mp4')
  await act(async () => props(view.host.querySelector('input[type=file]')).onChange({ target: { files: [file] } }))
  await act(async () => button(view.host, 'Preview video').click())
  // Plan 6: one page — the clip type and the box editor are on the same page.
  await act(async () => view.host.querySelector(`.gc-layouts button:nth-child(${typeIndex})`).click())
  assert.ok(view.host.querySelector('[aria-label="Camera box"]'))
}

const META = { title: 'Speed', duration: 780, width: 1920, height: 1080, inspect_token: 'a'.repeat(32), layout_key: 'file:speed gta' }

test('step 7 shows the detected camera box on a real frame; the chosen split and box are sent and remembered', async () => {
  const detects = [], saves = []
  const view = await mount({
    inspectFile: async () => META,
    layoutDetect: async body => { detects.push(body); return { frame: 'data:image/jpeg;base64,AAAA', frame_time: 24, detected: [0, .425, .2, .228], method: 'fixed_edges', remembered: null, key: body.key } },
    saveLayoutMemory: async body => { saves.push(body); return { key: body.key, layout: body } },
  })
  try {
    await toStep7(view, 5)
    assert.equal(detects.length, 1)
    assert.deepEqual(JSON.parse(JSON.stringify(detects[0])), { token: 'a'.repeat(32), duration: 780, key: 'file:speed gta' })
    const box = () => view.host.querySelector('[aria-label="Camera box"]')
    assert.equal(box().getAttribute('data-box'), '0.000,0.425,0.200,0.228')
    assert.match(view.host.textContent, /Camera found automatically/)
    assert.equal(view.host.querySelector('.lb-stage img').getAttribute('src'), 'data:image/jpeg;base64,AAAA')
    await act(async () => button(view.host, '30 / 70').click())
    assert.equal(button(view.host, '30 / 70').getAttribute('aria-pressed'), 'true')
    assert.equal(view.host.querySelector('.lb-picture').getAttribute('data-share'), '0.300')
    // keyboard nudge moves the box like a drag
    await act(async () => props(box()).onKeyDown({ key: 'ArrowRight', preventDefault() {}, shiftKey: false }))
    await act(async () => view.forwarded.at(-1).embedded.onStart())
    const sent = view.forwarded.at(-1).initialSource.generationOptions
    assert.equal(sent.clip_type, 'stream')
    assert.equal(sent.stream_camera_share, .3)
    near(Array.from(sent.stream_camera_region), [.005, .425, .2, .228])
    assert.equal(sent.layout_key, 'file:speed gta')
    assert.equal(saves.length, 1)
    assert.equal(saves[0].share, .3)
    near(Array.from(saves[0].camera), [.005, .425, .2, .228])
  } finally { await view.close() }
})

test('a remembered channel layout wins over detection, also for Gaming', async () => {
  const view = await mount({
    inspectFile: async () => META,
    layoutDetect: async body => ({ frame: 'data:image/jpeg;base64,BBBB', frame_time: 1, detected: [0, .4, .2, .2], method: 'fixed_edges',
      remembered: { camera: [.7, .05, .28, .3], gameplay: null, share: .4, clip_type: 'gaming' }, key: body.key }),
    saveLayoutMemory: async body => ({ key: body.key, layout: body }),
  })
  try {
    await toStep7(view, 4)
    assert.equal(view.host.querySelector('[aria-label="Camera box"]').getAttribute('data-box'), '0.700,0.050,0.280,0.300')
    assert.equal(button(view.host, '40 / 60').getAttribute('aria-pressed'), 'true')
    assert.match(view.host.textContent, /layout you saved for this channel/)
    await act(async () => view.forwarded.at(-1).embedded.onStart())
    const sent = view.forwarded.at(-1).initialSource.generationOptions
    assert.equal(sent.clip_type, 'gaming')
    near(Array.from(sent.stream_camera_region), [.7, .05, .28, .3])
    assert.equal(sent.stream_camera_share, .4)
  } finally { await view.close() }
})

test('without a camera found, the box the user saw is the box that is sent', async () => {
  const view = await mount({
    inspectFile: async () => META,
    layoutDetect: async body => ({ frame: 'data:image/jpeg;base64,CCCC', frame_time: 1, detected: null, method: null, remembered: null, key: body.key }),
    saveLayoutMemory: async body => ({ key: body.key, layout: body }),
  })
  try {
    await toStep7(view, 5)
    assert.match(view.host.textContent, /No camera found/)
    await act(async () => view.forwarded.at(-1).embedded.onStart())
    near(Array.from(view.forwarded.at(-1).initialSource.generationOptions.stream_camera_region), Array.from(split.FALLBACK_CAMERA))
  } finally { await view.close() }
})
