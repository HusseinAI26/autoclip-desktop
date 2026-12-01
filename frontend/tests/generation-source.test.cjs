const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const React = require('react')
const { act } = React
const { loadTs } = require('./load-ts.cjs')
const source = loadTs(path.join(__dirname, '../src/features/studio/generationSource.ts'))
const h = React.createElement

test('preview count is a recommendation with no 25 clip or duration cap', () => {
  assert.equal(source.recommendedClipCount(8), 1)
  assert.equal(source.recommendedClipCount(480), 4)
  assert.equal(source.recommendedClipCount(240), 2)
  assert.equal(source.recommendedClipCount(780), 7)
  assert.equal(source.recommendedClipCount(18000), 100)
  assert.equal(source.recommendedClipCount(null), null)
  assert.equal(source.sourceDuration(90001), '1500:01')
  assert.equal(source.sourceDuration(Infinity), null)
  for (const url of ['https://twitch.tv/videos/123', 'https://kick.com/a/videos/b', 'https://youtu.be/test']) assert.equal(source.validVideoUrl(url), true)
  for (const url of ['http://kick.com/a', 'https://kick.com.evil/a', 'https://x:y@kick.com/a']) assert.equal(source.validVideoUrl(url), false)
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
    './api': { studioApi: { captionFonts: async () => [{ id: 'anton', label: 'Anton', available: true, family: 'Anton' }],
      captionPreview: async () => { throw new Error('Preview disabled in navigation harness') }, ...api }, errorText: e => e.message },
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

// Plan 6: the wizard is one page. After "Preview video" every setting is on the same page, the
// platform/Generate block (CreativeImport, embedded) gets the live generation options, and any
// problem is the embedded block's reason (which also opens Advanced options).
const last = view => view.forwarded.at(-1)
const reason = view => last(view).embedded.blockReason
const labelInput = (host, text, selector = 'input') => [...host.querySelectorAll('label')].find(node => node.textContent.includes(text))?.querySelector(selector)
const advanced = host => host.querySelector('.gc-advanced')
const windowStart = host => advanced(host).querySelector('.gc-timing input[type=range]')

test('one page: preview reads metadata once, every setting reaches Generate without production', async () => {
  const calls = []
  const view = await mount({ inspectUrl: async body => { calls.push(body); return { title: 'Real metadata', duration: 480 } } })
  try {
    await act(async () => button(view.host, 'Generate clips').click())
    assert.match(view.host.textContent, /Pick a video/)
    await act(async () => props(view.host.querySelector('input')).onChange({ target: { value: 'https://twitch.tv/videos/123' } }))
    await act(async () => { const box = view.host.querySelector('.gc-rights input'); if (box && !box.checked) box.click() })
    assert.equal(calls.length, 0)
    assert.equal(view.forwarded.length, 0)
    await act(async () => button(view.host, 'Preview video').click())
    assert.equal(calls.length, 1)
    assert.match(view.host.textContent, /Real metadata/)
    assert.match(view.host.textContent, /Duration: 8:00/)
    assert.match(view.host.textContent, /4 recommended clips/)
    assert.doesNotMatch(view.host.textContent, /Step \d/)
    // Everything on one page; advanced options closed until needed.
    for (const part of ['CLIP TYPE', 'CAPTION STYLE', 'Hook text on the video', 'Advanced options', 'Format and quality']) assert.match(view.host.textContent, new RegExp(part))
    assert.equal(advanced(view.host).open, false)
    assert.equal(reason(view), '')
    assert.equal(last(view).initialSource.url, 'https://twitch.tv/videos/123')
    await act(async () => button(view.host, 'Change video').click())
    assert.equal(view.host.querySelector('input').value, 'https://twitch.tv/videos/123')
    await act(async () => button(view.host, 'Preview video').click())
    assert.equal(calls.length, 2)
    const choice = () => view.host.querySelector('.gc-layouts button:nth-child(4)')
    await act(async () => choice().click())
    await act(async () => view.host.querySelector('.gc-parts input').click())
    const duration = () => labelInput(advanced(view.host), 'Part duration')
    assert.equal(duration().value, '60')
    await act(async () => props(duration()).onChange({ target: { value: '0' } }))
    assert.match(reason(view), /part duration|Each part/)
    assert.equal(advanced(view.host).open, true)
    await act(async () => props(duration()).onChange({ target: { value: '35.5' } }))
    assert.equal(reason(view), '')
    await act(async () => props(windowStart(view.host)).onChange({ target: { value: '60' } }))
    await act(async () => button(view.host, 'Split').click())
    await act(async () => button(view.host, 'Merge with next').click())
    await act(async () => button(view.host, 'Split').click())
    const sent = last(view).initialSource.generationOptions
    assert.deepEqual([sent.clip_type, sent.parts_mode, sent.part_duration], ['gaming', true, 35.5])
    assert.equal(last(view).initialSource.sourceWindow.start, 60)
    assert.equal(sent.part_boundaries[0], 77.75)
    const stream = () => view.host.querySelector('.gc-layouts button:nth-child(5)')
    await act(async () => stream().click())
    const gameplay = [...view.host.querySelectorAll('details')].find(panel => panel.querySelector('summary')?.textContent === 'Manual gameplay crop (%)')
    const fields = [...gameplay.querySelectorAll('input')]
    await act(async () => props(fields[0]).onChange({ target: { value: '5' } }))
    assert.match(reason(view), /crop/)
    for (const [index, value] of ['5', '5', '65', '90'].entries()) {
      await act(async () => props(fields[index]).onChange({ target: { value } }))
    }
    assert.equal(reason(view), '')
    await act(async () => props(view.host.querySelector('.gc-stream-share input')).onChange({ target: { value: '50' } }))
    await act(async () => props(view.host.querySelector('[aria-label="Caption position"]')).onKeyDown({ key: 'ArrowUp', preventDefault() {} }))
    await act(async () => button(view.host, 'Word Pop').click())
    await act(async () => view.host.querySelector('[aria-label="Green"]').click())
    const streamOptions = last(view).initialSource.generationOptions
    assert.equal(streamOptions.clip_type, 'stream')
    assert.equal(streamOptions.stream_camera_share, .5)
    assert.deepEqual(Array.from(streamOptions.stream_gameplay_region), [.05, .05, .65, .9])
    assert.equal(streamOptions.parts_mode, true)
    assert.equal(streamOptions.caption_style_configured, true)
    assert.equal(streamOptions.caption_mode, 'word_pop')
    assert.equal(streamOptions.highlight_color, '#32CD32')
    assert.deepEqual(Array.from(streamOptions.caption_position), [.5, .74])
    assert.equal(last(view).initialSource.metadata.duration, 480)
  } finally { await view.close() }
})

test('closing during a probe discards its stale response and permits a new file preview', async () => {
  let resolve
  const read = new Promise(done => { resolve = done })
  let selected, probeSignal
  const view = await mount({ inspectUrl: (_, signal) => { probeSignal = signal; return read }, inspectFile: async file => { selected = file; return { title: 'Local MKV', duration: 10 } } })
  try {
    await act(async () => button(view.host, 'Generate clips').click())
    await act(async () => props(view.host.querySelector('input')).onChange({ target: { value: 'https://kick.com/a/videos/b' } }))
    await act(async () => { const box = view.host.querySelector('.gc-rights input'); if (box && !box.checked) box.click() })
    await act(async () => { button(view.host, 'Preview video').click() })
    await act(async () => view.host.querySelector('.gc-close').click())
    assert.equal(probeSignal.aborted, true)
    await act(async () => resolve({ title: 'Stale', duration: 480 }))
    await act(async () => button(view.host, 'Generate clips').click())
    assert.doesNotMatch(view.host.textContent, /Stale/)
    await act(async () => button(view.host, 'UPLOAD FILE').click())
    const file = new File(['test video'], 'recording.mkv')
    await act(async () => props(view.host.querySelector('input[type=file]')).onChange({ target: { files: [file] } }))
    await act(async () => button(view.host, 'Preview video').click())
    assert.equal(selected, file)
    assert.match(view.host.textContent, /Local MKV/)
    assert.match(view.host.querySelector('video').src, /^blob:/)
    assert.equal(last(view).initialSource.file, file)
  } finally { await view.close() }
})

test('bad URLs stay on source, failed probes can retry and broken images have a fallback', async () => {
  let count = 0
  const view = await mount({ inspectUrl: async () => {
    count += 1
    if (count === 1) throw new Error('Source unavailable')
    return { title: 'Recovered', duration: 180, thumbnail: 'https://example.invalid/image.jpg' }
  } })
  try {
    await act(async () => button(view.host, 'Generate clips').click())
    await act(async () => props(view.host.querySelector('input')).onChange({ target: { value: 'https://kick.com.evil/a' } }))
    await act(async () => { const box = view.host.querySelector('.gc-rights input'); if (box && !box.checked) box.click() })
    await act(async () => button(view.host, 'Preview video').click())
    assert.equal(count, 0)
    assert.match(view.host.querySelector('[role=alert]').textContent, /supported HTTPS/)
    await act(async () => props(view.host.querySelector('input')).onChange({ target: { value: 'https://youtu.be/example' } }))
    await act(async () => { const box = view.host.querySelector('.gc-rights input'); if (box && !box.checked) box.click() })
    await act(async () => button(view.host, 'Preview video').click())
    assert.match(view.host.querySelector('[role=alert]').textContent, /Source unavailable/)
    assert.equal(view.forwarded.length, 0)
    await act(async () => button(view.host, 'Retry preview').click())
    await act(async () => props(view.host.querySelector('.gc-source-card img')).onError())
    assert.match(view.host.textContent, /Preview image unavailable/)
    assert.equal(last(view).initialSource.metadata.title, 'Recovered')
  } finally { await view.close() }
})

test('manual moments preserve source time and reserve only remaining automatic slots', async () => {
  const view = await mount({ inspectUrl: async () => ({ title: 'Window source', duration: 1200 }) })
  try {
    await act(async () => button(view.host, 'Generate clips').click())
    await act(async () => props(view.host.querySelector('input')).onChange({ target: { value: 'https://youtu.be/example' } }))
    await act(async () => { const box = view.host.querySelector('.gc-rights input'); if (box && !box.checked) box.click() })
    await act(async () => button(view.host, 'Preview video').click())
    await act(async () => props(windowStart(view.host)).onChange({ target: { value: '600' } }))
    await act(async () => props(advanced(view.host).querySelector('input[type=number]')).onChange({ target: { valueAsNumber: 10 } }))
    for (let index = 0; index < 6; index++) {
      await act(async () => button(view.host, 'Add manual clip').click())
    }
    // Plan 1: "Only my clips" is on by default (no automatic clips); turn it off to mix in automatic ones.
    assert.match(view.host.textContent, /MANUAL 6.*AUTO 0/)
    await act(async () => view.host.querySelector('.gc-manual-only input').click())
    assert.match(view.host.textContent, /MANUAL 6.*AUTO 4/)
    const first = view.host.querySelector('.gc-time-row input[placeholder="HH:MM:SS"]')
    await act(async () => props(first).onChange({ target: { value: 'not-a-time' } }))
    assert.match(reason(view), /Clip 1/)
    await act(async () => props(first).onChange({ target: { value: '00:09:59' } }))
    assert.match(reason(view), /outside/)
    await act(async () => props(first).onChange({ target: { value: '00:10:00' } }))
    await act(async () => button(view.host, 'Remove').click())
    assert.match(view.host.textContent, /MANUAL 5.*AUTO 5/)
    await act(async () => button(view.host, 'Add manual clip').click())
    await act(async () => labelInput(view.host, 'Cut silence').click())
    await act(async () => labelInput(view.host, 'Captions on the video').click())
    await act(async () => labelInput(view.host, 'Social banner').click())
    assert.match(reason(view), /social handle/)
    const handle = view.host.querySelector('.gc-handle input')
    await act(async () => props(handle).onChange({ target: { value: '@creator' } }))
    await act(async () => view.host.querySelectorAll('input[name=generation-title-style]')[1].click())
    assert.equal(reason(view), '')
    const { sourceWindow, generationOptions } = last(view).initialSource
    assert.equal(generationOptions.processing_configured, true)
    assert.equal(generationOptions.cut_silence, true)
    assert.equal(generationOptions.captions, false)
    assert.equal(generationOptions.social_handle, '@creator')
    assert.equal(generationOptions.title_style, 'descriptive')
    assert.equal(sourceWindow.start, 600)
    assert.equal(generationOptions.clip_count, 10)
    assert.equal(generationOptions.manual_clips.length, 6)
    assert.equal(generationOptions.manual_clips.at(-1).start, 600)
  } finally { await view.close() }
})

test('uploaded clip list detects exact copy, allows review, and forwards only checked clips', async () => {
  const view = await mount({ inspectUrl: async () => ({ title: 'Speed stream', duration: 600 }) })
  const sample = `### Clip 1
- **Title:** SPEED AT 90% AFTER 47 HOURS! #GTA6
- **Timeframe:** \`00:00:17\` - \`00:02:10\`
- **Description:** Speed enters the final stretch. #GamingMoments

### Clip 2
- **Title:** COFFEE EXPIRES AFTER 48 HOURS?
- **Timeframe:** \`00:03:42\` - \`00:04:30\`
- **Description:** Speed debates cold coffee with chat. #FunnyGaming
`
  try {
    await act(async () => button(view.host, 'Generate clips').click())
    await act(async () => props(view.host.querySelector('input[type="url"]')).onChange({ target: { value: 'https://youtu.be/example' } }))
    await act(async () => { const box = view.host.querySelector('.gc-rights input'); if (box && !box.checked) box.click() })
    await act(async () => button(view.host, 'Preview video').click())
    const fileInput = view.host.querySelector('.gc-moment-import input[type="file"]')
    Object.defineProperty(fileInput, 'files', { configurable: true, value: [{ name: 'clips.md', size: sample.length, text: async () => sample }] })
    await act(async () => props(fileInput).onChange({ currentTarget: fileInput }))
    assert.match(view.host.textContent, /Detected 2 clips/)
    assert.equal(view.host.querySelectorAll('.gc-moment-row').length, 2)
    assert.equal(view.host.querySelectorAll('.gc-moment-row input[type="checkbox"]:checked').length, 2)
    const title = view.host.querySelector('.gc-moment-row input[type="text"]')
    await act(async () => props(title).onChange({ target: { value: 'Edited exact title' } }))
    const description = view.host.querySelector('.gc-moment-description textarea')
    await act(async () => props(description).onChange({ target: { value: 'Edited exact description' } }))
    const checks = view.host.querySelectorAll('.gc-moment-row input[type="checkbox"]')
    await act(async () => props(checks[1]).onChange({ target: { checked: false } }))
    assert.match(view.host.textContent, /MANUAL 1.*AUTO 0/)
    const { generationOptions } = last(view).initialSource
    assert.equal(generationOptions.clip_count, 1)
    assert.equal(generationOptions.manual_clips.length, 1)
    assert.deepEqual({ ...generationOptions.manual_clips[0] }, {
      start: 17, end: 130, title: 'Edited exact title', description: 'Edited exact description',
    })
  } finally { await view.close() }
})
