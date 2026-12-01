const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const React = require('react')
const { act, createElement: h, useEffect, useState } = React
const { loadTs } = require('./load-ts.cjs')

test('project library recovers, filters and opens the selected saved project', async () => {
  const { Window } = require('happy-dom')
  const window = new Window({ url: 'http://localhost/' })
  const globals = { window, document: window.document, navigator: window.navigator, IS_REACT_ACT_ENVIRONMENT: true }
  const saved = Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)])
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  const host = document.createElement('div')
  document.body.append(host)
  const root = require('react-dom/client').createRoot(host)
  const history = []
  const controls = new Map()
  const empty = { default: () => null, __esModule: true }
  const wrap = ({ children }) => h('div', null, children)
  const layout = Object.assign(wrap, { Content: wrap })
  const select = Object.assign(({ options, children, onChange, value, 'aria-label': label }) => {
    controls.set(label, onChange)
    return h('select', { 'aria-label': label, value, onChange: event => onChange(event.target.value) },
      options ? options.map(option => h('option', { key: option.value, value: option.value }, option.label)) : children)
  },
  { Option: 'option' })
  const projects = [
    { id: 'p1', name: 'Zebra', status: 'completed', created_at: '2026-01-02' },
    { id: 'p2', name: 'Alpha', status: 'failed', created_at: '2026-01-01' },
  ]
  const HomePage = loadTs(path.join(__dirname, '../src/pages/HomePage.tsx'), {
    '../services/api': {},
    '../features/studio/openExample': {},
    '../features/settings/modelSettingsLogic': {},
    '../features/settings/modelDefaults': {},
    '../utils/apiConfig': {},
    '../i18n': { t: value => value },
    'react-i18next': { useTranslation() {} },
    'antd': {
      Layout: layout, Typography: { Title: wrap, Text: wrap }, Select: select, Spin: wrap, message: {},
      Input: ({ allowClear, ...props }) => {
        controls.set(props['aria-label'], value => props.onChange({ target: { value } }))
        return h('input', props)
      },
    },
    'react-router-dom': { useNavigate: () => url => history.push(url), useLocation: () => ({ pathname: '/clips', search: '' }) },
    '../components/ProjectCard': {
      __esModule: true, default: ({ project, onClick }) => h('button', { onClick, 'data-project': project.id }, project.name),
    },
    '../features/studio/GenerateClipsEntry': empty,
    '../features/settings/FirstRunSetup': empty,
    '../features/settings/modelSettingsApi': { modelSettingsApi: { get: async () => null } },
    '../features/settings/timelineReplacement': { recommendTimelineReplacement: () => null },
    '../features/studio/switchModelOptions': {
      analysisProviderId: () => '', listSwitchModelOptions: () => [], usableConnectionCount: () => 0,
    },
    '../features/studio/api': { errorText: error => error.message },
    '../stores/useSimpleProgressStore': { useSimpleProgressStore: { getState: () => ({ stopPolling() {}, clearAllProgress() {} }) } },
    '../store/useProjectStore': { useProjectStore() {
      const [items, setProjects] = useState([])
      const [loading, setLoading] = useState(false)
      return { projects: items, setProjects, loading, setLoading }
    } },
    '../hooks/useProjectPolling': { useProjectPolling({ onProjectsUpdate, onError }) {
      useEffect(() => onError(new Error('Temporary error')), [])
      return { refreshNow: async () => onProjectsUpdate(projects) }
    } },
    '../ui': { Btn: ({ loading, ...props }) => h('button', props) },
    './home-library.css': {},
  }).default
  const visible = () => Array.from(host.querySelectorAll('[data-project]'), button => button.textContent)
  try {
    await act(async () => root.render(h(HomePage, { library: true })))
    assert.match(host.querySelector('[role=alert]').textContent, /Temporary error/)
    await act(async () => host.querySelector('[role=alert] button').click())
    assert.equal(host.querySelector('[role=alert]'), null)
    assert.deepEqual(visible(), ['Zebra', 'Alpha'])
    await act(async () => controls.get('Sort projects')('name'))
    assert.deepEqual(visible(), ['Alpha', 'Zebra'])
    await act(async () => controls.get('Search projects')(' zeBRA '))
    assert.deepEqual(visible(), ['Zebra'])
    await act(async () => host.querySelector('[data-project]').click())
    assert.deepEqual(history, ['/clips/p1'])
    await act(async () => controls.get('Project status')('error'))
    assert.deepEqual(visible(), [])
  } finally {
    await act(async () => root.unmount())
    window.close()
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete globalThis[key]
    }
  }
})

