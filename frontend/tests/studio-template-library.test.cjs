const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const React = require('react')
const { createRoot } = require('react-dom/client')
const ts = require('typescript')
const { runInSandbox } = require('./vm-sandbox.cjs')

function load(name, imports = {}, window) {
  const file = path.join(__dirname, '../src/features/studio', name)
  const source = fs.readFileSync(file, 'utf8')
  const js = ts.transpileModule(source, { fileName: file, compilerOptions: {
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
    target: ts.ScriptTarget.ES2020,
  } }).outputText
  const exports = {}
  runInSandbox(js, { exports, window, require: id => Object.hasOwn(imports, id) ? imports[id] : require(id) })
  return exports
}

test('template UI saves a look and reapplies it to another draft after reopening', async () => {
  const { Window } = await import('happy-dom')
  const window = new Window({ url: 'http://localhost' })
  const previous = global.window
  const previousAct = global.IS_REACT_ACT_ENVIRONMENT
  global.IS_REACT_ACT_ENVIRONMENT = true
  global.window = window
  const host = window.document.createElement('div')
  window.document.body.append(host)
  const root = createRoot(host)
  const templates = load('studioTemplates.ts')
  const Library = load('StudioTemplateLibrary.tsx', {
    '../../i18n': { t: key => key }, './studioTemplates': templates,
  }, window).default
  const source = { ...templates.studioTemplates[3].look, title_duration: 3, color_filter: 'mono', hook: 'first', scenes: [{ start: 2, end: 9 }] }
  let applied
  const patch = changes => { applied = changes }
  const buttons = () => [...host.querySelectorAll('button')]
  try {
    await React.act(async () => root.render(React.createElement(Library, { draft: source, patch })))
    assert.equal(host.querySelector('optgroup').children.length, 9)
    const input = host.querySelector('input')
    await React.act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, 'My Neon')
      input.dispatchEvent(new window.Event('input', { bubbles: true }))
    })
    await React.act(async () => buttons().at(-1).click())
    assert.equal(templates.readTemplates(window.localStorage)[0].name, 'My Neon')
    const target = { ...templates.studioTemplates[0].look, hook: 'second', scenes: [{ start: 10, end: 15 }] }
    const calls = []
    const batch = {
      drafts: [{ ...target, id: 'one', title: 'One' }, { ...target, id: 'two', title: 'Two' }],
      save: async item => {
        calls.push(item)
        if (item.id === 'two' && calls.length === 2) throw new Error('conflict')
        return item
      },
    }
    await React.act(async () => root.render(React.createElement(Library, { key: 'reopen', draft: target, patch, batch })))
    const select = host.querySelector('select')
    await React.act(async () => {
      select.value = '9'
      select.dispatchEvent(new window.Event('change', { bubbles: true }))
    })
    await React.act(async () => buttons()[0].click())
    assert.equal(applied.title_style, 'neon')
    assert.equal(applied.layout, 'crop')
    assert.equal('hook' in applied, false)
    assert.equal('scenes' in applied, false)
    assert.equal(applied.title_duration, 3)
    assert.equal(applied.color_filter, 'mono')
    const boxes = [...host.querySelectorAll('input[type="checkbox"]')]
    for (const box of boxes) await React.act(async () => box.click())
    await React.act(async () => buttons().at(-1).click())
    assert.equal(calls.length, 2)
    assert.equal(calls[0].scenes, target.scenes)
    assert.equal(calls[0].color_filter, 'mono')
    assert.equal(boxes[0].checked, false)
    assert.equal(boxes[1].checked, true)
    await React.act(async () => buttons().at(-1).click())
    assert.equal(calls.map(item => item.id).join(','), 'one,two,two')
    await React.act(async () => buttons()[1].click())
    assert.equal(templates.readTemplates(window.localStorage).length, 0)
  } finally {
    await React.act(async () => root.unmount())
    global.window = previous
    global.IS_REACT_ACT_ENVIRONMENT = previousAct
    await window.happyDOM.close()
  }
})
