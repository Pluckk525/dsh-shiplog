import assert from 'node:assert/strict'
import { spawnSync, execFile } from 'node:child_process'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { runCli } from '../lib/cli.js'

const run = promisify(execFile)
const git = (cwd, ...args) => run('git', ['-C', cwd, ...args], { windowsHide: true })
const bin = fileURLToPath(new URL('../bin/shiplog.js', import.meta.url))

async function invoke(argv, options = {}) {
  let stdout = ''
  let stderr = ''
  const code = await runCli(argv, {
    cwd: options.cwd,
    stdout: text => { stdout += text },
    stderr: text => { stderr += text },
    readStdin: async () => options.stdin ?? '',
  })
  return { code, stdout, stderr }
}

const input = {
  schemaVersion: 1,
  sessionId: 'cli-session',
  title: 'CLI evidence',
  goal: 'Make the CLI useful.',
  response: '## Completed\n\n- Added the CLI\n- Added readiness checks',
  files: [{ path: 'bin/shiplog.js', status: 'added', attributed: true }],
  checks: [{ command: 'npm test', status: 'passed' }],
  changeSummary: { events: 1, records: 1, unavailable: 0 },
}

test('CLI exposes help/version and runs through its bin entry', async () => {
  assert.match((await invoke(['--help'])).stdout, /Usage:/)
  assert.equal((await invoke(['--version'])).stdout.trim(), '0.2.0')
  const child = spawnSync(process.execPath, [bin, '--version'], { encoding: 'utf8', windowsHide: true })
  assert.equal(child.status, 0)
  assert.equal(child.stdout.trim(), '0.2.0')
})

test('CLI reads normalized input from file/stdin and renders localized Markdown', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'shiplog-cli-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await writeFile(join(dir, 'input.json'), JSON.stringify(input))
  const fromFile = await invoke(['pr', '--input', 'input.json', '--locale', 'zh'], { cwd: dir })
  assert.equal(fromFile.code, 0)
  assert.match(fromFile.stdout, /^## 变更摘要/)
  assert.match(fromFile.stdout, /- Added the CLI/)
  assert.match(fromFile.stdout, /## 发布检查/)
  const fromStdin = await invoke(['generate', '--input', '-', '--locale', 'en'], { stdin: JSON.stringify(input) })
  assert.match(fromStdin.stdout, /<!-- shiplog:en:pr -->/)
  assert.match(fromStdin.stdout, /<!-- shiplog:en:release -->/)
  assert.match(fromStdin.stdout, /<!-- shiplog:en:handoff -->/)
})

test('CLI output-dir writes all selected locales plus a manifest', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'shiplog-cli-output-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await writeFile(join(dir, 'input.json'), JSON.stringify(input))
  const result = await invoke(['generate', '--input', 'input.json', '--locale', 'both', '--output-dir', 'out'], { cwd: dir })
  assert.equal(result.code, 0)
  assert.match(result.stdout, /wrote 7 document\(s\)/)
  assert.deepEqual((await readdir(join(dir, 'out', 'en'))).sort(), [
    'cli-evidence-handoff.md', 'cli-evidence-pr.md', 'cli-evidence-release-notes.md',
  ])
  assert.equal((await readdir(join(dir, 'out', 'zh'))).length, 3)
  const manifest = JSON.parse(await readFile(join(dir, 'out', 'shiplog.json'), 'utf8'))
  assert.equal(manifest.readiness.status, 'ready')
})

test('CLI readiness exit code can gate automation', async () => {
  const failing = { ...input, checks: [{ command: 'npm run build', status: 'failed' }] }
  const result = await invoke(['readiness', '--input', '-', '--fail-on', 'needs-work'], { stdin: JSON.stringify(failing) })
  assert.equal(result.code, 2)
  assert.match(result.stdout, /Release readiness: needs-work/)
  assert.match(result.stdout, /failed-checks \(1\)/)
  const json = await invoke(['readiness', '--input', '-', '--json'], { stdin: JSON.stringify(failing) })
  assert.equal(JSON.parse(json.stdout).readiness.status, 'needs-work')
  await assert.rejects(() => invoke(['pr', '--check', 'missing-status']), /--check must use/)
})

test('CLI reads an attributed committed Git range and records checks', async t => {
  const repo = await mkdtemp(join(tmpdir(), 'shiplog-cli-git-'))
  t.after(() => rm(repo, { recursive: true, force: true }))
  await git(repo, 'init', '-b', 'main')
  await git(repo, 'config', 'user.name', 'ShipLog Test')
  await git(repo, 'config', 'user.email', 'shiplog@example.invalid')
  await writeFile(join(repo, 'app.js'), 'export const value = 1\n')
  await git(repo, 'add', '.')
  await git(repo, 'commit', '-m', 'feat: initial app')
  await git(repo, 'tag', 'v0.1.0')
  await writeFile(join(repo, 'app.js'), 'export const value = 2\n')
  await git(repo, 'add', '.')
  await git(repo, 'commit', '-m', 'feat: update app value')
  const result = await invoke([
    'release', '--repo', repo, '--from', 'v0.1.0', '--to', 'HEAD',
    '--title', 'CLI Release', '--check', 'npm test=passed', '--locale', 'en',
  ])
  assert.equal(result.code, 0)
  assert.match(result.stdout, /^# CLI Release — Release notes/)
  assert.match(result.stdout, /`app\.js` — modified/)
  assert.match(result.stdout, /`npm test` \| ✅ passed/)
  assert.match(result.stdout, /Updated app value|update app value/i)
})
