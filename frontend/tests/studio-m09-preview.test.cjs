const { test } = require('node:test')
const assert = require('node:assert/strict')
const { act, createElement: h } = require('react')
const { loadTs } = require('./load-ts.cjs')
const draft = require('./fixtures/m09-preview-draft.json')

test('Studio scene switching preserves preview layers and exports the current draft', async () => {
  const { Window } = require('happy-dom')
  const window = new Window({ url: 'http://localhost/' })
  const globals = { window, document: window.document, navigator: window.navigator, IS_REACT_ACT_ENVIRONMENT: true }
  const savedGlobals = Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)])
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  const host = window.document.createElement('div')
  window.document.body.append(host)
  const root = require('react-dom/client').createRoot(host)
  const workspace = { drafts: [draft], jobs: [] }
  const exports = []
  const disabled = { __esModule: true, default: () => null }
  const t = (value, values) => values?.role ? value.replace('{{role}}', values.role) : value
  const source = '/fixture.mp4'
  const image = { id: 'a'.repeat(32), name: 'brand.png', kind: 'image', duration: null,
    width: 160, height: 160, size: 100, notes: '', favorite: false, missing: false }
  const pendingEdits = []
  const mocks = {
    './m11Presets.json': { default: require('../src/features/studio/m11Presets.json') },
    '../m11Presets.json': { default: require('../src/features/studio/m11Presets.json') },
    '../../../i18n': { t },
    '../workspace/ref/editor.css': {},
    './editor/editor-glue.css': {},
    __globals: { ...globals, localStorage: window.localStorage },
    '../../i18n': { t },
    'react-i18next': { useTranslation() {} },
    'react-router-dom': {
      useParams: () => ({ id: 'p1', draftId: 'draft' }),
      useSearchParams: () => [new URLSearchParams()],
      useNavigate: () => () => {},
    },
    '../../ui': {
      Btn: ({ children, onClick, disabled }) => h('button', { type: 'button', onClick, disabled }, children),
      Dialog: ({ open, children, footer }) => open ? h('section', { role: 'dialog' }, children, footer) : null,
      Row: ({ children, label }) => h('div', null, label, children),
      fmtDuration: String,
      ProgressLine: () => null,
    },
    './api': { errorText: String, studioApi: {
      subtitles: async () => ({ cues: [] }),
      proposeEdit: (_project, sourceDraft, _instruction, signal) => new Promise(resolve => {
        pendingEdits.push({ signal, finish: () => resolve({ ...sourceDraft, title: 'AI proposal' }) })
      }),
      framingStatus: async () => ({ status: 'not_installed' }),
      source: () => source,
      video: () => '/rendered.mp4',
      titlePreview: async () => new Blob(['artwork'], { type: 'image/png' }),
      export: async (...args) => { exports.push(args) },
      timelinePreview: (_project, kind, start) => '/preview/' + kind + '/' + start,
    } },
    './useWorkspace': { useWorkspace: () => ({ workspace, refresh() {} }) },
    '../../store/useProjectStore': { useProjectStore: selector => selector({ projects: [] }) },
    '../../analytics/flags': { flagAssigned: () => false },
    '../../analytics/studio': {},
    './StudioDownloadLink': disabled,
    './DraftSettingsPanel': disabled,
    './CandidatePicker': disabled,
    './DraftVariantDialog': disabled,
    './nativeDownload': { isDesktopDownload: () => false },
    '../../services/api': { default: { defaults: { baseURL: '/api' }, get: async () => [image] } },
    './media-panel.css': {},
    './studio.css': {},
    './editor-timeline.css': {},
  }
  mocks['../api'] = mocks['./api']
  const Editor = loadTs('../src/features/studio/StudioEditor.tsx', mocks, __dirname).default
  const video = () => host.querySelector('.studio-video-frame video')
  const title = () => host.querySelector('.studio-title-art')
  const graphic = () => [...host.querySelector('.studio-video-frame').children].find(node => node.style?.boxShadow)
  const sceneButtons = () => [...host.querySelectorAll('.ac-ed-scene')].slice(0, 2)
  const rail = name => host.querySelector('.ed-rail button[aria-label="' + name + '"]')
  const openTab = name => act(async () => rail(name).click())
  const waitForArtwork = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 300)) })
  const seek = time => act(async () => {
    video().currentTime = time
    video().dispatchEvent(new window.Event('timeupdate'))
  })
  try {
    await act(async () => root.render(h(Editor)))
    await waitForArtwork()
    assert.equal(parseFloat(host.querySelector('.studio-video-frame').style.aspectRatio), 320 / 240)
    assert.equal(graphic().style.backgroundColor, '#FF0000')
    assert.deepEqual([graphic().style.left, graphic().style.width, graphic().style.height], ['20%', '30%', '20%'])
    for (const [time, offset] of [[0, -15], [.4, -7.5], [.8, 15]]) {
      await seek(time)
      const x = Number(title().style.transform.match(/translate\(([^%]+)/)[1])
      assert.ok(Math.abs(x - offset) < .0001, `t=${time}, x=${x}`)
    }

    await act(async () => sceneButtons()[1].click())
    assert.equal(video().currentTime, 1)
    assert.equal(graphic().style.backgroundColor, '#00FFFF')
    assert.equal(title(), null)
    assert.match(video().style.transform, /scale\(0\.8, 1\)/)
    await act(async () => sceneButtons()[0].click())
    await waitForArtwork()
    assert.equal(video().currentTime, 0)
    assert.equal(graphic().style.backgroundColor, '#FF0000')
    assert.ok(title())

    const render = host.querySelector('.ed-transport .ac-ed-small')
    await act(async () => render.click())
    assert.equal(exports.length, 1)
    const [projectId, draftId, revision, output] = exports[0]
    assert.deepEqual([projectId, draftId, revision], ['p1', 'draft', 1])
    assert.deepEqual(output.scenes, draft.scenes)
    assert.deepEqual(output.title_x_keyframes, draft.title_x_keyframes)
    assert.deepEqual(output.canvas_size, [320, 240])
    assert.equal(output.output_fps, 24)

    workspace.jobs = [{ job_id: 'new-export', draft_id: 'draft', revision: 1, status: 'completed', result: {} }]
    await act(async () => root.render(h(Editor)))
    await act(async () => host.querySelector('.ed-transport .ac-ed-small').click())
    assert.equal(video().getAttribute('src'), '/rendered.mp4')
    assert.equal(graphic(), undefined)
    assert.equal(title(), null)
    Object.defineProperty(video(), 'duration', { value: 2 })
    await act(async () => video().dispatchEvent(new window.Event('loadedmetadata')))
    await seek(.5)
    assert.equal(host.querySelector('.ed-tc').textContent, '00:00:00:12/00:00:02:00')
    await openTab('Media')
    const insert = [...host.querySelectorAll('.studio-media-panel button')].find(button => button.textContent === 'Insert B-roll at playhead')
    assert.ok(insert)
    await act(async () => insert.click())
    const layer = host.querySelector('.ed-el[title="B-roll"]')
    assert.equal(layer.textContent, 'B-roll')
    assert.equal(parseFloat(layer.style.left), .5 * 28)
    await act(async () => layer.click())
    await seek(.55)
    assert.ok(host.querySelector('.studio-media-overlay img').getAttribute('src').includes(image.id))
    await openTab('Text')
    const addText = host.querySelector('.ed-textitem')
    await act(async () => addText.click())
    assert.ok(host.querySelector('.studio-text-preview').textContent.includes('Default text'))
    const selectStyle = host.querySelector('.ed-right__body select')
    await act(async () => {
      selectStyle.value = 'quote'
      selectStyle.dispatchEvent(new window.Event('change', { bubbles: true }))
    })
    assert.equal(host.querySelector('.studio-text-preview').textContent, '“Default text”')
    assert.ok([...host.querySelectorAll('.ed-el')].some(node => node.textContent === 'Quote card · Default text'))
    await openTab('Transitions')
    const cutSettings = host.querySelector('.ac-ed-cut')
    const selectCut = cutSettings.querySelector('select')
    await act(async () => {
      selectCut.value = 'wipe_left'
      selectCut.dispatchEvent(new window.Event('change', { bubbles: true }))
    })
    const range = cutSettings.querySelector('input[type=range]')
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
    await act(async () => {
      setter.call(range, '.6')
      range.dispatchEvent(new window.Event('input', { bubbles: true }))
    })
    await act(async () => sceneButtons()[1].click())
    await seek(1)
    const wipe = host.querySelector('.studio-wipe-preview')
    assert.ok(wipe)
    assert.equal(wipe.querySelectorAll('video').length, 2)
    assert.equal(wipe.lastElementChild.style.clipPath, 'inset(0 0 0 50%)')
    await seek(1.5)
    assert.equal(host.querySelector('.studio-wipe-preview'), null)
    // Delete the text layer from the timeline toolbar, then add a card from the Cards tab.
    await act(async () => [...host.querySelectorAll('.ed-el')].find(node => node.textContent.includes('Default text')).dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true, button: 0 })))
    await act(async () => host.querySelector('.ed-tools button[aria-label="Delete element"]').click())
    assert.equal(host.querySelector('.studio-text-preview'), null)
    await openTab('Cards')
    assert.equal(host.querySelectorAll('.ed-card').length, 16)
    await act(async () => [...host.querySelectorAll('.ed-card')].find(card => card.textContent.endsWith('Bar comparison')).click())
    assert.ok([...host.querySelectorAll('.ed-right__body textarea')].some(input => input.value.includes('Option A: 75')))
    await openTab('Stickers')
    assert.equal(host.querySelectorAll('.ed-tile').length, 32 + 8)
    await openTab('AI edit')
    const editTools = host.querySelector('.ac-ed-ai')
    const findEditButton = label => [...editTools.querySelectorAll('button')].find(button => button.textContent === label)
    const prompt = editTools.querySelector('input[aria-label="Ask AI"]')
    await act(async () => {
      setter.call(prompt, 'Retitle this clip')
      prompt.dispatchEvent(new window.Event('input', { bubbles: true }))
    })
    await act(async () => findEditButton('Ask AI').click())
    assert.equal(pendingEdits.length, 1)
    await act(async () => findEditButton('Cancel').click())
    assert.equal(pendingEdits[0].signal.aborted, true)
    await act(async () => pendingEdits[0].finish())
    assert.equal(findEditButton('Apply edits'), undefined)
    await act(async () => findEditButton('Ask AI').click())
    await act(async () => pendingEdits[1].finish())
    assert.ok(editTools.textContent.includes('AI proposal'))
    await act(async () => findEditButton('Apply edits').click())
    assert.equal(host.querySelector('.ed-top__title').textContent, 'AI proposal')





  } finally {
    await act(async () => root.unmount())
    await window.happyDOM.abort()
    window.close()
    for (const [key, value] of savedGlobals) {
      if (value) Object.defineProperty(globalThis, key, value)
      else delete globalThis[key]
    }
  }
})

test('wipe preview resolves the same frame window as the export', () => {
  const { timelineMap } = loadTs('../src/features/studio/timelineMap.ts', {}, __dirname)
  const { wipeAt } = loadTs('../src/features/studio/WipePreview.tsx', {}, __dirname)
  for (const direction of ['wipe_left', 'wipe_up']) {
    const scenes = [{ start: 2, end: 3 }, { start: 4, end: 5, cut_transition: direction, cut_transition_duration: .6 }]
    const timeline = timelineMap(scenes)
    assert.equal(wipeAt(timeline, .6, 30), undefined)
    assert.equal(wipeAt(timeline, 1, 30).progress, .5)
    assert.equal(wipeAt(timeline, 1, 30).type, direction)
    assert.equal(wipeAt(timeline, 1.31, 30), undefined)
  }
})
