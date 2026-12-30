import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { languages } from '../public/languages.js'
import { commandName, packageName, version } from '../src/meta.ts'
import { home, root, settled, start } from './helpers.ts'

test('The packed package installs into an empty folder and runs as plain JavaScript', async t => {
  const { folder, env } = home(t)
  const npm = (args: string[], cwd: string) => execFileSync('npm', args, {
    cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000,
    env: { ...process.env, npm_config_cache: join(folder, 'npm-cache'), npm_config_update_notifier: 'false' },
  })
  const [packed] = JSON.parse(npm(['pack', '--json', '--pack-destination', folder], root))
  const files: string[] = packed.files.map((file: { path: string }) => file.path)
  assert.ok(files.includes('dist/main.js') && files.includes('public/index.html') && files.includes('LICENSE'))
  assert.deepEqual(files.filter(file => /^(src|test|scripts|\.local|docs)\/|(?<!\.d)\.ts$/.test(file)), [])
  writeFileSync(join(folder, 'package.json'), '{"private":true}')
  npm(['install', '--offline', '--no-audit', '--no-fund', join(folder, packed.filename)], folder)
  // No runtime dependencies came along.
  assert.deepEqual(readdirSync(join(folder, 'node_modules')).filter(name => !name.startsWith('.')), [packageName])
  const bin = join(folder, 'node_modules/.bin', commandName)
  assert.ok(existsSync(bin))
  const run = { ...env, PATH: process.execPath.replace(/\/node$/, '') }
  assert.equal(execFileSync(bin, ['--version'], { env: run, encoding: 'utf8' }), version + '\n')
  mkdirSync(join(folder, 'code', 'Art', 'shop', '.git'), { recursive: true })
  assert.match(execFileSync(bin, ['init', 'code', '--yes'], {
    env: run, cwd: folder, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }), /shop[\s\S]*Saved/)
  assert.match(execFileSync('npx', ['--offline', packageName, '--help'], {
    cwd: folder, encoding: 'utf8', env: { ...process.env, npm_config_cache: join(folder, 'npm-cache') },
  }), /Usage:/)
  const { origin } = await start(t, env, ['--demo'], join(folder, 'node_modules', packageName, 'dist/main.js'))
  assert.equal((await settled(origin)).data.demo, true)
  const assets = ['/', '/app.js', '/names.js', '/demo.js', '/links.js', '/style.css', '/theme.js', '/languages.js', '/i18n.js',
    '/icon.svg', '/icon-192.png', '/icon-512.png', '/apple-touch-icon.png', '/manifest.webmanifest']
  for (const path of assets) assert.equal((await fetch(origin + path)).status, 200)
  for (const code of Object.keys(languages)) {
    const response = await fetch(origin + '/locales/' + code + '.json')
    assert.match(response.headers.get('content-type')!, /^application\/json/)
    assert.ok((await response.json()).settings)
  }
})
