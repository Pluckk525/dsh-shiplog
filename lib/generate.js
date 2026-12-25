import { buildShipLogFromInput, redactSensitive } from './core.js'
import { resolve as resolvePath } from 'node:path'

export { redactSensitive }

const SHELL_TOOLS = new Set(['bash', 'pwsh', 'shell', 'exec', 'command', 'cmd'])
const CHECK_PATTERNS = [
  /^(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|build|lint|typecheck|check|ci)(?::[\w-]+)?(?=\s|$)/iu,
  /^(?:npx|pnpm\s+exec|yarn\s+dlx|bunx)\s+(?:vitest|jest|playwright|tsc|eslint)(?=\s|$)/iu,
  /^(?:node\s+--test|node\s+--check|pytest|py\.test|go\s+test|cargo\s+test|dotnet\s+test|mvn\s+test|gradle\s+test|ctest|tox|vitest|jest)(?=\s|$)/iu,
  /^git\s+diff\s+--check(?=\s|$)/iu,
]
const UNSETTLED_RESULT = /started background job|still running|moved to background|\[timed out|\[stopped:|\[killed by signal:|\[exit code:\s*null\]|\[status:\s*running\]|\bterminated\b|\baborted\b/iu

/**
 * DSH adapter: normalize durable Session events and optional Git evidence,
 * then generate through the shared host-independent core.
 */
export function buildShipLog({
  sessionId,
  title,
  events,
  changes = [],
  gitFiles = [],
  changeReadFailures = 0,
  sessionCwd,
  generatedAt = new Date().toISOString(),
}) {
  const session = readSession(events)
  const effectiveChanges = latestPerTurn(changes)
  const collected = collectFiles(effectiveChanges, sessionCwd)
  const sessionFiles = collected.files
  const checks = collectChecks(session.tools)
  const files = mergeGitFiles(sessionFiles, gitFiles)
  return buildShipLogFromInput({
    schemaVersion: 1,
    sessionId,
    title: title || session.title,
    generatedAt,
    goal: session.goal,
    response: session.response,
    turns: {
      total: session.turns,
      unsuccessful: session.unsuccessfulTurnStatuses,
      interruptedReplyExcluded: session.interruptedReplyExcluded,
    },
    files,
    checks,
    changeSummary: {
      events: session.changeEvents,
      records: effectiveChanges.length,
      unavailable: changeReadFailures,
      omittedFiles: collected.sourceOmitted,
    },
  })
}

function readSession(events) {
  let title = ''
  let turns = 0
  const announcedChangeTurns = new Set()
  let interruptedReplyExcluded = false
  const prompts = []
  const tools = new Map()
  const turnRecords = [{ status: 'unknown', replies: [] }]
  let currentTurn = turnRecords[0]
  for (const event of events) {
    if (!event || typeof event.type !== 'string') continue
    if (event.type === 'session/title') {
      const value = oneLine(event.data?.title, 120)
      if (value) title = value
      continue
    }
    if (event.type === 'turn/start') {
      if (currentTurn.status === 'open') currentTurn.status = 'interrupted'
      turns += 1
      currentTurn = { status: 'open', replies: [] }
      turnRecords.push(currentTurn)
      continue
    }
    if (event.type === 'turn/end') {
      currentTurn.status = String(event.data?.reason?.kind ?? 'unknown')
      continue
    }
    if (event.type === 'workspace/changes') {
      const turn = event.data?.turn
      announcedChangeTurns.add(Number.isSafeInteger(turn) ? `turn:${turn}` : `seq:${event.seq ?? announcedChangeTurns.size}`)
      continue
    }
    if (event.type === 'user/message') {
      if (event.surfaceOp !== 'append' || event.data?.source?.kind !== 'user') continue
      const text = normalize(visibleText(event.data?.content))
      if (text) prompts.push(text)
      continue
    }
    if (event.type === 'assistant/message') {
      if (event.surfaceOp !== 'append') continue
      if (event.data?.interrupted === true) {
        interruptedReplyExcluded = true
        continue
      }
      const content = event.data?.message?.content
      if (!Array.isArray(content) || content.some(block => block?.type === 'tool-call')) continue
      const text = normalize(visibleText(content))
      if (text) currentTurn.replies.push(text)
      continue
    }
    if (event.type === 'tool/call') {
      const callId = String(event.data?.callId ?? '')
      if (!callId) continue
      const name = String(event.data?.name ?? 'unknown')
      const argumentsText = String(event.data?.arguments ?? '')
      const parsed = commandFromArguments(argumentsText)
      tools.set(callId, {
        name,
        command: parsed.command,
        background: parsed.background,
        result: undefined,
      })
      continue
    }
    if (event.type === 'tool/result' && event.surfaceOp === 'append') {
      const callId = String(event.data?.message?.toolCallId ?? '')
      const tool = tools.get(callId)
      if (tool === undefined) continue
      tool.result = {
        text: visibleText(event.data?.message?.content),
        failed: event.data?.message?.isError === true || event.data?.error !== undefined,
        errorCode: String(event.data?.error?.code ?? ''),
      }
    }
  }
  if (currentTurn.status === 'open') currentTurn.status = 'in-progress'
  const successfulReplies = turnRecords.filter(turn => turn.status === 'completed').flatMap(turn => turn.replies)
  const unsuccessfulTurnStatuses = [...new Set(turnRecords
    .map(turn => turn.status)
    .filter(status => !['completed', 'unknown'].includes(status)))]
  return {
    title,
    turns,
    changeEvents: announcedChangeTurns.size,
    goal: prompts[0] || '',
    response: successfulReplies.at(-1) || '',
    unsuccessfulTurnStatuses,
    interruptedReplyExcluded,
    tools: [...tools.values()],
  }
}

function latestPerTurn(changes) {
  const byTurn = new Map()
  const unturned = []
  for (const summary of Array.isArray(changes) ? changes : []) {
    if (summary === null || typeof summary !== 'object') continue
    if (Number.isSafeInteger(summary.turn)) byTurn.set(summary.turn, summary)
    else unturned.push(summary)
  }
  return [...byTurn.values(), ...unturned]
}

function canonicalIdentity(base, path) {
  if (typeof path !== 'string' || path === '' || typeof base !== 'string' || base === '') return ''
  try {
    const absolute = resolvePath(base, path)
    return process.platform === 'win32' ? absolute.toLowerCase() : absolute
  } catch {
    return ''
  }
}

function collectFiles(changes, sessionCwd) {
  const files = []
  const seen = new Set()
  let sourceOmitted = 0
  for (const summary of changes) {
    const listed = Array.isArray(summary?.files) ? summary.files.length : 0
    if (Number.isSafeInteger(summary?.total) && summary.total > listed) sourceOmitted += summary.total - listed
    if (!Array.isArray(summary?.files)) continue
    const base = typeof summary.cwd === 'string' && summary.cwd ? summary.cwd : sessionCwd
    for (const file of summary.files) {
      const rawPath = typeof file?.path === 'string' ? file.path : ''
      const path = oneLine(rawPath, 500).replace(/\\/gu, '/')
      const display = oneLine(file?.display, 500).replace(/\\/gu, '/') || path
      const canonical = canonicalIdentity(base, rawPath)
      const key = canonical || path || display
      if (!key || seen.has(key)) continue
      seen.add(key)
      files.push({
        path: path || display,
        display,
        ...(canonical ? { key: `path:${canonical}` } : {}),
        status: 'changed',
        sources: ['session'],
        attributed: true,
        ...(Number.isSafeInteger(file?.added) ? { added: file.added } : {}),
        ...(Number.isSafeInteger(file?.deleted) ? { deleted: file.deleted } : {}),
        ...(file?.binary === true ? { binary: true } : {}),
        ...(file?.oversized === true ? { oversized: true } : {}),
      })
    }
  }
  return { files, sourceOmitted }
}

function mergeGitFiles(sessionFiles, gitFiles) {
  const identity = file => file.key || file.path
  const merged = new Map(sessionFiles.map(file => [identity(file), { ...file, sources: [...file.sources] }]))
  for (const raw of Array.isArray(gitFiles) ? gitFiles : []) {
    if (raw === null || typeof raw !== 'object') continue
    const path = oneLine(raw.path, 500).replace(/\\/gu, '/')
    if (!path) continue
    const display = oneLine(raw.display, 500).replace(/\\/gu, '/') || path
    const key = oneLine(raw.key, 2000) || path
    const existing = merged.get(key)
    if (existing !== undefined) {
      if (!existing.sources.includes('git')) existing.sources.push('git')
      if (raw.status && raw.status !== 'changed') existing.status = raw.status
      continue
    }
    merged.set(key, {
      path,
      display,
      ...(raw.key ? { key: raw.key } : {}),
      status: raw.status || 'changed',
      sources: ['git'],
      attributed: false,
      ...(Number.isSafeInteger(raw.added) ? { added: raw.added } : {}),
      ...(Number.isSafeInteger(raw.deleted) ? { deleted: raw.deleted } : {}),
      ...(raw.binary === true ? { binary: true } : {}),
      ...(raw.oversized === true ? { oversized: true } : {}),
    })
  }
  return [...merged.values()]
}

function collectChecks(tools) {
  const checks = []
  const seen = new Set()
  for (const tool of tools) {
    if (!SHELL_TOOLS.has(tool.name.toLowerCase())) continue
    const rawCommand = normalize(tool.command)
    if (!rawCommand) continue
    const analysis = analyzeCheckCommand(rawCommand)
    if (!analysis.recognized) continue
    const command = oneLine(rawCommand, 500)
    const status = analysis.reliable ? checkStatus(tool.result, tool.background) : 'unknown'
    const key = `${command}\0${status}`
    if (seen.has(key)) continue
    seen.add(key)
    checks.push({ command, status })
    if (checks.length >= 30) break
  }
  return checks
}

function commandFromArguments(argumentsText) {
  try {
    const parsed = JSON.parse(argumentsText)
    for (const key of ['command', 'cmd', 'script']) {
      if (typeof parsed?.[key] === 'string') {
        return { command: parsed[key], background: parsed.run_in_background === true }
      }
    }
  } catch {
    return { command: '', background: false }
  }
  return { command: '', background: false }
}

function checkStatus(result, background) {
  if (background || result === undefined) return 'unknown'
  if (UNSETTLED_RESULT.test(result.text)) return 'unknown'
  if (result.failed) return /abort|cancel/iu.test(result.errorCode) ? 'unknown' : 'failed'
  const matches = [...result.text.matchAll(/\[exit code:\s*(\d+)\]/giu)]
  if (matches.length > 0) return Number(matches.at(-1)[1]) === 0 ? 'passed' : 'failed'
  return 'passed'
}

function analyzeCheckCommand(command) {
  const { segments, compound } = shellSegments(command)
  return {
    recognized: segments.some(segment => CHECK_PATTERNS.some(pattern => pattern.test(segment))),
    reliable: !compound,
  }
}

/**
 * Split only at shell operators outside quotes. Compound syntax is flagged
 * because a pipeline or later command can mask the check's exit status.
 */
function shellSegments(command) {
  const segments = []
  let start = 0
  let quote = ''
  let comment = false
  let compound = false
  const push = end => {
    const segment = command.slice(start, end).trim()
    if (segment) segments.push(segment)
  }
  for (let index = 0; index < command.length; index += 1) {
    const character = command[index]
    if (comment) {
      if (character === '\n') {
        compound = true
        comment = false
        push(index)
        start = index + 1
      }
      continue
    }
    if (quote) {
      if (character === '\\' && quote !== "'") index += 1
      else if (character === quote) quote = ''
      continue
    }
    if (character === "'" || character === '"' || character === '`') {
      if (character === '`') compound = true
      quote = character
      continue
    }
    if (character === '\\') {
      index += 1
      continue
    }
    if (character === '#' && (index === 0 || /\s/u.test(command[index - 1]))) {
      comment = true
      continue
    }
    if (character === '(' || character === ')' || (character === '$' && command[index + 1] === '(')) {
      compound = true
      continue
    }
    if (character === ';' || character === '\n' || character === '&' || character === '|') {
      compound = true
      push(index)
      if ((character === '&' || character === '|') && command[index + 1] === character) index += 1
      start = index + 1
    }
  }
  push(command.length)
  return { segments, compound }
}

function visibleText(content) {
  if (typeof content === 'string') return normalize(content)
  if (!Array.isArray(content)) return ''
  return normalize(content
    .filter(block => block?.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('\n\n'))
}

function normalize(text) {
  return String(text ?? '').replace(/\0/gu, '').replace(/\r\n?/gu, '\n').trim()
}

function oneLine(text, limit) {
  return normalize(text).replace(/\s+/gu, ' ').slice(0, limit).trim()
}
