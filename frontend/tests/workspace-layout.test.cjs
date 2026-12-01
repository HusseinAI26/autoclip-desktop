const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { loadTs } = require('./load-ts.cjs')
const React = require('react')
const tick = () => new Promise(resolve => setTimeout(resolve, 20))

test('panel keyboard resize persists, restores, resets and clamps corrupted stored dimensions', async () => {
  const { Window } = await import('happy-dom')
  const window = new Window({ url: 'http://localhost/' })
  global.window = window; global.document = window.document; global.navigator = window.navigator
  const { createRoot } = require('react-dom/client')
  const labels = { tools:'Tools', preview:'Preview', properties:'Properties', timeline:'Timeline', resize:'Resize', reset:'Reset layout', storageError:'Unable to save layout' }
  const Component = loadTs(path.resolve('src/features/workspace/EditorPanels.tsx'), { __globals:{ localStorage: window.localStorage } }).default
  const host = window.document.createElement('div'); window.document.body.append(host)
  let root = createRoot(host)
  const render = () => root.render(React.createElement(Component, { labels,left:'left',right:'right',preview:'preview',timeline:'timeline' }))
  const values = () => [...host.querySelectorAll('[role=separator]')].map(n => +n.getAttribute('aria-valuenow'))
  try {
    render(); await tick(); assert.deepEqual(values(),[25,25,50])
    host.querySelector('[role=separator]').dispatchEvent(new window.KeyboardEvent('keydown',{ key:'ArrowRight',bubbles:true }))
    await tick(); assert.equal(values()[0],26)
    root.unmount(); root=createRoot(host);render();await tick();assert.equal(values()[0],26)
    const divider=host.querySelector('[role=separator]');divider.dispatchEvent(new window.KeyboardEvent('keydown',{key:'End',bubbles:true}));await tick();assert.equal(values()[0],40)
    host.querySelector('button').click();await tick();assert.deepEqual(values(),[25,25,50])
    root.unmount();window.localStorage.setItem('autoclip-editor-panels-v1',JSON.stringify({left:-900,right:999,main:'bad'}));root=createRoot(host);render();await tick();assert.deepEqual(values(),[15,40,50])
  } finally {root.unmount();await window.happyDOM.close();delete global.window;delete global.document;delete global.navigator}
})

test('layout storage failure remains usable and is announced instead of crashing', async () => {
  const { Window } = await import('happy-dom')
  const window = new Window({ url:'http://localhost/' });global.window=window;global.document=window.document;global.navigator=window.navigator
  const { createRoot } = require('react-dom/client')
  const storage={getItem:()=>'{broken',setItem:()=>{throw new Error('quota')}}
  const Component=loadTs(path.resolve('src/features/workspace/EditorPanels.tsx'),{__globals:{localStorage:storage}}).default
  const host=window.document.createElement('div');window.document.body.append(host);const root=createRoot(host)
  try {root.render(React.createElement(Component,{labels:{tools:'Tools',preview:'Preview',properties:'Properties',timeline:'Timeline',resize:'Resize',reset:'Reset layout',storageError:'Unable to save layout'},left:'left',right:'right',preview:'preview',timeline:'timeline'}));await tick();host.querySelector('button').click();await tick();assert.equal(host.querySelector('[role=status]').textContent,'Unable to save layout');assert.equal(host.querySelectorAll('section').length,4)}
  finally {root.unmount();await window.happyDOM.close();delete global.window;delete global.document;delete global.navigator}
})

test('panel pointer drag updates the visible and persisted split and stops after capture is lost', async () => {
  const { Window } = await import('happy-dom')
  const window = new Window({ url: 'http://localhost/' })
  global.window = window; global.document = window.document; global.navigator = window.navigator
  const { createRoot } = require('react-dom/client')
  const labels = { tools:'Tools', preview:'Preview', properties:'Properties', timeline:'Timeline', resize:'Resize', reset:'Reset layout', storageError:'Unable to save layout' }
  const Component = loadTs(path.resolve('src/features/workspace/EditorPanels.tsx'), { __globals:{ localStorage: window.localStorage } }).default
  const host = window.document.createElement('div'); window.document.body.append(host)
  const root = createRoot(host)
  const pointer = (type, values) => {
    const event = new window.Event(type, { bubbles: true })
    for (const [name, value] of Object.entries(values)) Object.defineProperty(event, name, { value })
    return event
  }
  try {
    root.render(React.createElement(Component, { labels, left:'left', right:'right', preview:'preview', timeline:'timeline' }))
    await tick()
    const panelRoot = host.querySelector('.ac-editor-panels')
    panelRoot.getBoundingClientRect = () => ({ left:0, top:0, right:1000, bottom:600, width:1000, height:600, x:0, y:0, toJSON:() => ({}) })
    const left = host.querySelector('.ac-editor-divider--left')
    left.setPointerCapture = () => {}
    left.dispatchEvent(pointer('pointerdown', { button:0, pointerId:7 }))
    left.dispatchEvent(pointer('pointermove', { pointerId:7, clientX:350, clientY:200 }))
    await tick()
    assert.equal(left.getAttribute('aria-valuenow'), '35')
    assert.equal(JSON.parse(window.localStorage.getItem('autoclip-editor-panels-v1')).left, 35)
    left.dispatchEvent(pointer('lostpointercapture', { pointerId:7 }))
    left.dispatchEvent(pointer('pointermove', { pointerId:7, clientX:420, clientY:200 }))
    await tick()
    assert.equal(left.getAttribute('aria-valuenow'), '35')
  } finally { root.unmount(); await window.happyDOM.close(); delete global.window; delete global.document; delete global.navigator }
})
