const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path'), Module = require('node:module'), ts = require('typescript')
const file = path.resolve(__dirname, '../src/features/studio/clipGroups.ts'), m = new Module(file, module)
m._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, file)
const { groupClips, platformButtonState, readyFileCount, rangeKey } = m.exports

const scene = (start, end) => ({ id: `s${start}`, start, end })
const draft = (id, start, end, origin = 'manual', title = 'Same title', revision = 1) => ({ id, title, origin, revision, scenes: [scene(start, end)] })
const variant = (id, draftId, strategy, status = 'completed', extra = {}) => ({ id, draft_id: draftId, draft_revision: 1, strategy_id: strategy, status, created_at: '2026-11-23T00:00:00Z', render_job_id: status === 'completed' ? `j-${id}` : undefined, ...extra })
const job = (id, draftId, status = 'completed', revision = 1) => ({ job_id: id, draft_id: draftId, status, revision, percent: status === 'running' ? 40 : 0, created_at: '2026-11-23T00:00:00Z' })

test('legacy 25-clip shape: 25 candidates + 50 platform drafts/variants become 25 cards', () => {
  const drafts = [], variants = [], jobs = []
  for (let i = 0; i < 25; i++) {
    const start = 100 * i, end = start + 60
    drafts.push(draft(`c${i}`, start, end, 'analysis-candidate', `Title ${i % 3}`))
    for (const strategy of ['youtube_shorts', 'youtube_long']) {
      const id = `${strategy}-${i}`
      drafts.push(draft(`d-${id}`, start, end, 'manual', `Title ${i % 3}`))
      variants.push(variant(id, `d-${id}`, strategy))
      jobs.push(job(`j-${id}`, `d-${id}`))
    }
  }
  const groups = groupClips(drafts, variants)
  assert.equal(groups.length, 25)
  assert.ok(groups.every(group => Object.keys(group.versions).sort().join() === 'youtube_long,youtube_shorts'))
  assert.equal(readyFileCount(groups, drafts, jobs), 50)
})

test('two clips with the same title on different ranges stay two cards', () => {
  const drafts = [draft('a', 0, 30), draft('b', 40, 70)]
  const groups = groupClips(drafts, [variant('1', 'a', 'youtube_long'), variant('2', 'b', 'youtube_long')])
  assert.equal(groups.length, 2)
  assert.notEqual(groups[0].key, groups[1].key)
})

test('clip_id groups versions even when a vertical version has a shorter range', () => {
  const drafts = [draft('c', 0, 300, 'analysis-candidate'), draft('s', 50, 230), draft('y', 0, 300)]
  const groups = groupClips(drafts, [
    variant('1', 's', 'youtube_shorts', 'on_demand', { clip_id: 'c', clip_range: [0, 300] }),
    variant('2', 'y', 'youtube_long', 'completed', { clip_id: 'c' }),
  ])
  assert.equal(groups.length, 1)
  assert.equal(groups[0].candidate.id, 'c')
  assert.equal(rangeKey(groups[0].candidate.scenes), '0-300')
})

test('platform button states: ready, working, prepare, failed, range, missing, stale', () => {
  const drafts = [draft('d', 0, 60)]
  assert.equal(platformButtonState(variant('1', 'd', 'youtube_long'), drafts, [job('j-1', 'd')]).kind, 'ready')
  assert.equal(platformButtonState(variant('1', 'd', 'youtube_long', 'queued', { render_job_id: 'r' }), drafts, [job('r', 'd', 'running')]).kind, 'working')
  assert.equal(platformButtonState(variant('1', 'd', 'youtube_long', 'on_demand'), drafts, []).kind, 'prepare')
  assert.equal(platformButtonState(variant('1', 'd', 'youtube_long', 'failed'), drafts, []).kind, 'failed')
  assert.equal(platformButtonState(variant('1', 'd', 'youtube_shorts', 'on_demand', { needs_range: 180 }), drafts, []).kind, 'range')
  assert.equal(platformButtonState(undefined, drafts, []).kind, 'missing')
  const edited = [draft('d', 0, 60, 'manual', 'x', 2)]
  assert.equal(platformButtonState(variant('1', 'd', 'youtube_long'), edited, [job('j-1', 'd')]).kind, 'stale')
  assert.equal(platformButtonState(variant('1', 'd', 'youtube_long'), edited, [job('j-1', 'd'), job('new', 'd', 'completed', 2)]).jobId, 'new')
})

test('a retried duplicate never hides the ready file of the same platform', () => {
  const drafts = [draft('a', 0, 30), draft('b', 0, 30)]
  const groups = groupClips(drafts, [variant('1', 'a', 'youtube_long'), { ...variant('2', 'b', 'youtube_long', 'failed'), created_at: '2026-11-24T00:00:00Z' }])
  assert.equal(groups.length, 1)
  assert.equal(groups[0].versions.youtube_long.id, '1')
})

test('a ready Shorts file longer than 180 s is flagged so a shorter range can be chosen', () => {
  const drafts = [draft('d', 0, 305)]
  const longJob = { ...job('j-1', 'd'), result: { duration: 305, width: 1080, height: 1920, warnings: [] } }
  assert.equal(platformButtonState(variant('1', 'd', 'youtube_shorts'), drafts, [longJob]).overLimit, 180)
  assert.equal(platformButtonState(variant('1', 'd', 'youtube_long'), drafts, [longJob]).overLimit, undefined)
  const okJob = { ...longJob, result: { ...longJob.result, duration: 180 } }
  assert.equal(platformButtonState(variant('1', 'd', 'youtube_shorts'), [draft('d', 0, 180)], [okJob]).overLimit, undefined)
})

test('preview hides the manual publish title exactly when the renderer drops it', () => {
  const { publishTitleOnly } = m.exports
  assert.equal(publishTitleOnly({ origin: 'manual', title_style: 'plain', hook: 'T #x', title: 'T #x' }), true)
  assert.equal(publishTitleOnly({ origin: 'manual', title_style: 'comic', hook: 'T #x', title: 'T #x' }), false)
  assert.equal(publishTitleOnly({ origin: 'manual', title_style: 'plain', hook: 'Custom hook', title: 'T #x' }), false)
  assert.equal(publishTitleOnly({ origin: 'analysis', title_style: 'plain', hook: 'T', title: 'T' }), false)
})

test('a YouTube file rendered 9:16 is not counted ready: its button remakes it 16:9', () => {
  const drafts = [draft('d', 0, 60)]
  const portrait = { ...job('j-1', 'd'), result: { width: 1080, height: 1920, duration: 60, warnings: [] } }
  const state = platformButtonState(variant('1', 'd', 'youtube_long'), drafts, [portrait])
  assert.equal(state.kind, 'outdated'); assert.equal(state.expected, 'landscape')
  assert.equal(platformButtonState(variant('1', 'd', 'youtube_shorts'), drafts, [portrait]).kind, 'ready')
  const groups = groupClips(drafts, [variant('1', 'd', 'youtube_long')])
  assert.equal(readyFileCount(groups, drafts, [portrait]), 0)
})
