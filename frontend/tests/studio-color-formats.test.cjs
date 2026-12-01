const {test}=require('node:test')
const assert=require('node:assert/strict')
const {loadTs}=require('./load-ts.cjs')
const {parseHex,rgbToHex,rgbToHsl,rgbToHsv,formatColor,parseColorInput}=loadTs('../src/features/studio/colorFormats.ts',{},__dirname)

test('HEX and RGB accept valid forms and reject malformed or out-of-range values',()=>{
  assert.deepEqual(Array.from(parseHex('#abc')),[170,187,204])
  assert.equal(parseColorInput('rgb(255, 0, 128)','RGB'),'#FF0080')
  assert.equal(parseColorInput('256, 0, 0','RGB'),null)
  assert.equal(parseColorInput('#xyz','HEX'),null)
})

test('HSL and HSV conversions round trip primary and neutral colors',()=>{
  assert.deepEqual(Array.from(rgbToHsl([255,0,0])),[0,100,50])
  assert.deepEqual(Array.from(rgbToHsv([0,255,0])),[120,100,100])
  assert.equal(parseColorInput('0, 100, 50','HSL'),'#FF0000')
  assert.equal(parseColorInput('240, 100, 100','HSV'),'#0000FF')
  assert.equal(formatColor('#808080','HSV'),'0, 0, 50')
})
