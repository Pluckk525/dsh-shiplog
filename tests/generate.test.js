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
  assert.equal(payload.schemaVersion, 1)
  assert.equal(payload.title, 'Add session export')
  assert.deepEqual(payload.stats, {
    turns: 1, files: 2, checks: 2, passed: 1, failed: 1,
    changeEvents: 1, changeRecords: 1, changeReadFailures: 0,
  })
  assert.match(payload.documents.en.pr.markdown, /Implemented the exporter/)
  assert.match(payload.documents.en.pr.markdown, /`index\.js`/)
  assert.match(payload.documents.en.pr.markdown, /`npm test` — passed/)
  assert.match(payload.documents.en.pr.markdown, /`npm run build` — failed/)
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
  assert.match(payload.documents.en.pr.markdown, /## Summary\n\ngoal/)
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
  assert.match(payload.documents.en.pr.markdown, /`npm test` — result unknown/)
  assert.match(payload.documents.en.pr.markdown, /`npm run build` — result unknown/)
  assert.match(payload.documents.en.pr.markdown, /`pytest` — result unknown/)
  assert.match(payload.documents.en.pr.markdown, /`pnpm test` — passed/)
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
