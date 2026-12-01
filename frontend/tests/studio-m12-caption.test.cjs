const { test } = require('node:test')
const assert = require('node:assert/strict')
const { loadTs } = require('./load-ts.cjs')
const { captionFrame, timedWords } = loadTs('../src/features/studio/captionTiming.ts', {}, __dirname)

const words = [
  { text: 'أهلاً', start: 4.1, end: 4.3 },
  { text: 'AutoClip', start: 4.4, end: 4.82 },
  { text: 'اليوم', start: 5, end: 5.3 },
]
const cue = { text: 'أهلاً AutoClip اليوم', start: 4, end: 5.5 }

test('only timing aligned to the exact cue is accepted', () => {
  assert.deepEqual(timedWords(cue, [{ ...cue, words }]), words)
  assert.deepEqual([...timedWords({ ...cue, text: 'edited' }, [{ ...cue, words }])], [])
  assert.deepEqual(timedWords({ ...cue, words }, []), words)
})

test('Karaoke uses source time and never invents a word during a gap', () => {
  assert.equal(captionFrame(words, 4.12, 'karaoke').group[0].text, 'أهلاً')
  assert.equal(captionFrame(words, 4.35, 'karaoke').active, -1)
  assert.equal(captionFrame(words, 4.42, 'karaoke').group[1].text, 'AutoClip')
  assert.equal(captionFrame(words, 5.07, 'karaoke').group[0].text, 'اليوم')
})

test('Word Pop grows then settles and hides words in gaps', () => {
  assert.ok(captionFrame(words, 4.401, 'word_pop').scale < 1)
  assert.ok(captionFrame(words, 4.465, 'word_pop').scale > 1)
  assert.equal(captionFrame(words, 4.72, 'word_pop').scale, 1)
  assert.equal(captionFrame(words, 4.9, 'word_pop'), undefined)
})
