const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path'), Module = require('node:module'), ts = require('typescript')
const file = path.resolve(__dirname, '../src/features/workspace/sections.ts'), m = new Module(file, module)
m._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, file)
const { sectionFor, newClipPath, clipSetPath } = m.exports

test('every route lights the sidebar section of the reference layout', () => {
  const cases = {
    '/': 'home', '/clips': 'clips', '/clips/p1': 'clips', '/project/p1': 'clips', '/import/p1': 'clips', '/projects': 'clips',
    '/studio': 'studio', '/project/p1/studio/d1': 'studio',
    '/posts': 'posts', '/project/p1/publish': 'posts', '/project/p1/publish/week': 'posts', '/project/p1/publish/studio-j': 'posts',
    '/brand': 'brand', '/settings/project': 'brand', '/settings': 'settings', '/settings/system': 'system',
  }
  for (const [route, section] of Object.entries(cases)) assert.equal(sectionFor(route), section, route)
})

test('every Generate clips entry lands on the one wizard on Clips', () => {
  assert.equal(newClipPath(), '/clips?newClip=1')
  assert.equal(newClipPath('https://youtu.be/x'), '/clips?newClip=1&url=https%3A%2F%2Fyoutu.be%2Fx')
  assert.equal(newClipPath('not a link'), '/clips?newClip=1')
  assert.equal(newClipPath('', true), '/clips?newClip=1&upload=1')
  assert.equal(clipSetPath('a b'), '/clips/a%20b')
})

test('App routes: Home, Clips set, Studio, Brand and old addresses are wired', () => {
  const app = fs.readFileSync(path.resolve(__dirname, '../src/App.tsx'), 'utf8')
  for (const route of ['path="/"', 'path="/clips"', 'path="/clips/:id"', 'path="/studio"', 'path="/posts"', 'path="/brand"', 'path="/project/:id/studio/:draftId"', 'path="/project/:id"'])
    assert.ok(app.includes(route), route)
  assert.match(app, /path="\/projects" element={<Navigate to="\/clips" replace \/>}/)
  assert.doesNotMatch(app, /login/i, 'no sign-in screen in AutoClip')
})
