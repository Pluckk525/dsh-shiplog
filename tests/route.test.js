import assert from 'node:assert/strict'
import test from 'node:test'
import { createShipLogResponse } from '../lib/route.js'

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
  assert.match(payload.documents.en.pr.markdown, /1 change record\(s\) could not be read/)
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
  assert.match(payload.documents.en.pr.markdown, /1 change record\(s\) could not be read/)
})
