const {test}=require('node:test')
const assert=require('node:assert/strict')
const {loadTs}=require('./load-ts.cjs')
const {evaluateScalarKeyframes,upsertScalarKeyframe}=loadTs('../src/features/studio/keyframes.ts',{},__dirname)
const {sceneOutputDuration,fitSceneAudioKeyframes,splitScene}=loadTs('../src/features/studio/types.ts',{},__dirname)

test('scalar keyframes interpolate and clamp at both ends',()=>{
 const frames=[{time:0,value:.1},{time:2,value:.5}]
 assert.equal(evaluateScalarKeyframes(frames,-1,.2),.1)
 assert.ok(Math.abs(evaluateScalarKeyframes(frames,1,.2)-.3)<1e-9)
 assert.equal(evaluateScalarKeyframes(frames,3,.2),.5)
})

test('keyframe easing and upsert replace a matching time without mutating source',()=>{
 const frames=[{time:0,value:.1},{time:2,value:.5,easing:'ease_in'}]
 assert.equal(evaluateScalarKeyframes(frames,1,.2),.2)
 const next=upsertScalarKeyframe(frames,{time:2.001,value:.6})
 assert.equal(next.length,2);assert.equal(next[1].value,.6);assert.equal(frames[1].value,.5)
})

test('scene output duration matches speed, frame holds, and gaps',()=>{
 const scene={start:0,end:2,speed:2,freeze_frames:15,gap_before_frames:15,gap_after_frames:15}
 assert.equal(sceneOutputDuration(scene),2.5)
})

test('scene output duration matches Python round-to-even at half frames',()=>{
 const scene={start:0,end:5/30,speed:2}
 assert.equal(sceneOutputDuration(scene),2/30)
})

test('splitting a scene retains the gain at the cut and rebases the right part', () => {
  const scene = { id: 'left', start: 0, end: 4, speed: 2, gap_before_frames: 15, video_scale_x: .8,
    audio_gain_keyframes: [{ time: .5, value: 0 }, { time: 2.5, value: 1 }] }
  const [left, right] = splitScene({ scenes: [scene] }, 0, 2, 'right').scenes
  assert.equal(left.audio_gain_keyframes[1].time, 1.5)
  assert.equal(left.audio_gain_keyframes[1].value, .5)
  assert.equal(right.audio_gain_keyframes[0].time, 0)
  assert.equal(right.audio_gain_keyframes[0].value, .5)
  assert.equal(right.audio_gain_keyframes[1].time, 1)
  assert.equal(right.video_scale_x, .8)
  assert.equal(scene.audio_gain_keyframes[1].time, 2.5)
})

test('shortening a scene leaves a valid endpoint for audio automation', () => {
  const scene = { start: 0, end: 2, speed: 2,
    audio_gain_keyframes: [{ time: 0, value: 1 }, { time: 2, value: 0 }] }
  const changed = fitSceneAudioKeyframes(scene)
  assert.equal(changed.audio_gain_keyframes[1].time, 1)
  assert.equal(changed.audio_gain_keyframes[1].value, .5)
})
