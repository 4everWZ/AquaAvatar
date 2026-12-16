import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')

test('the frontend, Tauri bundle, Cargo package and locked desktop binary share a version', () => {
  const { version } = JSON.parse(read('package.json'))
  const manifest = read('src-tauri/Cargo.toml').split('[package]')[1].split(/^\[/m)[0]
  const name = manifest.match(/^name\s*=\s*"([^"]+)"/m)[1]
  const locked = read('src-tauri/Cargo.lock').split('[[package]]')
    .find(entry => entry.match(/^name\s*=\s*"([^"]+)"/m)?.[1] === name)
  assert.ok(version && locked)
  assert.equal(JSON.parse(read('src-tauri/tauri.conf.json')).version, version)
  for (const source of [manifest, locked]) {
    assert.equal(source.match(/^version\s*=\s*"([^"]+)"/m)?.[1], version)
  }
})
