import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, rm, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { EMPTY_TREE_SHA256, readGitRange, readGitWorkingTree } from '../lib/git.js'

const run = promisify(execFile)
const git = (cwd, ...args) => run('git', ['-C', cwd, ...args], { windowsHide: true })

async function repository(t) {
  const dir = await mkdtemp(join(tmpdir(), 'shiplog-git-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await git(dir, 'init', '-b', 'main')
  await git(dir, 'config', 'user.name', 'ShipLog Test')
  await git(dir, 'config', 'user.email', 'shiplog@example.invalid')
  await writeFile(join(dir, 'a.txt'), 'one\n')
  await git(dir, 'add', 'a.txt')
  await git(dir, 'commit', '-m', 'feat: first change')
  await git(dir, 'tag', 'v0.1.0')
  await writeFile(join(dir, 'a.txt'), 'one\ntwo\n')
  await writeFile(join(dir, 'b.txt'), 'new\n')
  await git(dir, 'add', '.')
  await git(dir, 'commit', '-m', 'fix: improve behavior')
  return dir
}

test('reads committed ranges and defaults to the last reachable tag', async t => {
  const dir = await repository(t)
  const evidence = await readGitRange(dir)
  assert.equal(evidence.available, true)
  assert.match(evidence.fromRef, /^[0-9a-f]{40}$/)
  assert.equal((await git(dir, 'rev-parse', 'v0.1.0')).stdout.trim(), evidence.fromRef)
  assert.equal(evidence.mode, 'range')
  assert.deepEqual(evidence.files.map(file => [file.path, file.status, file.attributed]), [
    ['a.txt', 'modified', true],
    ['b.txt', 'added', true],
  ])
  assert.deepEqual(evidence.commits, ['fix: improve behavior'])
  assert.ok(evidence.files.every(file => file.sources.includes('git-diff')))
})

test('reads working-tree additions, modifications, and deletions without writing Git state', async t => {
  const dir = await repository(t)
  await writeFile(join(dir, 'a.txt'), 'one\ntwo\nthree\n')
  await unlink(join(dir, 'b.txt'))
  await writeFile(join(dir, 'c.txt'), 'untracked\n')
  const before = (await git(dir, 'status', '--porcelain=v1')).stdout
  const evidence = await readGitWorkingTree(dir)
  const after = (await git(dir, 'status', '--porcelain=v1')).stdout
  assert.equal(evidence.available, true)
  assert.equal(evidence.mode, 'working-tree')
  assert.equal(before, after)
  assert.deepEqual(evidence.files.map(file => [file.path, file.status]), [
    ['a.txt', 'modified'], ['b.txt', 'deleted'], ['c.txt', 'added'],
  ])
})

test('reports non-repositories and invalid refs explicitly', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'shiplog-not-git-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const evidence = await readGitWorkingTree(dir)
  assert.equal(evidence.available, false)
  assert.equal(evidence.reason, 'not-a-repository')
  await assert.rejects(() => readGitRange(dir), error => error.code === 'SHIPLOG_NOT_GIT_REPOSITORY')
  const repo = await repository(t)
  await assert.rejects(() => readGitRange(repo, { fromRef: 'not-a-real-ref' }), error => error.code === 'SHIPLOG_INVALID_REF')
})

test('uses the correct empty tree for a tagless SHA-256 repository', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'shiplog-git-sha256-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  try {
    await git(dir, 'init', '--object-format=sha256', '-b', 'main')
  } catch {
    t.skip('installed Git does not support --object-format=sha256')
    return
  }
  await git(dir, 'config', 'user.name', 'ShipLog Test')
  await git(dir, 'config', 'user.email', 'shiplog@example.invalid')
  await writeFile(join(dir, 'root.txt'), 'sha256\n')
  await git(dir, 'add', 'root.txt')
  await git(dir, 'commit', '-m', 'feat: initial sha256 commit')
  const evidence = await readGitRange(dir)
  assert.equal(evidence.fromRef, EMPTY_TREE_SHA256)
  assert.deepEqual(evidence.files.map(file => [file.path, file.status]), [['root.txt', 'added']])
  assert.deepEqual(evidence.commits, ['feat: initial sha256 commit'])
})
