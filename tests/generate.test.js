import assert from 'node:assert/strict'
import test from 'node:test'
import { buildShipLog, redactSensitive } from '../lib/generate.js'

function message(type, data, surfaceOp = 'append') {
  return { type, data, surfaceOp }
}

function fixtureEvents() {
  return [
    message('session/title', { title: 'Add session export' }),
    message('turn/start', { turn: 1 }),
    message('user/message', {
      source: { kind: 'user' },
      content: [{ type: 'text', text: 'Create a local export plugin with API key=super-secret-value' }],
    }),
    message('user/message', {
      source: { kind: 'context' },
      content: [{ type: 'text', text: 'Injected context must not become the goal' }],
    }),
    message('tool/call', {
      callId: 'call-1', name: 'pwsh',
      arguments: JSON.stringify({ command: 'npm test' }),
    }),
    message('tool/result', {
      message: { toolCallId: 'call-1', isError: false, content: [{ type: 'text', text: 'ok\n[exit code: 0]' }] },
    }),
    message('tool/call', {
      callId: 'call-2', name: 'bash',
      arguments: JSON.stringify({ command: 'npm run build' }),
    }),
    message('tool/result', {
      message: { toolCallId: 'call-2', isError: false, content: [{ type: 'text', text: '[exit code: 1]' }] },
    }),
    message('tool/call', {
      callId: 'call-3', name: 'web_search',
      arguments: JSON.stringify({ command: 'pytest' }),
    }),
    message('assistant/message', {
      message: { content: [{ type: 'text', text: 'Implemented the exporter and added tests.' }] },
    }),
    message('workspace/changes', { turn: 1 }),
    message('turn/end', { turn: 1, reason: { kind: 'completed' } }),
  ]
}

const changes = [{
  turn: 1,
  files: [
    { path: 'index.js', display: 'index.js', added: 20, deleted: 2 },
    { path: 'README.md', display: 'README.md', added: 10, deleted: 0 },
  ],
}]

test('builds bounded bilingual documents from durable session records', () => {
  const payload = buildShipLog({
    sessionId: 'session-123', events: fixtureEvents(), changes,
    generatedAt: '2026-12-26T00:00:00.000Z',
  })
  assert.equal(payload.schemaVersion, 2)
  assert.equal(payload.title, 'Add session export')
  assert.deepEqual(payload.stats, {
    turns: 1, files: 2, recordedFiles: 2, unattributedFiles: 0,
    omittedFiles: 0, sourceOmittedFiles: 0,
    checks: 2, passed: 1, failed: 1, unknown: 0,
    changeEvents: 1, changeRecords: 1, changeReadFailures: 0, redactions: 1,
  })
  assert.match(payload.documents.en.pr.markdown, /Implemented the exporter/)
  assert.match(payload.documents.en.pr.markdown, /`index\.js`/)
  assert.match(payload.documents.en.pr.markdown, /`npm test` \| ✅ passed/)
  assert.match(payload.documents.en.pr.markdown, /`npm run build` \| ❌ failed/)
  assert.doesNotMatch(payload.documents.en.pr.markdown, /web_search|Injected context/)
  assert.match(payload.documents.zh.handoff.markdown, /## 目标/)
  assert.match(payload.documents.zh.handoff.markdown, /API key=\[redacted\]/i)
  assert.match(payload.documents.zh.handoff.markdown, /session-123/)
  assert.ok(Object.values(payload.documents.en).every(document => document.markdown.endsWith('\n')))
})

test('deduplicates files and repeated checks without claiming empty history is verified', () => {
  const events = fixtureEvents()
  const payload = buildShipLog({
    sessionId: 's', events: [...events, ...events], changes: [...changes, ...changes],
  })
  assert.equal(payload.stats.files, 2)
  assert.equal(payload.stats.checks, 2)
  const empty = buildShipLog({ sessionId: 'empty', events: [] })
  assert.match(empty.documents.en.pr.markdown, /No summary was recorded/)
  assert.match(empty.documents.en.pr.markdown, /does not prove the workspace is unchanged/)
  assert.match(empty.documents.en.pr.markdown, /No recognizable test/)
})

test('uses only append messages and ignores assistant replies containing tool calls', () => {
  const events = [
    message('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'goal' }] }),
    message('assistant/message', {
      message: { content: [{ type: 'text', text: 'interim' }, { type: 'tool-call', name: 'x' }] },
    }),
    message('assistant/message', {
      message: { content: [{ type: 'text', text: 'replacement must not win' }] },
    }, 'replace'),
  ]
  const payload = buildShipLog({ sessionId: 's', events })
  assert.match(payload.documents.en.pr.markdown, /## Summary\n\n- goal/)
  assert.doesNotMatch(payload.documents.en.pr.markdown, /replacement must not win|interim/)
})

test('redacts common tokens while retaining ordinary prose', () => {
  const input = 'token sk-abcdefghijklmnopqrstuvwxyz and Bearer abcdefghijklmnopqrstuvwxyz, password="hello-world", plain text'
  const output = redactSensitive(input)
  assert.doesNotMatch(output, /abcdefghijklmnopqrstuvwxyz|hello-world/)
  assert.match(output, /plain text/)
  assert.equal(redactSensitive(' discuss password policy '), ' discuss password policy ')
})

test('redacts validation commands in every localized template', () => {
  const secret = 'sk-abcdefghijklmnopqrstuvwxyz'
  const events = [
    message('turn/start', { turn: 1 }),
    message('tool/call', {
      callId: 'secret', name: 'pwsh',
      arguments: JSON.stringify({ command: `npm test -- --token=${secret} --password=hello-world` }),
    }),
    message('tool/result', {
      message: { toolCallId: 'secret', content: [{ type: 'text', text: '[exit code: 0]' }] },
    }),
    message('assistant/message', { message: { content: [{ type: 'text', text: 'done' }] } }),
    message('turn/end', { turn: 1, reason: { kind: 'completed' } }),
  ]
  const payload = buildShipLog({ sessionId: 's', events })
  for (const locale of ['en', 'zh']) {
    for (const document of Object.values(payload.documents[locale])) {
      assert.doesNotMatch(document.markdown, /abcdefghijklmnopqrstuvwxyz|hello-world/)
      assert.match(document.markdown, /\[redacted\]/)
    }
  }
})

test('marks background and unsettled commands unknown and rejects echo prose', () => {
  const commands = [
    ['background', 'npm test', 'started background job job-1', true],
    ['null-exit', 'npm run build', '[exit code: null]', false],
    ['timeout', 'pytest', '[timed out after 5ms]\n[exit code: 1]', false],
    ['success', 'pnpm test', 'all tests passed', false],
    ['echo', 'echo npm test', '[exit code: 0]', false],
    ['quoted', 'echo "not a command; npm test"', '[exit code: 0]', false],
  ]
  const events = [message('turn/start', { turn: 1 })]
  for (const [id, command, output, background] of commands) {
    events.push(message('tool/call', {
      callId: id, name: 'bash',
      arguments: JSON.stringify({ command, run_in_background: background }),
    }))
    events.push(message('tool/result', {
      message: { toolCallId: id, content: [{ type: 'text', text: output }] },
    }))
  }
  events.push(message('turn/end', { turn: 1, reason: { kind: 'completed' } }))
  const payload = buildShipLog({ sessionId: 's', events })
  assert.equal(payload.stats.checks, 4)
  assert.match(payload.documents.en.pr.markdown, /`npm test` \| ⚠️ result unknown/)
  assert.match(payload.documents.en.pr.markdown, /`npm run build` \| ⚠️ result unknown/)
  assert.match(payload.documents.en.pr.markdown, /`pytest` \| ⚠️ result unknown/)
  assert.match(payload.documents.en.pr.markdown, /`pnpm test` \| ✅ passed/)
  assert.doesNotMatch(payload.documents.en.pr.markdown, /echo npm|not a command/)
})

test('uses only completed-turn replies and discloses unsuccessful turns', () => {
  const events = [
    message('turn/start', { turn: 1 }),
    message('assistant/message', { message: { content: [{ type: 'text', text: 'Previous completed work' }] } }),
    message('turn/end', { turn: 1, reason: { kind: 'completed' } }),
    message('turn/start', { turn: 2 }),
    message('assistant/message', {
      interrupted: true,
      message: { content: [{ type: 'text', text: 'Partial interrupted claim' }] },
    }),
    message('turn/end', { turn: 2, reason: { kind: 'aborted', reason: { kind: 'user' } } }),
    message('turn/start', { turn: 3 }),
    message('assistant/message', { message: { content: [{ type: 'text', text: 'Failed turn claim' }] } }),
    message('turn/end', { turn: 3, reason: { kind: 'error', error: { message: 'failed' } } }),
  ]
  const payload = buildShipLog({ sessionId: 's', events })
  assert.match(payload.documents.en.pr.markdown, /Previous completed work/)
  assert.match(payload.documents.en.pr.markdown, /aborted, error/)
  assert.doesNotMatch(payload.documents.en.pr.markdown, /Partial interrupted claim|Failed turn claim/)
})

test('localizes untitled documents while keeping a stable payload fallback', () => {
  const payload = buildShipLog({ sessionId: 's', events: [] })
  assert.equal(payload.title, 'ShipLog session')
  assert.equal(payload.documents.en.pr.title, 'Untitled Session')
  assert.equal(payload.documents.zh.pr.title, '未命名会话')
})

test('never reuses the exit code of a masked pipeline or later shell command as a passing check', () => {
  const commands = [
    ['pipe', 'npm test | tail -n 5', 'FAIL 3 tests failed\n[exit code: 0]'],
    ['or', 'npm test || echo failed', '[exit code: 0]'],
    ['semicolon', 'npm test; echo done', '[exit code: 0]'],
    ['and', 'npm test && echo done', '[exit code: 0]'],
    ['multiline', 'npm test\necho done', '[exit code: 0]'],
    ['comment-then-command', 'npm test # run tests\necho done', '[exit code: 0]'],
    ['masked-after-500-chars', `npm test ${'x'.repeat(500)}; echo done`, '[exit code: 0]'],
    ['quoted-pattern', 'node --test --test-name-pattern="a|b"', '[exit code: 0]'],
  ]
  const events = [message('turn/start', { turn: 1 })]
  for (const [id, command, output] of commands) {
    events.push(message('tool/call', { callId: id, name: 'bash', arguments: JSON.stringify({ command }) }))
    events.push(message('tool/result', { message: { toolCallId: id, isError: false, content: [{ type: 'text', text: output }] } }))
  }
  events.push(message('turn/end', { turn: 1, reason: { kind: 'completed' } }))
  const payload = buildShipLog({ sessionId: 'masked', events })
  assert.equal(payload.stats.checks, 8)
  assert.equal(payload.stats.passed, 1)
  assert.equal(payload.stats.failed, 0)
  assert.equal(payload.stats.unknown, 7)
  assert.equal(payload.readiness.status, 'review')
  const maskedRows = payload.documents.en.pr.markdown.split('\n').filter(line => line.startsWith('| `npm test'))
  assert.equal(maskedRows.length, 7)
  for (const row of maskedRows) {
    assert.match(row, /result unknown/)
    assert.doesNotMatch(row, /passed/)
  }
  const quotedRow = payload.documents.en.pr.markdown.split('\n').find(line => line.includes('--test-name-pattern'))
  assert.match(quotedRow, /✅ passed/)
})

test('discloses an unfinished final turn and excludes its partial reply', () => {
  const events = [
    message('turn/start', { turn: 1 }),
    message('assistant/message', { message: { content: [{ type: 'text', text: 'Completed first turn.' }] } }),
    message('workspace/changes', { turn: 1 }),
    message('turn/end', { turn: 1, reason: { kind: 'completed' } }),
    message('turn/start', { turn: 2 }),
    message('assistant/message', { message: { content: [{ type: 'text', text: 'Ongoing partial claim.' }] } }),
  ]
  const payload = buildShipLog({
    sessionId: 'open-turn', events,
    changes: [{ turn: 1, files: [{ path: 'done.js', display: 'done.js', added: 1, deleted: 0 }] }],
  })
  const issue = payload.readiness.issues.find(item => item.code === 'unsuccessful-turns')
  assert.deepEqual(issue.statuses, ['in-progress'])
  assert.equal(payload.readiness.status, 'review')
  assert.doesNotMatch(payload.documents.en.pr.markdown, /Ongoing partial claim/)
  assert.match(payload.documents.en.pr.markdown, /Completed first turn/)
  assert.match(payload.documents.en.pr.markdown, /unfinished or unsuccessful turn\(s\) \(in-progress\)/)
})

test('discloses file entries omitted by the source or the 200-entry display bound', () => {
  const listed = Array.from({ length: 250 }, (_, index) => ({
    path: `src/file-${index}.js`, display: `src/file-${index}.js`, added: 1, deleted: 0,
  }))
  const events = [
    message('turn/start', { turn: 1 }),
    message('assistant/message', { message: { content: [{ type: 'text', text: 'Updated many files.' }] } }),
    message('workspace/changes', { turn: 1 }),
    message('turn/end', { turn: 1, reason: { kind: 'completed' } }),
  ]
  const payload = buildShipLog({
    sessionId: 'many-files', events,
    changes: [{ turn: 1, cwd: 'C:/repo', files: listed, total: 250, added: 250, deleted: 0 }],
  })
  assert.equal(payload.stats.files, 200)
  assert.equal(payload.stats.omittedFiles, 50)
  assert.equal(payload.readiness.status, 'review')
  assert.deepEqual(payload.readiness.issues.find(issue => issue.code === 'omitted-files').count, 50)
  assert.match(payload.documents.en.pr.markdown, /50 additional distinct file entries were omitted/)
})

test('keeps source-declared omissions separate from retention omissions when Git recovers files', () => {
  const all = Array.from({ length: 530 }, (_, index) => ({
    path: `src/file-${index}.js`, display: `src/file-${index}.js`, added: 1, deleted: 0,
  }))
  const gitFiles = all.map(file => ({ ...file, status: 'modified', sources: ['git-diff'], attributed: true }))
  const events = [
    message('turn/start', { turn: 1 }),
    message('assistant/message', { message: { content: [{ type: 'text', text: 'Updated many files.' }] } }),
    message('workspace/changes', { turn: 1 }),
    message('turn/end', { turn: 1, reason: { kind: 'completed' } }),
  ]
  const payload = buildShipLog({
    sessionId: 'recovered-files', events,
    changes: [{ turn: 1, files: all.slice(0, 520), total: 530, added: 530, deleted: 0 }],
    gitFiles,
  })
  assert.equal(payload.stats.files, 200)
  assert.equal(payload.stats.omittedFiles, 330)
  assert.equal(payload.stats.sourceOmittedFiles, 10)
  const omitted = payload.readiness.issues.find(issue => issue.code === 'omitted-files')
  const source = payload.readiness.issues.find(issue => issue.code === 'source-omitted-files')
  assert.equal(omitted.count, 330)
  assert.equal(source.count, 10)
  assert.notEqual(payload.stats.omittedFiles, 340)
  assert.match(payload.documents.en.pr.markdown, /330 additional distinct file entries/)
  assert.match(payload.documents.en.pr.markdown, /also reported 10 changed-file reference\(s\)/)
  assert.match(payload.documents.en.pr.markdown, /may have recovered them/)
})
