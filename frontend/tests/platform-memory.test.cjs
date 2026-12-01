const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('path')
const { runInSandbox } = require('./vm-sandbox.cjs')
const ts = require('typescript')

function load(relative) {
  const file = path.join(__dirname, relative)
  const exports = {}
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  runInSandbox(code, { exports, URL, require: () => ({}) })
  return exports
}

function plain(value) {
  return JSON.parse(JSON.stringify(value))
}

function storage() {
  const data = new Map()
  return {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value) },
    removeItem: key => { data.delete(key) },
  }
}

const memory = load('../src/features/studio/platformMemory.ts')

test('plan 1: every locale defaults to TikTok + YouTube Shorts', () => {
  const box = storage()
  memory.bindPlatformStorage(box)
  assert.equal(memory.hasSuccessHistory(), false)
  for (const locale of ['zh-CN', 'en-US', 'en']) {
    assert.deepEqual(plain(memory.platformsForLocale(locale, false)), ['tiktok', 'youtube_shorts'])
    assert.deepEqual(plain(memory.platformsForLocale(locale, true)), ['tiktok', 'youtube_shorts'])
  }
  assert.deepEqual(plain(memory.resolvePlatforms(true, 'en', null, false)), { platforms: ['tiktok', 'youtube_shorts'], source: 'locale' })
  assert.equal(memory.markFirstSuccess('2026-10-30T00:00:00.000Z'), true)
  assert.equal(memory.markFirstSuccess('2026-10-31T00:00:00.000Z'), false)
})

test('plan 1: remembered lists drop Douyin, Bilibili and Xiaohongshu', () => {
  const box = storage()
  memory.bindPlatformStorage(box)
  memory.writeRememberedPlatforms(['bilibili', 'youtube_long', 'douyin'])
  assert.deepEqual(plain(memory.resolvePlatforms(true, 'en')), { platforms: ['youtube_long'], source: 'remembered' })
  assert.deepEqual(plain(memory.resolvePlatforms(true, 'en', ['xiaohongshu', 'douyin'], false)), { platforms: ['tiktok', 'youtube_shorts'], source: 'locale' })
  assert.deepEqual(plain(memory.resolvePlatforms(false, 'en', null, false)), { platforms: ['tiktok', 'youtube_shorts'], source: 'user' })
})

test('T1: reuse stash carries platforms and source meta once', () => {
  const box = storage()
  memory.bindPlatformStorage(box)
  memory.stashReuseImport({
    platforms: ['tiktok', 'xiaohongshu', 'not-real'],
    sourceUrl: 'https://example.com/v',
    sourceMeta: { project_id: 'p1', source_url: 'https://example.com/v' },
  })
  const once = memory.takeReuseImport()
  assert.deepEqual(plain(once.platforms), ['tiktok'])
  assert.equal(once.sourceUrl, 'https://example.com/v')
  assert.equal(once.sourceMeta.project_id, 'p1')
  assert.equal(memory.takeReuseImport(), null)
})

test('T1: suggest another platform prefers Shorts', () => {
  assert.equal(memory.suggestAnotherPlatform('zh-CN', ['tiktok']), 'youtube_shorts')
  assert.equal(memory.suggestAnotherPlatform('en', ['tiktok', 'youtube_shorts']), 'instagram_reels')
})
