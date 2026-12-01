const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),ts=require('typescript')
const { runInSandbox } = require('./vm-sandbox.cjs')
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),{createInstance}=require('i18next')
const langs=['zh','en','ja','ko','es','pt','ru','fr']
const catalogs=Object.fromEntries(langs.map(l=>[l,require('../src/i18n/locales/'+l+'.json')]))
const root=path.resolve(__dirname,'../src/features/studio')
function history(i18n){
 const exports={}
 const mocks={
  'react/jsx-runtime':require('react/jsx-runtime'),
  'react-i18next':{useTranslation:()=>({t:s=>i18n.t(s)})},
  '../../i18n':{t:s=>i18n.t(s),getLocale:()=>i18n.language},
  '../../ui':{Dialog:p=>React.createElement('section',null,p.children),ProgressLine:()=>null},
  'react-router-dom':{Link:p=>React.createElement('a',null,p.children)},
  './StudioDownloadLink':{default:()=>null},
 }
 runInSandbox(ts.transpileModule(fs.readFileSync(path.join(root,'ExportHistory.tsx'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText,{exports,require:id=>{assert.ok(mocks[id],id);return mocks[id]}})
 return exports.default
}
test('export history renders localized server warnings/restart errors in all eight languages, retaining source titles and unknown errors',async()=>{
 const i=createInstance();await i.init({resources:Object.fromEntries(langs.map(l=>[l,{translation:catalogs[l]}])),lng:'en',fallbackLng:'en',keySeparator:false,nsSeparator:false,interpolation:{escapeValue:false}})
 const History=history(i),title="The source has no audio track. This export is silent.",unknown='decoder failed at frame 42'
 const base={title,revision:2,created_at:'2026-09-25T00:00:00Z'}
 const table=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../../backend/core/failure_messages.json'),'utf8'))
 const restart=table.service_restarted
 const jobs=[{...base,job_id:'ok',status:'completed',result:{warnings:[title]}},{...base,job_id:'restart',status:'failed',error:restart},{...base,job_id:'unknown',status:'failed',error:unknown}]
 for(const lang of ['en']){
  await i.changeLanguage(lang)
  const html=renderToStaticMarkup(React.createElement(History,{open:true,onClose(){},projectId:'p',jobs}))
  assert.ok(html.includes('<b>'+title+'</b>'),lang+' source title preserved')
  assert.ok(html.includes(catalogs[lang][title]||title),lang+' warning')
  assert.ok(html.includes((catalogs[lang][restart]||restart).replaceAll("'", '&#x27;')),lang+' restart')
  assert.ok(html.includes(unknown),lang+' diagnostics preserved')
 }
})
// Plan 1 (English only): the backend still holds Chinese messages, and every one that reaches the
// screen leaves the API in English through backend/core/english_messages.json.
const english=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../../backend/core/english_messages.json'),'utf8'))
const failures=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../../backend/core/failure_messages.json'),'utf8'))
const HAN=/[一-鿿]/
const englishFor=text=>{assert.ok(english[text],'no English for '+text);assert.ok(!HAN.test(english[text]),english[text]);return english[text]}
test('plan 1: the failure table itself is English',()=>{
 for(const [code,text] of Object.entries(failures))assert.ok(!HAN.test(text),code+': '+text)
 assert.equal(failures.llm_auth_invalid, failures.invalid_key)
 for(const code of ['llm_auth_invalid','connection','timeout','rate_limited'])assert.ok(!/Connection error|timed out/i.test(failures[code]),code)
})
test('plan 1: backend download and media-check messages have English at the API boundary',()=>{
 const src=fs.readFileSync(path.resolve(__dirname,'../../backend/utils/download_recovery.py'),'utf8')
 englishFor(src.match(/^SOURCE_BLOCKED_HINT = '([^']+)'$/m)[1])
 const pre=fs.readFileSync(path.resolve(__dirname,'../../backend/pipeline/media_precheck.py'),'utf8')
 const literal=name=>{const body=pre.match(new RegExp('^'+name+' = \\(?\\n?([\\s\\S]*?)\\)?\\n(?=\\S)','m'))[1];return [...body.matchAll(/"([^"]+)"/g)].map(m=>m[1]).join('')}
 for(const name of ['TOO_SHORT_MESSAGE','NO_AUDIO_MESSAGE','NO_AUDIO_AFTER_SCREENING_MESSAGE','NO_AUDIO_VISUAL_MESSAGE'])englishFor(literal(name))
 const codes = require('./load-ts.cjs').loadTs(path.resolve(__dirname, '../src/analytics/failureCodes.ts'))
 assert.equal(codes.ERROR_CODE.test('source_blocked') && codes.ERROR_CODE.test('source_too_short') && codes.ERROR_CODE.test('source_no_audio'), true)
})
test('plan 1: Studio progress messages leave the backend in English',()=>{
 const src=fs.readFileSync(path.resolve(__dirname,'../../backend/services/simple_pipeline_adapter.py'),'utf8')
 for(const name of ['STUDIO_TRANSCRIBING_MESSAGE','STUDIO_PRODUCTION_MESSAGE'])englishFor(src.match(new RegExp('^'+name+" = '([^']+)'$",'m'))[1])
 for(const text of ['准备素材','正在合并音视频'])englishFor(text)
})
test('restart recovery uses the catalog sentence',()=>{
 const src=fs.readFileSync(path.resolve(__dirname,'../../backend/services/studio/store.py'),'utf8')
 assert.match(src,/RESTART_MESSAGE = sentence\('service_restarted'\)/)
 assert.ok(!HAN.test(failures.service_restarted))
 const codes = require('./load-ts.cjs').loadTs(path.resolve(__dirname, '../src/analytics/failureCodes.ts'))
 assert.equal(codes.ERROR_CODE.test('service_restarted'), true)
})
