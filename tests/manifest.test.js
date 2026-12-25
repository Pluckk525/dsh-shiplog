import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const root = new URL('../', import.meta.url)

test('manifest exposes runtime, metadata, and a prerelease-compatible DSH range', async () => {
  const manifest = JSON.parse(await readFile(new URL('package.json', root), 'utf8'))
  assert.equal(manifest.name, 'dsh-shiplog')
  assert.equal(manifest.engines.dsh, '^0.3.0-rc.5')
  assert.equal(manifest.exports['.'], './index.js')
  assert.equal(manifest.exports['./client'], './client.js')
  assert.equal(manifest.exports['./icon'], './icon.svg')
  assert.ok(manifest.files.includes('lib'))
  assert.ok(manifest.files.includes('docs'))
  for (const locale of ['en', 'zh']) {
    const dictionary = JSON.parse(await readFile(new URL(`locale/${locale}.json`, root), 'utf8'))
    assert.equal(dictionary.meta.title, 'ShipLog')
    assert.match(dictionary.meta.description, /ShipLog/)
    assert.ok(dictionary.meta.description.length > 100)
  }
})

test('client uses only the supplied React module and owns its DOM writes', async () => {
  const source = await readFile(new URL('client.js', root), 'utf8')
  assert.doesNotMatch(source, /@deepseek-ai\/dsh-client-|document\.body|innerHTML|dangerouslySetInnerHTML/)
  assert.match(source, /target: 'sessionHeader'/)
  assert.match(source, /name: 'shell\.overlay'/)
  assert.match(source, /fetch\(`api\/shiplog\?/)
  assert.match(source, /role: 'dialog'/)
  assert.match(source, /['"]aria-modal['"]:\s*true/)
  assert.match(source, /prefers-reduced-motion/)
  assert.match(source, /moveTemplate\(key\)/)
  assert.match(source, /tabIndex: state\.template === template \? 0 : -1/)
  assert.match(source, /previousFocus/)
  assert.match(source, /未命名 PR/)
  assert.match(source, /htmlFor: 'dsh-shiplog-pr-title'/)
  assert.match(source, /id: 'dsh-shiplog-pr-title'/)
  assert.match(source, /requestClose\(\)/)
  assert.match(source, /confirmClose/)
})

test('ships real localized detail documents and bounded preview artwork', async () => {
  for (const name of ['DETAIL.md', 'DETAIL.zh.md']) {
    const detail = await readFile(new URL(`docs/${name}`, root), 'utf8')
    assert.match(detail, /^!\[[^\]]+\]\(preview\.svg\)\n?$/u)
  }
  const svg = await readFile(new URL('docs/preview.svg', root), 'utf8')
  assert.match(svg, /width="640" height="300" viewBox="0 0 640 300"/)
  assert.match(svg, /<image href="data:image\/png;base64,/)
  assert.doesNotMatch(svg, /<(?:script|style|text|foreignObject|animate)\b/i)
  assert.ok(Buffer.byteLength(svg) < 1024 * 1024)
  const png = await readFile(new URL('docs/preview.png', root))
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10])
})
