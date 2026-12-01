const { test } = require('node:test')
const assert = require('node:assert/strict')
const { setup } = require('./helpers/studio-harness.cjs')

test('confirmation sends generation options through the real API client', async () => {
  let submitted
  const harness = setup({ post: async (_url, body) => {
    submitted = body
    return { analysis_run_id: 'run' }
  } })
  const generationOptions = {
    version: 1, clip_type: 'gaming', parts_mode: true, part_duration: 300,
    clip_count: 60, manual_clips: [{ start: 90000, end: 91000 }],
    stock_footage: true, cut_silence: true, captions: true, text_hook: true,
    social_banner: false, social_handle: '', title_style: 'descriptive',
    caption_mode: 'word_pop', caption_font: 'impact', highlight_color: '#123456',
  }
  await harness.studioApi.confirmPlan('project', 'plan', ['highlight'], {
    language: 'source', aspect: null, duration: 300, generation_options: generationOptions,
  }, 'visual')
  assert.deepEqual(submitted.generation_options, generationOptions)
  assert.equal(submitted.duration, 300)
})

test('older clients omit generation options and an explicit null resets them', async () => {
  const submitted = []
  const harness = setup({ post: async (_url, body) => {
    submitted.push(body)
    return { analysis_run_id: 'run' }
  } })
  const options = { language: 'source', aspect: null, duration: 30 }
  await harness.studioApi.confirmPlan('project', 'plan', ['content'], options, 'subtitle')
  await harness.studioApi.confirmPlan('project', 'plan', ['content'], {
    ...options, generation_options: null,
  }, 'subtitle')
  assert.equal(Object.hasOwn(submitted[0], 'generation_options'), false)
  assert.equal(submitted[1].generation_options, null)
})
