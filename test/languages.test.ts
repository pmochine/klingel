import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { browserLanguage, languages } from '../public/languages.js'

const folder = new URL('../public/locales/', import.meta.url)
const file = (code: string): Record<string, string> =>
  JSON.parse(readFileSync(new URL(code + '.json', folder), 'utf8'))
const english = file('en')
const keys = Object.keys(english).sort()
const placeholders = (value: string) => (value.match(/\{\w+\}/g) ?? []).sort()

test('Every language has the same plain strings and placeholders as English', () => {
  assert.deepEqual(readdirSync(folder).filter(name => name.endsWith('.json')).sort(),
    Object.keys(languages).map(code => code + '.json').sort())
  for (const code of Object.keys(languages)) {
    const words = file(code)
    assert.deepEqual(Object.keys(words).sort(), keys, code)
    for (const key of keys) {
      const value = words[key]!
      const where = code + '.' + key
      assert.ok(typeof value === 'string' && value.trim(), where)
      assert.deepEqual(placeholders(value), placeholders(english[key]!), where)
      assert.doesNotMatch(value.replace(/\{\w+\}/g, ''), /[{}<>]/, where)
    }
  }
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8')
  for (const [, key] of html.matchAll(/data-(?:label|i18n)="(\w+)"/g)) assert.ok(keys.includes(key!), key)
})

test('Browser language matching handles regions, preferences and English fallback', () => {
  for (const code of Object.keys(languages)) assert.equal(browserLanguage([code]), code)
  assert.equal(browserLanguage(['fi-FI', 'de-AT', 'fr']), 'de')
  assert.equal(browserLanguage(['pt']), 'pt-BR')
  assert.equal(browserLanguage(['zh-Hans-CN']), 'zh-CN')
  assert.equal(browserLanguage(['ja-JP']), 'ja')
  assert.equal(browserLanguage(['ar-EG']), 'ar')
  assert.equal(browserLanguage(['sv-SE']), 'en')
  assert.equal(browserLanguage([]), 'en')
})
