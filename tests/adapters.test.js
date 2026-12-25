import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { buildGitInput, createSimpleInput, selectDocuments } from '../lib/adapters.js'
import { buildShipLogFromInput } from '../lib/core.js'

const run = promisify(execFile)
const git = (cwd, ...args) => run('git', ['-C', cwd, ...args], { windowsHide: true })

async function repository(t) {
  const dir = await mkdtemp(join(tmpdir(), 'shiplog-adapter-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await git(dir, 'init', '-b', 'main')
  await git(dir, 'config', 'user.name', 'ShipLog Test')
  await git(dir, 'config', 'user.email', 'shiplog@example.invalid')
  await writeFile(join(dir, 'app.js'), 'export const value = 1\n')
  await git(dir, 'add', '.')
  await git(dir, 'commit', '-m', 'feat: add app')
  await git(dir, 'tag', 'v0.1.0')
  await writeFile(join(dir, 'app.js'), 'export const value = 2\n')
  await git(dir, 'add', '.')
  await git(dir, 'commit', '-m', 'feat: update app value')
  return dir
}

test('simple input normalizes plain AI summaries, checks, and files', () => {
  const input = createSimpleInput({
    title: 'Adapter test',
    goal: 'Make adapters consistent',
    summary: 'Implemented the adapter.',
    files: ['src/a.js', { path: 'README.md', status: 'modified' }],
    checks: [{ command: 'npm test', status: 'passed' }],
  })
  assert.equal(input.schemaVersion, 1)
  assert.equal(input.changeSummary.events, 2)
  assert.equal(input.files[0].attributed, true)
  const payload = buildShipLogFromInput(input)
  assert.equal(payload.readiness.status, 'ready')
  assert.match(payload.documents.en.pr.markdown, /Implemented the adapter/)
  assert.equal(createSimpleInput(input), input)
})

test('committed Git input is attributed while working-tree input stays unattributed', async t => {
  const repo = await repository(t)
  const range = await buildGitInput({
    repoPath: repo,
    summary: 'Updated the app value and records.',
    checks: [{ command: 'npm test', status: 'passed' }],
  })
  assert.equal(range.files[0].path, 'app.js')
  assert.equal(range.files[0].attributed, true)
  const payload = buildShipLogFromInput(range)
  assert.equal(payload.readiness.status, 'ready')
  assert.match(payload.documents.en.release.markdown, /Updated the app value/)
  assert.doesNotMatch(payload.documents.en.pr.markdown, /may predate it/)

  await writeFile(join(repo, 'untracked.txt'), 'new\n')
  const working = await buildGitInput({ repoPath: repo, workingTree: true })
  assert.equal(working.files[0].attributed, false)
  const workingPayload = buildShipLogFromInput(working)
  assert.equal(workingPayload.readiness.status, 'review')
  assert.ok(workingPayload.readiness.issues.some(issue => issue.code === 'unattributed-changes'))
  assert.match(workingPayload.documents.en.pr.markdown, /may predate it/)
})

test('selectDocuments limits templates and locales without losing readiness', () => {
  const payload = buildShipLogFromInput(createSimpleInput({
    title: 'Filter test', summary: 'Added one feature.',
    files: ['index.js'], checks: [{ command: 'npm test', status: 'passed' }],
  }))
  const selected = selectDocuments(payload, { template: 'release', locale: 'zh' })
  assert.deepEqual(Object.keys(selected.documents), ['zh'])
  assert.deepEqual(Object.keys(selected.documents.zh), ['release'])
  assert.equal(selected.readiness.status, 'ready')
  assert.throws(() => selectDocuments(payload, { template: 'other' }), /Unknown ShipLog template/)
})
