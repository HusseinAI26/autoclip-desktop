const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path')
const read = file => fs.readFileSync(path.resolve(__dirname, '../src', file), 'utf8')
// The app-zophous-ai reference order of each page's sections (Home, Clips, Studio, clip set).
function inOrder(source, markers, label) {
  let at = -1
  for (const marker of markers) {
    const next = source.indexOf(marker, at + 1)
    assert.ok(next > at, `${label}: "${marker}" missing or out of order`)
    at = next
  }
}

test('Home keeps the reference section order', () => {
  inOrder(read('pages/HomeDashboard.tsx'), ["className=\"ws-h1 pg-hello\"", "You're set up", "t('Getting started')", "Tell us what's working.", "id=\"set-t\"", "t('Up next')", "t('Channels')", "t('Brand Assets')", "t('Square Logo')", "t('Wide Banner')"], 'Home')
})

test('Clips list keeps the reference section order and columns', () => {
  inOrder(read('pages/ClipsPage.tsx'), ["t('Clips')", "t('Runs on this computer')", "t('Generate clips')", "t('How Clips works')", "t('Your sets')", "t('Or watch an example set first')", "t('Set')", "t('Clips')", "t('Posted')", "t('Kept until')", "t('Delete clip set')"], 'Clips')
})

test('Clip set keeps the reference head actions and card actions', () => {
  inOrder(read('pages/ProjectDetailPage.tsx'), ["t('All sets')", "t('Example set')", "cl-h1", "t('Banner')", "t('Delete')", "t('Download all')", "t('Schedule all')"], 'Set head')
  inOrder(read('features/studio/ClipsBoard.tsx'), ['cl-card__frame', 'cl-card__dur', 'cl-card__title', 'cl-card__n', "t('Post')", "t('Download')", "t('Edit clip')", "t('Copy caption')"], 'Clip card')
})

test('Studio keeps the reference columns and options', () => {
  inOrder(read('pages/StudioHome.tsx'), ["t('Studio')", "t('How Studio works')", "t('Your video')", "t('Drop a video here, or choose one')", "t('Look')", "t('Theme')", "t('Balance')", "t('Options')", "t('Brand library')", "t('Your b-roll')", "t('Instructions')", "t('Edit my video')", "t('Your b-roll for this edit')", "t('Your videos')"], 'Studio')
})

test('Studio ends the whole-video clip just inside the probed length', () => {
  const source = read('pages/StudioHome.tsx')
  const body = source.match(/export const studioClipEnd = \(seconds: number\) => (.+)/)[1]
  const studioClipEnd = new Function('seconds', `return ${body}`)
  assert.equal(studioClipEnd(30.016), 29.95)
  assert.ok(studioClipEnd(30) < 30)
  assert.equal(studioClipEnd(0.2), 1)
})
