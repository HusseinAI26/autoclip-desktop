// 1.7.0 item 2: the editor reads the Commentary effect plan exactly like the ffmpeg graph does.
// The fixture is commentary_layout.to_dict() output (work/clips-studio-qa/mkfixture.py).
const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { loadTs } = require('./load-ts.cjs')
const cp = loadTs(path.join(__dirname, '../src/features/studio/commentaryPlan.ts'))
const fixtures = require('./fixtures/commentary-plan.json')

for (const [name, plan] of Object.entries(fixtures)) {
  const g = plan.geometry
  test(`${name}: intro hides the floating camera and shows the full camera, [0, intro_end)`, () => {
    const a = cp.stateAt(plan, 0)
    assert.equal(a.intro, true)
    assert.equal(a.pip, null)
    assert.equal(cp.stateAt(plan, 1.999).intro, true)
    const b = cp.stateAt(plan, 2)
    assert.equal(b.intro, false)
    assert.ok(b.pip)
  })

  test(`${name}: camera size per frame is the sendcmd size (frame 91 = clip 3.0333 s)`, () => {
    const s = cp.stateAt(plan, 91 / 30)
    assert.equal(s.frame, 91)
    const [w, h] = plan.expect.pip_at_3_05
    assert.ok(Math.abs(s.pip.w * g.w - w) < 1e-6 && Math.abs(s.pip.h * g.h - h) < 1e-6, JSON.stringify([s.pip, w, h]))
    assert.ok(w > g.pip[2], 'the beat grows the camera')
    assert.equal(s.pip.x, g.pip[0] / g.w)
    assert.equal(s.beat.reason, 'punchline')
    // Between beats the camera is its base size: no random wiggle.
    const calm = cp.stateAt(plan, 4.5)
    assert.equal(Math.round(calm.pip.w * g.w), g.pip[2])
  })

  test(`${name}: focus window zooms toward the subject, hides the camera, shows the bobbing arrow`, () => {
    const inside = cp.stateAt(plan, 5.6)  // scene 2 starts at 4 s: local 1.6, ease = 1
    assert.equal(inside.pip, null)
    assert.ok(Math.abs(inside.zoom.z - 1.35) < 1e-9)
    assert.ok(Math.abs(inside.zoom.x - .4) < 1e-9 && Math.abs(inside.zoom.y - .6) < 1e-9)
    const [ax, ay] = g.arrow
    assert.ok(Math.abs(inside.arrow.x - ax / g.w) < 1e-9)
    assert.ok(Math.abs(inside.arrow.y - (ay + g.bob * Math.sin(1.6 * 9)) / g.h) < 1e-9)
    assert.equal(cp.stateAt(plan, 5.1).arrow, null, 'arrow starts 0.15 s into the window')
    assert.equal(cp.stateAt(plan, 6.6).zoom.z, 1, 'window end is excluded')
    assert.ok(cp.stateAt(plan, 6.6).pip)
  })

  test(`${name}: flash is [t, t + 0.14)`, () => {
    assert.equal(cp.stateAt(plan, 7.99).flash, false)
    assert.equal(cp.stateAt(plan, 8).flash, true)
    assert.equal(cp.stateAt(plan, 8.139).flash, true)
    assert.equal(cp.stateAt(plan, 8.14).flash, false)
  })
}

test('source time maps to clip time through the scene that holds it', () => {
  const scenes = [{ start: 10, end: 14 }, { start: 30, end: 36, speed: 2 }]
  assert.equal(cp.clipTimeOf(scenes, [0, 4], 12, 0), 2)
  assert.equal(cp.clipTimeOf(scenes, [0, 4], 32, 1), 5)
  assert.equal(cp.clipTimeOf(scenes, [0, 4], 50, 0), null)
})

test('the beat summary names the reasons and the AI source', () => {
  assert.match(cp.beatSummary(fixtures.portrait), /1 punchline · AI picked the words/)
  assert.match(cp.beatSummary({ ...fixtures.portrait, beats: [], words_source: 'fallback' }), /no beats · word lists/)
})
