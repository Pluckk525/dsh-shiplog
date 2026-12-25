import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { runAction } from '../lib/github-action.js'

const run = promisify(execFile)
const git = (cwd, ...args) => run('git', ['-C', cwd, ...args], { windowsHide: true })

async function repository(t) {
  const repo = await mkdtemp(join(tmpdir(), 'shiplog-action-'))
  t.after(() => rm(repo, { recursive: true, force: true }))
  await git(repo, 'init', '-b', 'main')
  await git(repo, 'config', 'user.name', 'ShipLog Test')
  await git(repo, 'config', 'user.email', 'shiplog@example.invalid')
  await writeFile(join(repo, 'app.js'), 'export const value = 1\n')
  await git(repo, 'add', '.')
  await git(repo, 'commit', '-m', 'feat: initial app')
  const base = (await git(repo, 'rev-parse', 'HEAD')).stdout.trim()
  await writeFile(join(repo, 'app.js'), 'export const value = 2\n')
  await git(repo, 'add', '.')
  await git(repo, 'commit', '-m', 'feat: update app value')
  return { repo, base }
}

test('GitHub Action writes localized docs, manifest, outputs, and job summary', async t => {
  const { repo, base } = await repository(t)
  const temp = await mkdtemp(join(tmpdir(), 'shiplog-action-output-'))
  t.after(() => rm(temp, { recursive: true, force: true }))
  const githubOutput = join(temp, 'github-output.txt')
  const summary = join(temp, 'summary.md')
  const lines = []
  const result = await runAction({
    GITHUB_WORKSPACE: repo,
    GITHUB_SHA: 'HEAD',
    GITHUB_OUTPUT: githubOutput,
    GITHUB_STEP_SUMMARY: summary,
    INPUT_MODE: 'release',
    INPUT_BASE: base,
    INPUT_HEAD: 'HEAD',
    INPUT_LOCALE: 'zh',
    INPUT_TITLE: 'Action test',
    INPUT_GOAL: 'Ship through GitHub Actions.',
    INPUT_SUMMARY: '## 已完成\n\n- 通过 Action 自动生成发布说明',
    INPUT_CHECKS: JSON.stringify([{ command: 'npm test', status: 'passed' }]),
    INPUT_OUTPUT_DIR: 'generated',
  }, { cwd: repo, stdout: text => lines.push(text) })
  assert.equal(result.payload.readiness.status, 'ready')
  assert.equal(result.files.length, 1)
  assert.match(result.files[0], /generated[\\/]action-test-release-notes\.md$/)
  assert.match(await readFile(result.files[0], 'utf8'), /## 本次亮点/)
  const manifest = JSON.parse(await readFile(result.manifest, 'utf8'))
  assert.equal(manifest.readiness.status, 'ready')
  const outputVars = await readFile(githubOutput, 'utf8')
  assert.match(outputVars, /readiness=ready/)
  assert.match(outputVars, /zh_release_path=/)
  const jobSummary = await readFile(summary, 'utf8')
  assert.match(jobSummary, /ShipLog — release readiness: `ready`/)
  assert.match(jobSummary, /action-test-release-notes\.md/)
  assert.match(lines.join(''), /readiness: ready/)
})

test('GitHub Action infers a pull-request range and PR title/body context', async t => {
  const { repo, base } = await repository(t)
  const temp = await mkdtemp(join(tmpdir(), 'shiplog-action-event-'))
  t.after(() => rm(temp, { recursive: true, force: true }))
  const eventPath = join(temp, 'event.json')
  const head = (await git(repo, 'rev-parse', 'HEAD')).stdout.trim()
  await writeFile(eventPath, JSON.stringify({
    pull_request: { title: 'Improve app value', body: 'Updates the exported value.', base: { sha: base }, head: { sha: head } },
  }))
  const result = await runAction({
    GITHUB_WORKSPACE: repo,
    GITHUB_EVENT_PATH: eventPath,
    INPUT_MODE: 'pr',
    INPUT_LOCALE: 'en',
    INPUT_OUTPUT_DIR: 'out-pr',
  }, { cwd: repo, stdout: () => {} })
  assert.equal(result.payload.readiness.status, 'review')
  assert.match(result.selected.documents.en.pr.markdown, /Updates the exported value/)
  assert.ok(result.payload.readiness.issues.some(issue => issue.code === 'no-checks'))
})
