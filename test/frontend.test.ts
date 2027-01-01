import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { parseSettings } from '../src/config.ts'
import { buildFrontend } from '../src/frontend.ts'
import { packageName, productName } from '../src/meta.ts'
import { cli, home } from './helpers.ts'

const html = '<html><body><div id="root"></div></body></html>'
const asset = Buffer.from([0, 1, 255])
const base = ['apps', 'server', 'dist', 'client']

function archive(file: string, extra = {}, page = html) {
  const files = {
    'index.html': { size: page.length, offset: '0' },
    assets: { files: { 'file.bin': { size: asset.length, offset: String(page.length) } } },
    ...extra,
  }
  const tree = base.reduceRight<object>((child, name) => ({ files: { [name]: child } }), { files })
  const json = Buffer.from(JSON.stringify(tree))
  const size = 8 + Math.ceil(json.length / 4) * 4
  const header = Buffer.alloc(8 + size)
  ;[4, size, size - 4, json.length].forEach((value, i) => header.writeUInt32LE(value, 4 * i))
  json.copy(header, 16)
  writeFileSync(file, Buffer.concat([header, Buffer.from(page), asset]))
}

test('Copy packed and unpacked files and refresh only a marked frontend', t => {
  const { folder } = home(t)
  const source = join(folder, 'app.asar')
  const unpacked = join(source + '.unpacked', ...base)
  mkdirSync(unpacked, { recursive: true })
  writeFileSync(join(unpacked, 'extra'), asset)
  archive(source, { extra: { size: 3, unpacked: true } })
  const out = join(folder, 'custom')
  const index = () => readFileSync(join(out, 'index.html'), 'utf8')
  buildFrontend(out, 51001, source)
  assert.deepEqual(readFileSync(join(out, 'assets/file.bin')), asset)
  assert.deepEqual(readFileSync(join(out, 'extra')), asset)
  assert.ok(index().includes(productName))
  assert.match(index(), /http:\/\/127\.0\.0\.1:51001\/\?t3/)
  assert.match(index(), /<iframe[^>]+>[\s\S]+<\/script>\s*<\/body>/)
  archive(source)
  buildFrontend(out, 51002, source)
  assert.equal(existsSync(join(out, 'extra')), false)
  assert.match(index(), /:51002/)
  assert.doesNotMatch(index(), /:51001|\{\{/)
  const alias = join(folder, 'alias')
  symlinkSync(out, alias)
  assert.throws(() => buildFrontend(alias, 51003, source), /Refusing/)
  const marker = join(out, '.' + packageName + '-t3-frontend')
  const original = join(folder, 'original')
  writeFileSync(original, readFileSync(marker))
  writeFileSync(marker, 'other')
  assert.throws(() => buildFrontend(out, 51003, source), /Refusing/)
  unlinkSync(marker)
  symlinkSync(original, marker)
  assert.throws(() => buildFrontend(out, 51003, source), /Refusing/)
  unlinkSync(marker)
  assert.throws(() => buildFrontend(out, 51003, source), /Refusing/)
  assert.match(index(), /:51002/)
})

test('Malformed archives and escaping paths leave the previous copy intact', t => {
  const { folder } = home(t)
  const source = join(folder, 'app.asar')
  const out = join(folder, 'custom')
  archive(source)
  buildFrontend(out, 51001, source)
  const old = readFileSync(join(out, 'index.html'))
  const unpacked = join(source + '.unpacked', ...base)
  mkdirSync(unpacked, { recursive: true })
  symlinkSync(source, join(unpacked, 'escape'))
  const entries = readdirSync(folder)
  function fails() {
    assert.throws(() => buildFrontend(out, 51002, source))
    assert.deepEqual(readFileSync(join(out, 'index.html')), old)
    assert.deepEqual(readdirSync(folder), entries)
  }
  for (const name of ['.', '..', '../escape', '/absolute', 'x/y', 'x\\y', 'x\0y']) {
    archive(source, { [name]: { size: 1, offset: '0' } })
    fails()
  }
  for (const entry of [{ link: 'index.html' }, { size: 2, offset: '999999' }, { size: -1, offset: '1' },
    { size: 3, unpacked: true }, { size: 1, offset: '-1' }]) {
    archive(source, { escape: entry })
    fails()
  }
  archive(source, {}, '<body></body>')
  fails()
  writeFileSync(source, 'short')
  fails()
})

test('The CLI checks arguments and the embedding switch must be boolean', async t => {
  const { env } = home(t)
  assert.equal((await cli(env, ['t3-frontend', 'one', 'two'])).code, 2)
  assert.equal((await cli(env, ['t3-frontend', '--demo'])).code, 2)
  assert.match((await cli(env, ['--help'])).stdout, /t3-frontend \[folder\]/)
  assert.throws(() => parseSettings('{"groups":[],"t3Frontend":"true"}'), /t3Frontend/)
})
