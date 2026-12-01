const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),ts=require('typescript')
const file=path.resolve(__dirname,'../src/features/studio/types.ts'),m=new Module(file,module)
const requireFromDraft = m.require.bind(m)
m.require = id => id === './keyframes'
  ? require('./load-ts.cjs').loadTs('../src/features/studio/keyframes.ts', {}, __dirname)
  : requireFromDraft(id)
m._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,file)
const {draftError,moveScene,draftDuration}=m.exports
const draft={title:'draft',scenes:[{id:'a',start:0,end:2},{id:'b',start:4,end:7}]}
test('scene reorder preserves source ranges and does not mutate original',()=>{const next=moveScene(draft,1,-1);assert.deepEqual(next.scenes.map(s=>s.id),['b','a']);assert.equal(draft.scenes[0].id,'a');assert.equal(draftDuration(next),5)})
test('invalid boundaries and empty title block save/export',()=>{assert.ok(draftError({...draft,title:'  '}));assert.ok(draftError({...draft,scenes:[{start:4,end:2}]}));assert.ok(draftError({...draft,scenes:[{start:NaN,end:3}]}));assert.equal(draftError(draft),null)})
const {applyCandidate}=m.exports
const candidate={id:'visual-event',kind:'visual',label:'Obstacle',start:7,end:10,evidence:'Source evidence'}
test('candidate replacement preserves text and other scenes without leaking candidate-only fields',()=>{
 const original={...draft,hook:'My hook',language:'en'}
 const next=applyCandidate(original,candidate,0,'new-scene')
 assert.equal(next.hook,'My hook');assert.equal(next.language,'en')
 assert.deepEqual(next.scenes[0],{id:'new-scene',label:'Obstacle',start:7,end:10,evidence:'Source evidence'})
 assert.equal(next.scenes[1],original.scenes[1]);assert.equal(original.scenes[0].start,0)
})
test('appending the same source twice gives independent scene identities and enforces limits',()=>{
 const next=applyCandidate(applyCandidate(draft,candidate,'append','copy1'),candidate,'append','copy2')
 assert.deepEqual(next.scenes.slice(-2).map(s=>s.id),['copy1','copy2'])
 assert.throws(()=>applyCandidate({...draft,scenes:Array(30).fill(draft.scenes[0])},candidate,'append','extra'),/30/)
 assert.throws(()=>applyCandidate(draft,candidate,99,'bad'),/does not exist|not found|no longer exists/i)
 assert.ok(draftError(next,8));assert.equal(draftError(next,10),null)
})

test('portrait recommendation updates composition and captions without modifying source or language',()=>{
 const original={...draft,language:'en',aspect:'landscape',canvas_size:[640,480],layout:'fit',hook:''}
 const next=m.exports.portraitDesign(original)
 assert.equal(next.aspect,'portrait');assert.equal(next.layout,'crop');assert.equal(next.subtitle_style,'bold')
 assert.equal(next.canvas_size,null)
 assert.equal(next.title_style,original.title_style,'no opening title → its style is left alone')
 assert.equal(next.crop_x,.5);assert.equal(next.language,'en');assert.equal(next.scenes,original.scenes)
 assert.equal(original.layout,'fit')
 const titled=m.exports.portraitDesign({...original,hook:'Watch this'})
 assert.equal(titled.title_style,'comic');assert.equal(titled.title_template_version,6)
})
const {cropAt,frameModeAt,shotIndexAt,patchShot}=m.exports
test('shot lookups follow the track from the scene start and fall back to static crop',()=>{
 const scene={id:'s',label:'a',start:10,end:25,evidence:'',crop_x:.4,crop_track:[{start:0,crop_x:.5,mode:'fit'},{start:3,crop_x:.2},{start:9,crop_x:.8,mode:'crop'}]}
 assert.equal(shotIndexAt(scene,11),0);assert.equal(frameModeAt(scene,11),'fit')
 assert.equal(shotIndexAt(scene,13.5),1);assert.equal(frameModeAt(scene,13.5),'crop','missing mode means crop');assert.equal(cropAt(scene,13.5),.2)
 assert.equal(cropAt(scene,24.9),.8)
 const plain={...scene,crop_track:null}
 assert.equal(shotIndexAt(plain,12),-1);assert.equal(frameModeAt(plain,12),'crop');assert.equal(cropAt(plain,12),.4);assert.equal(cropAt(undefined,12,.7),.7)
})
test('patchShot edits only the shot under the playhead and seeds a track for untracked scenes',()=>{
 const scene={id:'s',label:'a',start:10,end:25,evidence:'',crop_track:[{start:0,crop_x:.5,mode:'fit'},{start:3,crop_x:.2,mode:'crop'}]}
 const next=patchShot(scene,11,{mode:'crop',crop_x:.6})
 assert.deepEqual(next.crop_track,[{start:0,crop_x:.6,mode:'crop',ease:0},{start:3,crop_x:.2,mode:'crop'}]);assert.equal(scene.crop_track[0].mode,'fit','original untouched')
 const seeded=patchShot({id:'u',label:'b',start:0,end:5,evidence:'',crop_x:.3},2,{mode:'fit'},.5)
 assert.deepEqual(seeded.crop_track,[{start:0,crop_x:.3,mode:'fit'}])
 assert.deepEqual(patchShot({id:'v',label:'c',start:0,end:5,evidence:''},2,{crop_x:.9},.5).crop_track,[{start:0,crop_x:.9,mode:'crop',ease:0}])
 const eased={id:'s',label:'a',start:10,end:25,evidence:'',crop_track:[{start:0,crop_x:.2,mode:'crop'},{start:4,crop_x:.8,mode:'crop',ease:.45}]}
 assert.ok(Math.abs(cropAt(eased,14.225)-.5)<1e-6,'ease lerps from the previous crop')
 assert.equal(cropAt(eased,16),.8)
 const kept=patchShot(eased,11,{mode:'fit'})
 assert.equal(kept.crop_track[0].ease,undefined)
 const cleared=patchShot(eased,15,{crop_x:.7})
 assert.equal(cleared.crop_track[1].ease,0);assert.equal(cleared.crop_track[1].crop_x,.7)
 assert.equal(eased.crop_track[1].ease,.45,'original ease stays put')
})

test('splitting preserves source time, framing and total duration', () => {
  const original = { ...draft, scenes: [
    { ...draft.scenes[0], crop_track: [{ start: 0, crop_x: .2 }, { start: 1, crop_x: .8, ease: .25 }] },
    draft.scenes[1],
  ] }
  const split = m.exports.splitScene(original, 0, 1.5, 'right')
  assert.deepEqual(split.scenes.map(({ id, start, end }) => [id, start, end]),
    [['a', 0, 1.5], ['right', 1.5, 2], ['b', 4, 7]])
  assert.equal(draftDuration(split), draftDuration(original))
  assert.equal(m.exports.cropAt(split.scenes[1], 1.6), .8)
  assert.equal(m.exports.splitScene(original, 0, 1.1, 'bad'), original)
  assert.equal(m.exports.splitScene(original, 0, .05, 'bad'), original)
})

test('editor preview timecode uses 30 fps and rolls over at minute and hour boundaries', () => {
  const { frameTimecode } = require('./load-ts.cjs').loadTs(path.resolve(__dirname, '../src/features/studio/PlayerBar.tsx'), {
    '../../i18n': { t: key => key },
  })
  assert.equal(frameTimecode(1 / 30), '00:00:00:01')
  assert.equal(frameTimecode(59 + 29 / 30), '00:00:59:29')
  assert.equal(frameTimecode(3600), '01:00:00:00')
  assert.equal(frameTimecode(NaN), '00:00:00:00')
})

test('timeline seeks original media across reordered and repeated source spans', () => {
  const { timelineMap, timelineSeek } = require('./load-ts.cjs').loadTs(path.resolve(__dirname, '../src/features/studio/timelineMap.ts'))
  const segments = timelineMap([{ id: 'late', start: 4, end: 5 }, { id: 'early', start: 1, end: 1.5 }, { id: 'repeat', start: 4, end: 4.5 }])
  assert.deepEqual(Array.from(segments, s => s.start), [0, 1, 1.5])
  for (const [offset, index, time] of [[-.2, 0, 4], [1, 1, 1], [1.25, 1, 1.25], [1.75, 2, 4.25], [8, 2, 4.5]]) {
    const point = timelineSeek(segments, offset)
    assert.equal(point.index, index)
    assert.equal(point.time, time)
  }
})

test('edit clock adds integer frames per scene without cumulative fractional drift', () => {
  const { timelineMap } = require('./load-ts.cjs').loadTs(path.resolve(__dirname, '../src/features/studio/timelineMap.ts'))
  const scenes = Array.from({length: 30}, (_, i) => ({ id: String(i), start: 0, end: .116 }))
  const mapped = timelineMap(scenes)
  assert.equal(mapped[29].end, 3)
  assert.equal(mapped[10].start, 1)
})
test('splitting a frozen scene keeps its hold on the right-hand side only', () => {
  const draftWithHold = { ...draft, scenes: [{ id: 'a', start: 0, end: 2, freeze_frames: 15 }] }
  const result = m.exports.splitScene(draftWithHold, 0, 1, 'right')
  assert.deepEqual(result.scenes.map(scene => scene.freeze_frames), [0, 15])
  assert.equal(draftDuration(result), 2.5)
})
