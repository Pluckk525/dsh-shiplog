const MAX_GOAL_CHARS = 1600
const MAX_RESPONSE_CHARS = 5000
const MAX_FILES = 200
const MAX_LISTED_FILES = 60
const MAX_CHECKS = 30

const SHELL_TOOLS = new Set(['bash', 'pwsh', 'shell', 'exec', 'command', 'cmd'])
const CHECK_PATTERNS = [
  /^(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|build|lint|typecheck|check|ci)(?::[\w-]+)?(?=\s|$)/iu,
  /^(?:npx|pnpm\s+exec|yarn\s+dlx|bunx)\s+(?:vitest|jest|playwright|tsc|eslint)(?=\s|$)/iu,
  /^(?:node\s+--test|node\s+--check|pytest|py\.test|go\s+test|cargo\s+test|dotnet\s+test|mvn\s+test|gradle\s+test|ctest|tox|vitest|jest)(?=\s|$)/iu,
  /^git\s+diff\s+--check(?=\s|$)/iu,
]
const UNSETTLED_RESULT = /started background job|still running|moved to background|\[timed out|\[stopped:|\[killed by signal:|\[exit code:\s*null\]|\[status:\s*running\]|\bterminated\b|\baborted\b/iu

/** Build bounded English and Chinese drafts without invoking a model or performing IO. */
export function buildShipLog({
  sessionId,
  events,
  changes = [],
  changeReadFailures = 0,
  generatedAt = new Date().toISOString(),
}) {
  const session = readSession(events)
  const files = collectFiles(changes)
  const checks = collectChecks(session.tools)
  const data = {
    ...session,
    files,
    checks,
    changeRecords: changes.length,
    changeReadFailures,
    sessionId,
    generatedAt,
  }
  return {
    schemaVersion: 1,
    sessionId,
    title: session.title || 'ShipLog session',
    generatedAt,
    stats: {
      turns: session.turns,
      files: files.length,
      checks: checks.length,
      passed: checks.filter(check => check.status === 'passed').length,
      failed: checks.filter(check => check.status === 'failed').length,
      changeEvents: session.changeEvents,
      changeRecords: changes.length,
      changeReadFailures,
    },
    documents: {
      en: createDocuments('en', data),
      zh: createDocuments('zh', data),
    },
  }
}

function readSession(events) {
  let title = ''
  let turns = 0
  let changeEvents = 0
  let interruptedReplyExcluded = false
  const prompts = []
  const tools = new Map()
  const turnRecords = [{ status: 'unknown', replies: [] }]
  let currentTurn = turnRecords[0]
  for (const event of events) {
    if (!event || typeof event.type !== 'string') continue
    if (event.type === 'session/title') {
      const value = oneLine(event.data?.title, 120)
      if (value) title = redactSensitive(value)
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
      changeEvents += 1
      continue
    }
    if (event.type === 'user/message') {
      if (event.surfaceOp !== 'append' || event.data?.source?.kind !== 'user') continue
      const text = clip(redactSensitive(visibleText(event.data?.content)), MAX_GOAL_CHARS)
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
      const text = clip(redactSensitive(visibleText(content)), MAX_RESPONSE_CHARS)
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
  const successfulReplies = turnRecords.filter(turn => turn.status === 'completed').flatMap(turn => turn.replies)
  const unsuccessfulTurnStatuses = [...new Set(turnRecords
    .map(turn => turn.status)
    .filter(status => !['completed', 'open', 'unknown'].includes(status)))]
  return {
    title,
    turns,
    changeEvents,
    goal: prompts[0] || '',
    latestPrompt: prompts.at(-1) || '',
    response: successfulReplies.at(-1) || '',
    unsuccessfulTurnStatuses,
    interruptedReplyExcluded,
    tools: [...tools.values()],
  }
}

function collectFiles(changes) {
  const files = new Map()
  for (const summary of changes) {
    if (!Array.isArray(summary?.files)) continue
    for (const file of summary.files) {
      const path = oneLine(file?.path, 500)
      const display = oneLine(file?.display, 500) || path
      const key = path || display
      if (key && !files.has(key)) files.set(key, { path: key, display })
      if (files.size >= MAX_FILES) return [...files.values()]
    }
  }
  return [...files.values()]
}

function collectChecks(tools) {
  const checks = []
  const seen = new Set()
  for (const tool of tools) {
    if (!SHELL_TOOLS.has(tool.name.toLowerCase())) continue
    const command = oneLine(redactSensitive(tool.command), 500)
    if (!command || !isCheckCommand(command)) continue
    const status = checkStatus(tool.result, tool.background)
    const key = `${command}\0${status}`
    if (seen.has(key)) continue
    seen.add(key)
    checks.push({ command, status })
    if (checks.length >= MAX_CHECKS) break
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
  if (background) return 'unknown'
  if (result === undefined) return 'unknown'
  if (UNSETTLED_RESULT.test(result.text)) return 'unknown'
  if (result.failed) return /abort|cancel/iu.test(result.errorCode) ? 'unknown' : 'failed'
  const matches = [...result.text.matchAll(/\[exit code:\s*(\d+)\]/giu)]
  if (matches.length > 0) return Number(matches.at(-1)[1]) === 0 ? 'passed' : 'failed'
  return 'passed'
}

function isCheckCommand(command) {
  return shellSegments(command).some(segment => CHECK_PATTERNS.some(pattern => pattern.test(segment)))
}

/** Split only at shell operators outside quotes; command prose and echo statements do not qualify. */
function shellSegments(command) {
  const segments = []
  let start = 0
  let quote = ''
  let comment = false
  const push = end => {
    const segment = command.slice(start, end).trim()
    if (segment) segments.push(segment)
  }
  for (let index = 0; index < command.length; index += 1) {
    const character = command[index]
    if (comment) {
      if (character === '\n') {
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
    if (character === ';' || character === '\n' || character === '&' || character === '|') {
      push(index)
      if ((character === '&' || character === '|') && command[index + 1] === character) index += 1
      start = index + 1
    }
  }
  push(command.length)
  return segments
}

function createDocuments(locale, data) {
  const zh = locale === 'zh'
  const title = data.title || (zh ? '未命名会话' : 'Untitled Session')
  const summary = data.response || data.goal || (zh ? '本次会话没有记录可用的总结。' : 'No summary was recorded in this session.')
  const goal = data.goal || (zh ? '本次会话没有记录用户目标。' : 'No user goal was recorded in this session.')
  const fileSection = renderFiles(locale, data)
  const checkSection = renderChecks(locale, data.checks)
  const turnNote = renderTurnNote(locale, data)
  const localNote = zh
    ? '- 由 ShipLog 根据已提交的会话记录在本地生成。\n- 发布前请核对草稿，并确认未记录的验证结果。'
    : '- Generated locally by ShipLog from committed session history.\n- Review this draft and confirm any unrecorded validation before publishing.'
  const releaseTitle = zh ? `${title} — 发布说明` : `${title} — Release notes`
  const handoffTitle = zh ? `${title} — 交接文档` : `${title} — Handoff`
  return {
    pr: {
      title,
      filename: `${slugify(title, data.sessionId)}-pr.md`,
      markdown: finish([
        zh ? '## 变更摘要' : '## Summary',
        summary,
        turnNote,
        zh ? '## 文件变更' : '## Changed files',
        fileSection,
        zh ? '## 验证记录' : '## Validation',
        checkSection,
        zh ? '## 备注' : '## Notes',
        localNote,
      ]),
    },
    release: {
      title: releaseTitle,
      filename: `${slugify(title, data.sessionId)}-release-notes.md`,
      markdown: finish([
        `# ${releaseTitle}`,
        zh ? '## 本次亮点' : '## Highlights',
        summary,
        turnNote,
        zh ? '## 变更内容' : '## Changes',
        fileSection,
        zh ? '## 验证情况' : '## Verification',
        checkSection,
      ]),
    },
    handoff: {
      title: handoffTitle,
      filename: `${slugify(title, data.sessionId)}-handoff.md`,
      markdown: finish([
        `# ${handoffTitle}`,
        zh ? '## 目标' : '## Goal',
        quote(goal),
        zh ? '## 当前状态' : '## Current state',
        summary,
        turnNote,
        zh ? '## 文件变更' : '## Changed files',
        fileSection,
        zh ? '## 验证记录' : '## Validation',
        checkSection,
        zh ? '## 继续工作' : '## Continue from here',
        zh
          ? '- 先检查当前工作区，再进行后续修改。\n- 重新运行本次会话未记录的验证。\n- 对照上方目标确认仍待完成的事项。'
          : '- Inspect the current workspace before making more changes.\n- Re-run any validation not recorded in this session.\n- Compare the remaining work with the goal above.',
        zh ? '## 来源' : '## Source',
        `${zh ? '会话 ID' : 'Session ID'}: ${inlineCode(data.sessionId)}\n${zh ? '生成时间' : 'Generated'}: ${data.generatedAt}`,
      ]),
    },
  }
}

function renderTurnNote(locale, data) {
  const zh = locale === 'zh'
  const statuses = data.unsuccessfulTurnStatuses
  if (statuses.length > 0) {
    const list = statuses.join(', ')
    return zh
      ? `_注意：会话包含以 ${list} 结束的 Turn；这些 Turn 的部分回复未作为完成成果摘要。_`
      : `_Note: this session contains turn(s) ending in ${list}. Partial replies from unsuccessful turns are excluded from the summary._`
  }
  if (data.interruptedReplyExcluded) {
    return zh
      ? '_注意：已排除中断的部分回复，避免将其误写为完成成果。_'
      : '_Note: interrupted partial replies were excluded so they are not presented as completed work._'
  }
  return ''
}

function renderFiles(locale, data) {
  const zh = locale === 'zh'
  const notes = []
  if (data.files.length > 0) {
    notes.push(...data.files.slice(0, MAX_LISTED_FILES).map(file => `- ${inlineCode(file.display)}`))
    if (data.files.length > MAX_LISTED_FILES) {
      notes.push(zh
        ? `- …另有 ${data.files.length - MAX_LISTED_FILES} 个文件未列出。`
        : `- …and ${data.files.length - MAX_LISTED_FILES} more files not listed.`)
    }
  } else if (data.changeEvents > 0 || data.changeRecords > 0) {
    notes.push(zh
      ? '_本次会话的变更明细当前不可用；Host 重启后，较早的变更记录可能不再保留。_'
      : '_Change details are currently unavailable. Earlier records may no longer be retained after a Host restart._')
  } else {
    notes.push(zh
      ? '_没有可用的文件变更记录；这不代表工作区没有变化。_'
      : '_No captured file-change record is available; this does not prove the workspace is unchanged._')
  }
  if (data.changeReadFailures > 0) {
    notes.push(zh
      ? `_另有 ${data.changeReadFailures} 条变更记录读取失败。_`
      : `_${data.changeReadFailures} change record(s) could not be read._`)
  }
  return notes.join('\n')
}

function renderChecks(locale, checks) {
  const zh = locale === 'zh'
  if (checks.length === 0) {
    return zh
      ? '_本次会话没有记录可识别的测试、构建或静态检查命令。_'
      : '_No recognizable test, build, or static-check command was recorded in this session._'
  }
  const labels = zh
    ? { passed: '通过', failed: '未通过', unknown: '结果未知' }
    : { passed: 'passed', failed: 'failed', unknown: 'result unknown' }
  const icons = { passed: '✅', failed: '❌', unknown: '⚠️' }
  return checks.map(check => `- ${icons[check.status]} ${inlineCode(check.command)} — ${labels[check.status]}`).join('\n')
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

function clip(text, limit) {
  if (text.length <= limit) return text
  return `${text.slice(0, limit).trimEnd()}\n\n…`
}

function finish(sections) {
  return `${sections.join('\n\n').replace(/\n{4,}/gu, '\n\n\n').trimEnd()}\n`
}

function quote(text) {
  return text.split('\n').map(line => line ? `> ${line}` : '>').join('\n')
}

function inlineCode(text) {
  const value = oneLine(text, 500) || 'unknown'
  const longest = Math.max(0, ...[...value.matchAll(/`+/gu)].map(match => match[0].length))
  const fence = '`'.repeat(Math.max(1, longest + 1))
  return `${fence}${value}${fence}`
}

function slugify(title, sessionId) {
  const slug = title.toLowerCase().replace(/[^\p{Letter}\p{Number}]+/gu, '-').replace(/^-+|-+$/gu, '').slice(0, 64)
  return slug || `session-${String(sessionId).replace(/[^\w-]/gu, '').slice(0, 16) || 'shiplog'}`
}

/** Redact a narrow set of common credential forms; users must still review exports. */
export function redactSensitive(text) {
  return String(text ?? '')
    .replace(/\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}\b/gu, '[redacted]')
    .replace(/\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/gu, '[redacted]')
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/-]{16,}=*/giu, '$1[redacted]')
    .replace(/(\b(?:api[\s_-]?key|access[\s_-]?token|auth[\s_-]?token|secret|password)\s*[:=]\s*)(["'])[^"']+\2/giu, '$1[redacted]')
    .replace(/(\b(?:api[\s_-]?key|access[\s_-]?token|auth[\s_-]?token|secret|password)\s*[:=]\s*)[^\s,"']+/giu, '$1[redacted]')
}
