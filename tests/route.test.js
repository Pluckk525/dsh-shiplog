import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { createShipLogResponse } from '../lib/route.js'

const run = promisify(execFile)
const git = (cwd, ...args) => run('git', ['-C', cwd, ...args], { windowsHide: true })

function context(overrides = {}) {
  const services = {
    sessionQuery: {
      readSession: async () => ({ events: [{ type: 'session/title', data: { title: 'Route test' } }] }),
    },
    workspaceChanges: { summary: () => undefined },
    ...overrides,
  }
  return { get: name => services[name] }
}

test('validates sessionId and service availability', async () => {
  let response = await createShipLogResponse(context(), new Request('http://localhost/api/shiplog'))
  assert.equal(response.status, 400)
  response = await createShipLogResponse(
    context({ sessionQuery: undefined }),
    new Request('http://localhost/api/shiplog?sessionId=s'),
  )
  assert.equal(response.status, 500)
})

test('returns a bilingual payload and no-store header', async () => {
  const response = await createShipLogResponse(
    context(), new Request('http://localhost/api/shiplog?sessionId=session-1'),
  )
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  const payload = await response.json()
  assert.equal(payload.sessionId, 'session-1')
  assert.equal(payload.title, 'Route test')
  assert.ok(payload.documents.en.pr)
  assert.ok(payload.documents.zh.pr)
})

test('maps the stable missing-session error and sanitizes other failures', async () => {
  const missing = new Error('private path must not escape')
  missing.code = 'SESSION_QUERY_SESSION_NOT_FOUND'
  let response = await createShipLogResponse(context({
    sessionQuery: { readSession: async () => { throw missing } },
  }), new Request('http://localhost/api/shiplog?sessionId=missing'))
  assert.equal(response.status, 404)
  response = await createShipLogResponse(context({
    sessionQuery: { readSession: async () => { throw new Error('C:\\private\\session.jsonl') } },
  }), new Request('http://localhost/api/shiplog?sessionId=broken'))
  assert.equal(response.status, 500)
  assert.doesNotMatch(await response.text(), /private|session\.jsonl/)
})

test('keeps generation available when one change record cannot be read', async () => {
  const response = await createShipLogResponse(context({
    sessionQuery: {
      readSession: async () => ({
        events: [{ type: 'workspace/changes', seq: 4, data: { turn: 1 } }],
      }),
    },
    workspaceChanges: { summary: () => { throw new Error('expired') } },
  }), new Request('http://localhost/api/shiplog?sessionId=s'))
  assert.equal(response.status, 200)
  const payload = await response.json()
  assert.match(payload.documents.en.pr.markdown, /1 session change record\(s\) were unavailable/)
})

test('warns about missing older records even when newer files exist', async () => {
  const response = await createShipLogResponse(context({
    sessionQuery: {
      readSession: async () => ({
        events: [
          { type: 'workspace/changes', seq: 4, data: { turn: 1 } },
          { type: 'workspace/changes', seq: 8, data: { turn: 2 } },
        ],
      }),
    },
    workspaceChanges: {
      summary: (_sessionId, seq) => seq === 4
        ? undefined
        : { turn: 2, files: [{ path: 'new.js', display: 'new.js' }] },
    },
  }), new Request('http://localhost/api/shiplog?sessionId=s'))
  assert.equal(response.status, 200)
  const payload = await response.json()
  assert.match(payload.documents.en.pr.markdown, /`new\.js`/)
  assert.match(payload.documents.en.pr.markdown, /1 session change record\(s\) were unavailable/)
})

test('combines Session-recorded files with Git-only changes without misattributing them', async t => {
  const repo = await mkdtemp(join(tmpdir(), 'shiplog-route-git-'))
  t.after(() => rm(repo, { recursive: true, force: true }))
  await git(repo, 'init', '-b', 'main')
  await git(repo, 'config', 'user.name', 'ShipLog Test')
  await git(repo, 'config', 'user.email', 'shiplog@example.invalid')
  await writeFile(join(repo, 'app.js'), 'export const value = 1\n')
  await git(repo, 'add', '.')
  await git(repo, 'commit', '-m', 'feat: initial')
  await writeFile(join(repo, 'app.js'), 'export const value = 2\n')
  await writeFile(join(repo, 'local.txt'), 'not recorded in the session\n')
  const events = [
    { type: 'session/title', data: { title: 'Git evidence' } },
    { type: 'turn/start', data: { turn: 1 } },
    { type: 'user/message', surfaceOp: 'append', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'Update app.js' }] } },
    { type: 'assistant/message', surfaceOp: 'append', data: { message: { content: [{ type: 'text', text: 'Updated app.js.' }] } } },
    { type: 'workspace/changes', seq: 5, data: { turn: 1 } },
    { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
  ]
  const response = await createShipLogResponse(context({
    sessionQuery: { readSession: async () => ({ session: { cwd: repo }, events }) },
    workspaceChanges: {
      summary: () => ({ turn: 1, files: [{ path: 'app.js', display: 'app.js', added: 1, deleted: 1 }] }),
    },
  }), new Request('http://localhost/api/shiplog?sessionId=git-session'))
  assert.equal(response.status, 200)
  const payload = await response.json()
  assert.equal(payload.evidence.git.available, true)
  assert.equal(payload.stats.files, 2)
  assert.equal(payload.stats.recordedFiles, 1)
  assert.equal(payload.stats.unattributedFiles, 1)
  assert.equal(payload.readiness.status, 'review')
  assert.ok(payload.readiness.issues.some(issue => issue.code === 'unattributed-changes'))
  assert.match(payload.documents.en.pr.markdown, /`app\.js` — modified/)
  assert.match(payload.documents.en.pr.markdown, /`local\.txt` — added/)
  assert.match(payload.documents.en.pr.markdown, /not recorded by the selected session/)
})

test('only reads the latest workspace summary for a Turn and ignores superseded files', async () => {
  const reads = []
  const response = await createShipLogResponse(context({
    sessionQuery: {
      readSession: async () => ({
        events: [
          { type: 'turn/start', data: { turn: 1 } },
          { type: 'assistant/message', surfaceOp: 'append', data: { message: { content: [{ type: 'text', text: 'Worked and restored a temporary file.' }] } } },
          { type: 'workspace/changes', seq: 1, data: { turn: 1 } },
          { type: 'workspace/changes', seq: 2, data: { turn: 1 } },
          { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
        ],
      }),
    },
    workspaceChanges: {
      summary: (_sessionId, seq) => {
        reads.push(seq)
        return seq === 1
          ? { turn: 1, files: [{ path: 'temporary.txt', display: 'temporary.txt', added: 2, deleted: 0 }], total: 1 }
          : { turn: 1, files: [], total: 0 }
      },
    },
  }), new Request('http://localhost/api/shiplog?sessionId=s'))
  const payload = await response.json()
  assert.deepEqual(reads, [2])
  assert.equal(payload.stats.changeEvents, 1)
  assert.equal(payload.stats.changeRecords, 1)
  assert.equal(payload.stats.changeReadFailures, 0)
  assert.equal(payload.stats.files, 0)
  assert.doesNotMatch(payload.documents.en.pr.markdown, /temporary\.txt/)
  assert.ok(!payload.readiness.issues.some(issue => issue.code === 'unavailable-changes'))
})

test('merges Session files with Git evidence when the Session runs in a repository subdirectory', async t => {
  const repo = await mkdtemp(join(tmpdir(), 'shiplog-route-subdir-'))
  t.after(() => rm(repo, { recursive: true, force: true }))
  const cwd = join(repo, 'packages', 'app')
  await mkdir(cwd, { recursive: true })
  await git(repo, 'init', '-b', 'main')
  await git(repo, 'config', 'user.name', 'ShipLog Test')
  await git(repo, 'config', 'user.email', 'shiplog@example.invalid')
  await writeFile(join(cwd, 'a.txt'), 'first\n')
  await git(repo, 'add', '.')
  await git(repo, 'commit', '-m', 'feat: initial')
  await writeFile(join(cwd, 'a.txt'), 'second\n')
  const events = [
    { type: 'turn/start', data: { turn: 1 } },
    { type: 'assistant/message', surfaceOp: 'append', data: { message: { content: [{ type: 'text', text: 'Updated a.txt in the package.' }] } } },
    { type: 'workspace/changes', seq: 5, data: { turn: 1 } },
    { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
  ]
  const response = await createShipLogResponse(context({
    sessionQuery: { readSession: async () => ({ session: { cwd }, events }) },
    workspaceChanges: {
      summary: () => ({ turn: 1, cwd, files: [{ path: 'a.txt', display: 'a.txt', added: 1, deleted: 1 }], total: 1 }),
    },
  }), new Request('http://localhost/api/shiplog?sessionId=subdir-session'))
  const payload = await response.json()
  assert.equal(payload.evidence.git.available, true)
  assert.equal(payload.stats.files, 1)
  assert.equal(payload.stats.recordedFiles, 1)
  assert.equal(payload.stats.unattributedFiles, 0)
  assert.ok(!payload.readiness.issues.some(issue => issue.code === 'unattributed-changes'))
  assert.match(payload.documents.en.pr.markdown, /`a\.txt` — modified/)
  assert.doesNotMatch(payload.documents.en.pr.markdown, /packages\/app\/a\.txt/)
  assert.doesNotMatch(payload.documents.en.pr.markdown, /may predate it/)
})
