// Standalone WebGL benchmark. This server only exposes a small, explicit
// module list and uses a fresh throwaway profile, never the desktop build.
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { stripTypeScriptTypes } from 'node:module'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { validateSpriteManifest } from '../../packages/engine/sprite-manifest.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const localKey = process.argv[2] === '--q03' ? crypto.randomUUID() : null
const baseline = localKey ? null : process.argv[2]
if (baseline && !/^[a-f0-9]{7,40}$/.test(baseline)) throw Error('Expected a local baseline commit ID')
// Optional staged art, never an installed pack or running desktop profile.
// Neither the URL nor manifest can choose filesystem paths.
async function readingPack() {
  const directory = join(root, '.local/sprite-pack-03/full/q/sprite')
  const raw = await readFile(join(directory, 'manifest.json'), 'utf8')
  const manifest = validateSpriteManifest(JSON.parse(raw), 'q')
  const sources = {}
  for (const file of ['idle.webp', 'read.webp', 'face-front.webp', 'face-reading.webp']) {
    sources[file] = 'data:image/webp;base64,' + await readFile(join(directory, file), 'base64')
  }
  return { manifest, sources }
}
const temporary = join(root, 'tmp')
const browser = [
  process.env.AQUA_TEST_BROWSER,
  join(process.env.ProgramFiles ?? '', 'Google/Chrome/Application/chrome.exe'),
  join(process.env['ProgramFiles(x86)'] ?? '', 'Microsoft/Edge/Application/msedge.exe'),
].find(path => path && existsSync(path))
if (!browser) throw Error('Set AQUA_TEST_BROWSER to a Chromium executable')
const paths = new Set([
  ...['assets', 'index', 'mesh', 'plugins', 'renderer', 'locomotion', 'sprite-manifest']
    .map(name => '/packages/engine/' + name + '.mjs'),
  '/plugins/behavior/index.mjs', '/plugins/sprite-pet/index.mjs',
  '/plugins/reading-attention/index.mjs',
  '/apps/desktop-v2/src/geometry.ts', '/tools/perf/read-scene.mjs',
  '/apps/desktop-v2/src/life.ts', '/packages/contracts/bedtime.json',
])
const done = Promise.withResolvers()
const server = createServer(async (request, response) => {
  try {
    const path = request.url
    if (localKey && path === '/pack' && request.headers['x-local-key'] === localKey) {
      const pack = await readingPack()
      response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      response.end(JSON.stringify(pack))
      return
    }
    if (request.method === 'POST' && path === '/report') {
      let data = ''
      for await (const chunk of request) {
        data += chunk
        if (data.length > 16384) throw Error('Oversize benchmark report')
      }
      response.end()
      const result = JSON.parse(data)
      if (result.error) done.reject(new Error(result.error))
      else done.resolve(result)
      return
    }
    if (path !== '/' && !paths.has(path)) {
      response.writeHead(404).end()
      return
    }
    response.writeHead(200, {
      'Content-Type': path === '/' ? 'text/html' : path.endsWith('.json') ? 'application/json' : 'text/javascript',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    })
    if (path === '/') {
      response.end('<script type="module">import("/tools/perf/read-scene.mjs").then(m=>m.measure(' +
        !baseline + ')).catch(error=>fetch("/report",{method:"POST",body:JSON.stringify({error:error.message})}))</script>')
    } else {
      const code = baseline && !path.startsWith('/tools/perf/')
        ? execFileSync('git', ['show', baseline + ':' + path.slice(1)], { cwd: root, encoding: 'utf8', windowsHide: true })
        : await readFile(join(root, path), 'utf8')
      response.end(path.endsWith('.ts') ? stripTypeScriptTypes(code) : code)
    }
  } catch (error) {
    response.end()
    done.reject(error)
  }
})

await mkdir(temporary, { recursive: true })
const profile = await mkdtemp(join(temporary, 'read-webgl-'))
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const child = spawn(browser, [
  '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
  '--disable-sync', '--disable-extensions', '--user-data-dir=' + profile,
  'http://127.0.0.1:' + server.address().port + '/' + (localKey ? '#' + localKey : ''),
], { windowsHide: true, stdio: 'ignore' })
const closed = once(child, 'exit')
closed.then(() => done.reject(new Error('Browser exited before reporting')), done.reject)
const timeout = setTimeout(() => done.reject(new Error('No benchmark report')), 100000)
try {
  console.log(JSON.stringify({ baseline, ...await done.promise }, null, 2))
} finally {
  clearTimeout(timeout)
  server.close()
  child.kill()
  await closed
  await rm(profile, { recursive: true, force: true, maxRetries: 8 })
}
