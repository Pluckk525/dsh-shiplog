import { buildShipLog } from './generate.js'

/** Build one sanitized JSON response from the selected Session's committed log. */
export async function createShipLogResponse(ctx, request) {
  const sessionId = new URL(request.url).searchParams.get('sessionId')
  if (sessionId === null || sessionId.trim() === '' || sessionId.length > 200) {
    return textResponse('missing or invalid sessionId query parameter', 400)
  }
  const sessionQuery = ctx.get('sessionQuery')
  if (sessionQuery === undefined) {
    return textResponse('ShipLog is unavailable: missing session-query service', 500)
  }
  try {
    request.signal.throwIfAborted()
    const snapshot = await sessionQuery.readSession(sessionId)
    request.signal.throwIfAborted()
    const { changes, failures } = await readChangeSummaries(ctx, sessionId, snapshot.events)
    const payload = buildShipLog({
      sessionId,
      events: snapshot.events,
      changes,
      changeReadFailures: failures,
      generatedAt: new Date().toISOString(),
    })
    request.signal.throwIfAborted()
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      },
    })
  } catch (error) {
    request.signal.throwIfAborted()
    if (isSessionNotFound(error)) return textResponse('session not found', 404)
    return textResponse('ShipLog failed to read the stored session', 500)
  }
}

async function readChangeSummaries(ctx, sessionId, events) {
  const workspaceChanges = ctx.get('workspaceChanges')
  const changes = []
  let failures = 0
  if (workspaceChanges === undefined) return { changes, failures }
  for (const event of events) {
    if (event.type !== 'workspace/changes' || !Number.isSafeInteger(event.seq)) continue
    try {
      const summary = await workspaceChanges.summary(sessionId, event.seq)
      if (summary === undefined || summary === null) failures += 1
      else changes.push(summary)
    } catch {
      failures += 1
    }
  }
  return { changes, failures }
}

function textResponse(text, status) {
  return new Response(text, {
    status,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  })
}

function isSessionNotFound(error) {
  return error instanceof Error && 'code' in error && error.code === 'SESSION_QUERY_SESSION_NOT_FOUND'
}
