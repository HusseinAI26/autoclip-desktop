const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { runInSandbox } = require('./vm-sandbox.cjs')
const ts = require('typescript')
const { createInstance } = require('i18next')
const root = path.join(__dirname, '../src/i18n')
const langs = ['zh','en','ja','ko','es','pt','ru','fr']
const catalogs = Object.fromEntries(langs.map(l => [l, JSON.parse(fs.readFileSync(path.join(root, 'locales', l + '.json'), 'utf8'))]))
test('locale JSON objects have no duplicate keys', () => {
  for (const lang of langs) {
    const source = ts.parseJsonText(lang + '.json', fs.readFileSync(path.join(root, 'locales', lang + '.json'), 'utf8'))
    function visit(node) {
      if (ts.isObjectLiteralExpression(node)) {
        const keys = node.properties.map(property => property.name.text)
        assert.equal(new Set(keys).size, keys.length, `${lang}: duplicate JSON keys`)
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
})
function loadResolver(storage) {
  const code = ts.transpileModule(fs.readFileSync(path.join(root, 'language.ts'), 'utf8'), {compilerOptions: {module: ts.ModuleKind.CommonJS}}).outputText
  const module = {exports:{}}
  runInSandbox(code, {module, exports:module.exports, localStorage:storage})
  return module.exports
}
test('English is used for system languages and legacy preferences', () => {
  const {resolveLanguage} = loadResolver({getItem:()=>null})
  assert.equal(resolveLanguage('en', ['zh-CN']), 'en')
  assert.equal(resolveLanguage('zh', ['zh-CN']), 'en')
  assert.equal(resolveLanguage('system', ['ar-SA', 'zh-TW']), 'en')
})
test('unavailable or corrupt storage falls back to system language', () => {
  assert.equal(loadResolver({getItem:()=>{throw Error('denied')}}).readPreference(), 'system')
  assert.equal(loadResolver({getItem:()=> 'unknown'}).readPreference(), 'system')
  assert.equal(loadResolver({getItem:()=> 'ko'}).readPreference(), 'system')
})
// Plan 1: the app always resolves to English (see the test above), so English is the catalog that ships.
test('the English catalog has every message, without Chinese, and keeps interpolation variables', () => {
  const placeholders = s => [...s.matchAll(/{{\s*([^}]+)\s*}}/g)].map(m=>m[1]).sort()
  for (const [key, value] of Object.entries(catalogs.en)) {
    assert.ok(value.trim(), key)
    assert.ok(!/[一-鿿]/.test(value), 'Chinese in English catalog: ' + key)
    if (!/^[\w.-]+$/.test(key)) assert.deepEqual(placeholders(value), placeholders(key), key)
  }
})
test('language changes update lookups without changing interpolated user content', async () => {
  const instance=createInstance()
  await instance.init({resources:Object.fromEntries(langs.map(l=>[l,{translation:catalogs[l]}])),lng:'en',fallbackLng:'en',keySeparator:false,nsSeparator:false,interpolation:{escapeValue:false}})
  assert.equal(instance.t("My projects"), 'My projects')
  const userTitle='<img src=x> 原始标题 & título'
  for (const lang of langs) {
    await instance.changeLanguage(lang)
    assert.equal(instance.t("My projects"), catalogs[lang]["My projects"])
    assert.ok(instance.t("Deleted {{value1}}", {value1:userTitle}).includes(userTitle))
    for (const count of [0,1,2,5,21]) assert.ok(instance.t("Clips: {{count}}",{count}).includes(String(count)))
  }
})
test('every static translation call has a catalog entry', () => {
  const scan = dir => fs.readdirSync(dir, {withFileTypes:true}).flatMap(e => e.isDirectory() ? scan(path.join(dir,e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir,e.name)] : [])
  for(const file of scan(path.join(__dirname,'../src'))) {
    const source=ts.createSourceFile(file,fs.readFileSync(file,'utf8'),ts.ScriptTarget.Latest,true)
    function visit(node){
      if(ts.isCallExpression(node)&&node.expression.getText(source)==='t'&&node.arguments.length&&ts.isStringLiteral(node.arguments[0])){
        const key=node.arguments[0].text
        assert.ok(Object.hasOwn(catalogs.en,key),file+': '+key)
      }
      ts.forEachChild(node,visit)
    }
    visit(source)
  }
})

test('Studio result states translate on language changes while retaining titles and version numbers', async () => {
  const instance=createInstance()
  await instance.init({resources:Object.fromEntries(langs.map(l=>[l,{translation:catalogs[l]}])),lng:'en',fallbackLng:'en',keySeparator:false,nsSeparator:false,interpolation:{escapeValue:false}})
  const sourceTitle='贴壁过弯 <V2> & café'
  const states=["Draft · Not exported","Queued","Exporting","Exported · Ready to download","Export failed","Edited · Export again","Export history","Publish this version"]
  for(const lang of ['en']) {
    await instance.changeLanguage(lang)
    for(const state of states) {
      assert.ok(Object.hasOwn(catalogs[lang],state), `${lang}: ${state}`)
      assert.equal(instance.t(state),catalogs[lang][state])
    }
    assert.ok(instance.t("Preview {{title}}",{title:sourceTitle}).includes(sourceTitle))
    assert.ok(instance.t("Exported video V{{revision}}",{revision:12}).includes('V12'))
    assert.ok(instance.t("Scenes: {{count}}",{count:3}).includes('3'))
  }
})

test('Studio UI has no untranslated static Chinese JSX or template strings', () => {
  const studio=path.join(__dirname,'../src/features/studio')
  for(const name of fs.readdirSync(studio).filter(n=>n.endsWith('.tsx'))) {
    const file=path.join(studio,name), source=ts.createSourceFile(file,fs.readFileSync(file,'utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX)
    function visit(node) {
      if(ts.isJsxText(node)) assert.ok(!/[\u4e00-\u9fff]/.test(node.text),`${name}: untranslated JSX ${node.text}`)
      if(ts.isJsxAttribute(node)&&node.initializer&&ts.isStringLiteral(node.initializer)) assert.ok(!/[\u4e00-\u9fff]/.test(node.initializer.text),`${name}: untranslated attribute ${node.initializer.text}`)
      if(ts.isTemplateExpression(node)) assert.ok(!/[\u4e00-\u9fff]/.test(node.head.text+node.templateSpans.map(s=>s.literal.text).join('')),`${name}: use interpolation for translated templates`)
      ts.forEachChild(node,visit)
    }
    visit(source)
  }
})

test('Studio dynamic label maps and validation messages have translations in all eight catalogs', () => {
  for(const name of ['types.ts','titlePresets.ts','PlanSummary.tsx']) {
    const file=path.join(__dirname,'../src/features/studio',name),source=ts.createSourceFile(file,fs.readFileSync(file,'utf8'),ts.ScriptTarget.Latest,true)
    function visit(node) {
      if(ts.isStringLiteral(node)&&/[\u4e00-\u9fff]/.test(node.text)&&!['简体中文','日本語'].includes(node.text)) {
        for(const lang of langs) {
          assert.ok(Object.hasOwn(catalogs[lang],node.text),`${name}: ${lang}: ${node.text}`)
          if(lang!=='zh') assert.notEqual(catalogs[lang][node.text],node.text,`${lang}: ${node.text}`)
        }
      }
      ts.forEachChild(node,visit)
    }
    visit(source)
  }
})

test('feedback dialog discloses developer delivery in every locale', () => {
  const key = "Your message and contact details are sent to the developers so they can reply and create a GitHub Issue."
  for (const lang of langs) {
    assert.ok(Object.hasOwn(catalogs[lang], key), `${lang}: ${key}`)
    assert.ok(catalogs[lang][key].trim(), `${lang}: ${key}`)
  }
  assert.ok(catalogs.zh[key].includes('GitHub Issue'))
  assert.ok(catalogs.en[key].includes('GitHub Issue'))
})

test('feedback disclosure tells every locale that send goes through PostHog', () => {
  const keys = [
    "Received. This note goes to PostHog first, then appears publicly on GitHub.",
    "After you send, this goes to PostHog first, then appears on GitHub; your email stays private.",
    "Contact (optional email, sent via PostHog only, not published)",
    "Write a short note in the app. It goes to PostHog first; bugs become GitHub Issues, ideas become Discussions.",
  ]
  for (const key of keys) {
    for (const lang of langs) {
      assert.ok(Object.hasOwn(catalogs[lang], key), `${lang}: ${key}`)
      assert.ok(catalogs[lang][key].includes('PostHog'), `${lang}: ${key}`)
    }
  }
})
