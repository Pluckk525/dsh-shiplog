/**
 * Host-independent ShipLog core.
 *
 * Input is plain JSON. The core performs no filesystem, network, process, or
 * model calls. DSH events are normalized by ../generate.js; other adapters
 * (CLI, MCP, GitHub Action) call buildShipLogFromInput directly.
 */

const MAX_HIGHLIGHTS = 5
const MAX_GOAL_CHARS = 1600
const MAX_RESPONSE_CHARS = 5000
const MAX_FILES = 200
const MAX_LISTED_FILES = 60
const MAX_CHECKS = 30
const VALID_CHECK_STATUSES = new Set(['passed', 'failed', 'unknown'])
const VALID_FILE_STATUSES = new Set(['added', 'modified', 'deleted', 'renamed', 'conflict', 'changed'])

/** Build bounded English and Chinese drafts plus release readiness from normalized input. */
export function buildShipLogFromInput(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('ShipLog input must be an object')
  }
  if (Number(input.schemaVersion) !== 1) throw new TypeError('ShipLog input schemaVersion must be 1')
  const sessionId = cleanId(input.sessionId) || 'shiplog'
  const generatedAt = validDate(input.generatedAt) || new Date().toISOString()
  let redactionCount = 0
  const redact = value => {
    const result = redactWithCount(value)
    redactionCount += result.count
    return result.text
  }
  const title = oneLine(redact(input.title), 120)
  const goal = clip(redact(normalize(input.goal)), MAX_GOAL_CHARS)
  const response = clip(redact(normalize(input.response)), MAX_RESPONSE_CHARS)
  const turns = normalizeTurns(input.turns)
  const normalizedFiles = normalizeFiles(input.files)
  const files = normalizedFiles.files
  const checks = normalizeChecks(input.checks, redact)
  const changeSummary = normalizeChangeSummary(input.changeSummary)
  const omittedFiles = normalizedFiles.omitted
  const sourceOmittedFiles = changeSummary.omittedFiles
  const explicitHighlights = Array.isArray(input.highlights)
    ? input.highlights.map(value => oneLine(redact(value), 280)).filter(Boolean).slice(0, MAX_HIGHLIGHTS)
    : []
  const highlights = explicitHighlights.length > 0
    ? explicitHighlights
    : deriveHighlights(response, goal)
  const readiness = computeReadiness({ turns, files, checks, changeSummary, omittedFiles, sourceOmittedFiles })
  const stats = {
    turns: turns.total,
    files: files.length,
    recordedFiles: files.filter(file => file.attributed).length,
    unattributedFiles: files.filter(file => !file.attributed).length,
    omittedFiles,
    sourceOmittedFiles,
    checks: checks.length,
    passed: checks.filter(check => check.status === 'passed').length,
    failed: checks.filter(check => check.status === 'failed').length,
    unknown: checks.filter(check => check.status === 'unknown').length,
    changeEvents: changeSummary.events,
    changeRecords: changeSummary.records,
    changeReadFailures: changeSummary.unavailable,
    redactions: redactionCount,
  }
  const data = {
    sessionId,
    title,
    generatedAt,
    goal,
    response,
    highlights,
    turns,
    files,
    checks,
    changeSummary,
    readiness,
    stats,
  }
  return {
    schemaVersion: 2,
    coreSchemaVersion: 1,
    sessionId,
    title: title || 'ShipLog session',
    generatedAt,
    stats,
    readiness,
    summary: {
      goal,
      response,
      highlights,
      nextSteps: deriveNextSteps(readiness),
    },
    documents: {
      en: createDocuments('en', data),
      zh: createDocuments('zh', data),
    },
  }
}

function normalizeTurns(value) {
  const source = value !== null && typeof value === 'object' ? value : {}
  const total = Number.isSafeInteger(source.total) && source.total >= 0 ? source.total : 0
  const unsuccessful = Array.isArray(source.unsuccessful)
    ? [...new Set(source.unsuccessful.map(item => oneLine(item, 40)).filter(Boolean))]
    : []
  return {
    total,
    unsuccessful,
    interruptedReplyExcluded: source.interruptedReplyExcluded === true,
  }
}

function normalizeFiles(value) {
  if (!Array.isArray(value)) return { files: [], omitted: 0 }
  const files = new Map()
  const seen = new Set()
  let omitted = 0
  for (const raw of value) {
    if (raw === null || typeof raw !== 'object') continue
    const path = oneLine(raw.path, 500)
    const display = oneLine(raw.display, 500) || path
    const key = oneLine(raw.key, 2000) || path || display
    if (!key) continue
    const status = VALID_FILE_STATUSES.has(raw.status) ? raw.status : 'changed'
    const sources = Array.isArray(raw.sources)
      ? [...new Set(raw.sources.map(source => oneLine(source, 32)).filter(Boolean))]
      : ['input']
    const attributed = raw.attributed !== false
    if (files.has(key)) {
      const existing = files.get(key)
      for (const source of sources) if (!existing.sources.includes(source)) existing.sources.push(source)
      if (status !== 'changed') existing.status = status
      existing.attributed = existing.attributed || attributed
      if (Number.isSafeInteger(raw.added) && raw.added >= 0) existing.added = raw.added
      if (Number.isSafeInteger(raw.deleted) && raw.deleted >= 0) existing.deleted = raw.deleted
      if (raw.binary === true) existing.binary = true
      if (raw.oversized === true) existing.oversized = true
      continue
    }
    if (seen.has(key)) continue
    seen.add(key)
    if (files.size >= MAX_FILES) {
      omitted += 1
      continue
    }
    const file = { path: path || display, display, status, sources, attributed }
    if (Number.isSafeInteger(raw.added) && raw.added >= 0) file.added = raw.added
    if (Number.isSafeInteger(raw.deleted) && raw.deleted >= 0) file.deleted = raw.deleted
    if (raw.binary === true) file.binary = true
    if (raw.oversized === true) file.oversized = true
    files.set(key, file)
  }
  return { files: [...files.values()], omitted }
}

function normalizeChecks(value, redact) {
  if (!Array.isArray(value)) return []
  const checks = []
  const seen = new Set()
  for (const raw of value) {
    if (raw === null || typeof raw !== 'object') continue
    const command = oneLine(redact(raw.command), 500)
    if (!command) continue
    const status = VALID_CHECK_STATUSES.has(raw.status) ? raw.status : 'unknown'
    const key = `${command}\0${status}`
    if (seen.has(key)) continue
    seen.add(key)
    const check = { command, status }
    const detail = oneLine(redact(raw.detail), 220)
    if (detail) check.detail = detail
    checks.push(check)
    if (checks.length >= MAX_CHECKS) break
  }
  return checks
}

function normalizeChangeSummary(value) {
  const source = value !== null && typeof value === 'object' ? value : {}
  const number = key => Number.isSafeInteger(source[key]) && source[key] >= 0 ? source[key] : 0
  return {
    events: number('events'),
    records: number('records'),
    unavailable: number('unavailable'),
    omittedFiles: number('omittedFiles'),
  }
}

function computeReadiness({ turns, files, checks, changeSummary, omittedFiles, sourceOmittedFiles }) {
  const issues = []
  const passed = checks.filter(check => check.status === 'passed').length
  const failed = checks.filter(check => check.status === 'failed').length
  const unknown = checks.filter(check => check.status === 'unknown').length
  const unattributed = files.filter(file => !file.attributed).length
  const missingChanges = Math.max(changeSummary.unavailable, changeSummary.events - changeSummary.records)
  if (failed > 0) issues.push({ code: 'failed-checks', severity: 'error', count: failed })
  if (unknown > 0) issues.push({ code: 'unknown-checks', severity: 'warning', count: unknown })
  if (turns.unsuccessful.length > 0) {
    issues.push({ code: 'unsuccessful-turns', severity: 'warning', statuses: turns.unsuccessful })
  } else if (turns.interruptedReplyExcluded) {
    issues.push({ code: 'interrupted-replies', severity: 'warning', count: 1 })
  }
  if (missingChanges > 0) issues.push({ code: 'unavailable-changes', severity: 'warning', count: missingChanges })
  if (unattributed > 0) issues.push({ code: 'unattributed-changes', severity: 'warning', count: unattributed })
  if (omittedFiles > 0) issues.push({ code: 'omitted-files', severity: 'warning', count: omittedFiles })
  if (sourceOmittedFiles > 0) issues.push({ code: 'source-omitted-files', severity: 'warning', count: sourceOmittedFiles })
  if (files.length === 0) issues.push({ code: 'no-recorded-changes', severity: 'warning', count: 0 })
  if (checks.length === 0) issues.push({ code: 'no-checks', severity: 'warning', count: 0 })
  const status = failed > 0 ? 'needs-work' : issues.length > 0 ? 'review' : 'ready'
  return { status, passed, failed, unknown, issues }
}

function deriveNextSteps(readiness) {
  const steps = []
  const codes = new Set(readiness.issues.map(issue => issue.code))
  if (codes.has('failed-checks')) steps.push('Fix failed checks, then rerun them.')
  if (codes.has('unknown-checks')) steps.push('Confirm the outcome of checks whose result is unknown.')
  if (codes.has('no-checks')) steps.push('Run and record relevant validation before publishing.')
  if (codes.has('unattributed-changes')) steps.push('Review working-tree files that were not recorded by this session.')
  if (codes.has('unavailable-changes')) steps.push('Confirm file changes that are missing from the recorded evidence.')
  if (codes.has('omitted-files')) steps.push('Review distinct changed-file entries omitted by the 200-entry retention limit.')
  if (codes.has('source-omitted-files')) steps.push('Review additional changed-file references reported as omitted by the evidence source.')
  if (codes.has('unsuccessful-turns')) steps.push('Review work from failed, aborted, or interrupted turns.')
  if (codes.has('no-recorded-changes')) steps.push('Confirm the intended file changes or state why no files changed.')
  if (steps.length === 0) steps.push('Review the generated drafts and confirm their accuracy before publishing.')
  steps.push('Inspect the current workspace before continuing work.')
  return steps
}

function deriveHighlights(response, goal) {
  const priority = []
  const ordinary = []
  let heading = ''
  let inFence = false
  for (const rawLine of response.split('\n')) {
    const line = rawLine.trim()
    if (/^(`{3,}|~{3,})/u.test(line)) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    const headingMatch = /^#{1,6}\s+(.+)$/u.exec(line)
    if (headingMatch) {
      heading = headingMatch[1]
      continue
    }
    const bullet = /^(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.+)$/u.exec(line)
    if (!bullet) continue
    const text = compactHighlight(bullet[1])
    if (!isUsefulHighlight(text)) continue
    const highPriority = /(已实现|完成|变更|亮点|摘要|更新|新增|修复|implement|summary|highlights|changed|added|fixed|updated)/iu.test(heading)
    ;(highPriority ? priority : ordinary).push(text)
  }
  const selected = []
  for (const item of [...priority, ...ordinary]) {
    if (!selected.includes(item)) selected.push(item)
    if (selected.length >= MAX_HIGHLIGHTS) break
  }
  if (selected.length < 2) {
    for (const paragraph of deriveParagraphHighlights(response)) {
      if (!selected.includes(paragraph)) selected.push(paragraph)
      if (selected.length >= MAX_HIGHLIGHTS) break
    }
  }
  if (selected.length === 0 && goal) {
    const goalLine = compactHighlight(goal.split('\n').find(line => line.trim()) ?? '')
    if (goalLine) selected.push(clip(goalLine, 240))
  }
  return selected.slice(0, MAX_HIGHLIGHTS)
}

function deriveParagraphHighlights(response) {
  const paragraphs = []
  let current = []
  let inFence = false
  const flush = () => {
    if (current.length > 0) paragraphs.push(current.join(' '))
    current = []
  }
  for (const raw of response.split('\n')) {
    const line = raw.trim()
    if (/^(`{3,}|~{3,})/u.test(line)) {
      flush()
      inFence = !inFence
      continue
    }
    if (inFence) continue
    if (!line || /^#{1,6}\s+/u.test(line) || /^\|.*\|$/u.test(line) || /^(?:[-*+]|\d+[.)])\s+/u.test(line)) {
      flush()
      continue
    }
    // Quoted examples are usually copy the user can reuse, not a description of
    // the work itself. Keep them in the full response but out of PR highlights.
    if (/^>\s?/u.test(line)) {
      flush()
      continue
    }
    current.push(line)
  }
  flush()
  const highlights = []
  for (const paragraph of paragraphs) {
    const clean = compactHighlight(paragraph)
    if (!isUsefulHighlight(clean)) continue
    highlights.push(clip(clean, 260))
    if (highlights.length >= 4) break
  }
  return highlights
}

function compactHighlight(value) {
  return oneLine(String(value ?? '')
    .replace(/!\[[^\]]*\]\([^)]*\)/gu, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/gu, '$1')
    .replace(/<[^>]+>/gu, '')
    .replace(/(\*\*|__)(.*?)\1/gu, '$2')
    .replace(/~~(.*?)~~/gu, '$1'), 300)
}

function isUsefulHighlight(text) {
  if (text.length < 6) return false
  if (/^(?:发布前请|基础脱敏|review before publishing|generated locally)/iu.test(text)) return false
  if (/^https?:\/\//iu.test(text)) return false
  return true
}

function createDocuments(locale, data) {
  const zh = locale === 'zh'
  const title = data.title || (zh ? '未命名会话' : 'Untitled Session')
  const summary = data.highlights.length > 0
    ? data.highlights.map(item => `- ${item}`).join('\n')
    : (zh ? '本次会话没有记录可用的总结。' : 'No summary was recorded in this session.')
  const stateText = data.response || data.goal || (zh ? '本次会话没有记录可用的总结。' : 'No summary was recorded in this session.')
  const goal = data.goal || (zh ? '本次会话没有记录用户目标。' : 'No user goal was recorded in this session.')
  const fileSection = renderFiles(locale, data)
  const checkSection = renderChecks(locale, data.checks)
  const turnNote = renderTurnNote(locale, data.turns)
  const readinessNote = renderReadiness(locale, data.readiness)
  const localNote = zh
    ? '- 由 ShipLog 根据所选输入在本地生成。\n- 发布前请核对草稿；草稿不构成测试通过或安全证明。'
    : '- Generated locally by ShipLog from the selected inputs.\n- Review the draft before publishing; a generated draft is not proof that tests passed or that content is safe.'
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
        zh ? '## 为什么做' : '## Why',
        quote(clip(goal, 800)),
        zh ? '## 文件变更' : '## Changed files',
        fileSection,
        zh ? '## 验证记录' : '## Validation',
        checkSection,
        zh ? '## 发布检查' : '## Publishing checks',
        readinessNote,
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
        zh ? '## 发布检查' : '## Publishing checks',
        readinessNote,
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
        stateText,
        turnNote,
        zh ? '## 已完成' : '## Completed',
        summary,
        zh ? '## 文件变更' : '## Changed files',
        fileSection,
        zh ? '## 验证记录' : '## Validation',
        checkSection,
        zh ? '## 待确认与风险' : '## Open items and risks',
        readinessNote,
        zh ? '## 继续工作' : '## Continue from here',
        (zh ? deriveNextStepsZh(data.readiness) : deriveNextSteps(data.readiness)).map(step => `- ${step}`).join('\n'),
        zh ? '## 来源' : '## Source',
        `${zh ? '会话 ID' : 'Session ID'}: ${inlineCode(data.sessionId)}\n${zh ? '生成时间' : 'Generated'}: ${data.generatedAt}`,
      ]),
    },
  }
}

function deriveNextStepsZh(readiness) {
  const steps = []
  const codes = new Set(readiness.issues.map(issue => issue.code))
  if (codes.has('failed-checks')) steps.push('修复失败的检查，然后重新运行。')
  if (codes.has('unknown-checks')) steps.push('确认结果未知的检查是否真正完成。')
  if (codes.has('no-checks')) steps.push('发布前运行并记录相关验证。')
  if (codes.has('unattributed-changes')) steps.push('检查存在于工作区、但未被本次会话记录的改动。')
  if (codes.has('unavailable-changes')) steps.push('核对证据中缺失的文件变更。')
  if (codes.has('omitted-files')) steps.push('检查因 200 条保留上限而省略的不同文件条目。')
  if (codes.has('source-omitted-files')) steps.push('检查证据来源声明为已省略的额外变更文件记录。')
  if (codes.has('unsuccessful-turns')) steps.push('复查未完成、失败、中止或中断 Turn 中的工作。')
  if (codes.has('no-recorded-changes')) steps.push('确认预期的文件变更，或说明没有改动的原因。')
  if (steps.length === 0) steps.push('发布前核对生成的草稿是否准确。')
  steps.push('继续工作前检查当前工作区。')
  return steps
}

function renderFiles(locale, data) {
  const zh = locale === 'zh'
  const notes = []
  const attributed = data.files.filter(file => file.attributed)
  const unattributed = data.files.filter(file => !file.attributed)
  if (attributed.length > 0) {
    notes.push(...attributed.slice(0, MAX_LISTED_FILES).map(file => `- ${formatFile(locale, file)}`))
    if (attributed.length > MAX_LISTED_FILES) {
      notes.push(zh
        ? `- …另有 ${attributed.length - MAX_LISTED_FILES} 个文件未列出。`
        : `- …and ${attributed.length - MAX_LISTED_FILES} more files not listed.`)
    }
  }
  if (unattributed.length > 0) {
    notes.push(zh
      ? '_以下文件存在于当前 Git 工作区，但未被所选会话记录，可能早于本次会话：_'
      : '_These files exist in the current Git working tree but were not recorded by the selected session; they may predate it:_')
    notes.push(...unattributed.slice(0, MAX_LISTED_FILES).map(file => `- ${formatFile(locale, file)}`))
    if (unattributed.length > MAX_LISTED_FILES) {
      notes.push(zh
        ? `- …另有 ${unattributed.length - MAX_LISTED_FILES} 个未归因文件未列出。`
        : `- …and ${unattributed.length - MAX_LISTED_FILES} more unattributed files not listed.`)
    }
  }
  if (data.files.length === 0) {
    if (data.changeSummary.events > 0 || data.changeSummary.records > 0) {
      notes.push(zh
        ? '_没有可用的文件变更明细；较早的记录可能在 Host 重启后不再保留，Git 也没有提供可用差异。_'
        : '_No file-change details are available; earlier records may be lost after a Host restart, and Git provided no usable diff._')
    } else {
      notes.push(zh
        ? '_没有可用的文件变更记录；这不代表工作区没有变化。_'
        : '_No captured file-change record is available; this does not prove the workspace is unchanged._')
    }
  }
  const unavailable = Math.max(data.changeSummary.unavailable, data.changeSummary.events - data.changeSummary.records)
  if (unavailable > 0) {
    notes.push(zh
      ? `_${unavailable} 条会话变更记录不可用；列表可能不完整。_`
      : `_${unavailable} session change record(s) were unavailable; this list may be incomplete._`)
  }
  if (data.stats.omittedFiles > 0) {
    notes.push(zh
      ? `_另有 ${data.stats.omittedFiles} 个不同文件条目被 200 条保留上限省略；完整变更集可能更大。_`
      : `_${data.stats.omittedFiles} additional distinct file entr${data.stats.omittedFiles === 1 ? 'y was' : 'ies were'} omitted by the 200-entry retention limit; the complete change set may be larger._`)
  }
  if (data.stats.sourceOmittedFiles > 0) {
    notes.push(zh
      ? `_证据来源还报告了 ${data.stats.sourceOmittedFiles} 条未列出的变更文件记录；它们可能已被其他来源补回，或在不同 Turn 中重复。_`
      : `_The evidence source also reported ${data.stats.sourceOmittedFiles} changed-file reference(s) beyond its listed entries; other sources may have recovered them, or they may repeat across turns._`)
  }
  return notes.join('\n')
}

function formatFile(locale, file) {
  const labels = locale === 'zh'
    ? { added: '新增', modified: '修改', deleted: '删除', renamed: '重命名', conflict: '冲突', changed: '已变更' }
    : { added: 'added', modified: 'modified', deleted: 'deleted', renamed: 'renamed', conflict: 'conflict', changed: 'changed' }
  let suffix = ` — ${labels[file.status] ?? file.status}`
  if (!file.binary && !file.oversized && file.added !== undefined && file.deleted !== undefined) {
    suffix += ` (+${file.added}/-${file.deleted})`
  }
  return `${inlineCode(file.display)}${suffix}`
}

function renderChecks(locale, checks) {
  const zh = locale === 'zh'
  if (checks.length === 0) {
    return zh
      ? '_本次输入没有记录可识别的测试、构建或静态检查命令。_'
      : '_No recognizable test, build, or static-check command was recorded in the selected inputs._'
  }
  const labels = zh
    ? { passed: '通过', failed: '未通过', unknown: '结果未知' }
    : { passed: 'passed', failed: 'failed', unknown: 'result unknown' }
  const icons = { passed: '✅', failed: '❌', unknown: '⚠️' }
  const rows = checks.map(check => {
    const detail = check.detail ? ` ${escapeTable(check.detail)}` : ''
    return `| ${escapeTable(inlineCode(check.command))} | ${icons[check.status]} ${labels[check.status]}${detail} |`
  })
  return [
    zh ? '| 检查 | 结果 |' : '| Check | Result |',
    '| --- | --- |',
    ...rows,
  ].join('\n')
}

function renderTurnNote(locale, turns) {
  const zh = locale === 'zh'
  if (turns.unsuccessful.length > 0) {
    const list = turns.unsuccessful.join(', ')
    return zh
      ? `_注意：会话包含未完成或非成功状态的 Turn（${list}）；这些 Turn 的回复未作为完成成果摘要。_`
      : `_Note: this session contains unfinished or unsuccessful turn(s) (${list}). Their replies are excluded from completed-work summaries._`
  }
  if (turns.interruptedReplyExcluded) {
    return zh
      ? '_注意：已排除中断的部分回复，避免将其误写为完成成果。_'
      : '_Note: interrupted partial replies were excluded so they are not presented as completed work._'
  }
  return ''
}

function renderReadiness(locale, readiness) {
  const zh = locale === 'zh'
  if (readiness.issues.length === 0) {
    return zh
      ? '_已记录的输入中没有发现证据缺口。这不替代人工发布审查。_'
      : '_No evidence gaps were detected in the recorded inputs. This does not replace manual release review._'
  }
  const labels = zh
    ? {
        'failed-checks': count => `${count} 项检查未通过`,
        'unknown-checks': count => `${count} 项检查结果未知`,
        'unsuccessful-turns': (_count, issue) => `Turn 包含未完成或非成功状态：${issue.statuses.join(', ')}`,
        'interrupted-replies': () => '中断的部分回复已从成果摘要中排除',
        'unavailable-changes': count => `${count} 条会话变更记录不可用`,
        'unattributed-changes': count => `${count} 个 Git 工作区文件未被本次会话记录`,
        'omitted-files': count => `${count} 个不同文件条目被 200 条保留上限省略`,
        'source-omitted-files': count => `证据来源声明另有 ${count} 条变更文件记录未列出（可能已补回或跨 Turn 重复）`,
        'no-recorded-changes': () => '没有可用的文件变更证据',
        'no-checks': () => '没有记录可识别的验证命令',
      }
    : {
        'failed-checks': count => `${count} check(s) failed`,
        'unknown-checks': count => `${count} check(s) have an unknown result`,
        'unsuccessful-turns': (_count, issue) => `Turn(s) are unfinished or unsuccessful: ${issue.statuses.join(', ')}`,
        'interrupted-replies': () => 'Interrupted partial replies were excluded from the summary',
        'unavailable-changes': count => `${count} session change record(s) were unavailable`,
        'unattributed-changes': count => `${count} Git working-tree file(s) were not recorded by this session`,
        'omitted-files': count => `${count} distinct file entr${count === 1 ? 'y was' : 'ies were'} omitted by the 200-entry retention limit`,
        'source-omitted-files': count => `The evidence source reported ${count} additional unlisted changed-file reference(s); they may have been recovered or repeated across turns`,
        'no-recorded-changes': () => 'No file-change evidence is available',
        'no-checks': () => 'No recognizable validation command was recorded',
      }
  const icons = { error: '❌', warning: '⚠️', info: 'ℹ️' }
  return readiness.issues.map(issue => `- ${icons[issue.severity] ?? '•'} ${labels[issue.code]?.(issue.count ?? 0, issue) ?? issue.code}`).join('\n')
}

function validDate(value) {
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) return ''
  return new Date(value).toISOString()
}

function cleanId(value) {
  return typeof value === 'string' ? value.trim().slice(0, 200) : ''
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
  return `${sections.filter(section => typeof section === 'string' && section.trim() !== '').join('\n\n').replace(/\n{4,}/gu, '\n\n\n').trimEnd()}\n`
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

function escapeTable(text) {
  return String(text).replace(/\|/gu, '\\|').replace(/\n/gu, ' ')
}

function slugify(title, sessionId) {
  const slug = title.toLowerCase().replace(/[^\p{Letter}\p{Number}]+/gu, '-').replace(/^-+|-+$/gu, '').slice(0, 64)
  return slug || `session-${String(sessionId).replace(/[^\w-]/gu, '').slice(0, 16) || 'shiplog'}`
}

/** Redact common credential forms and return how many replacements were made. */
export function redactWithCount(text) {
  let count = 0
  const replace = (pattern, replacement) => {
    value = value.replace(pattern, (...args) => {
      count += 1
      return typeof replacement === 'function' ? replacement(...args) : replacement
    })
  }
  let value = String(text ?? '')
  replace(/\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}\b/gu, '[redacted]')
  replace(/\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/gu, '[redacted]')
  replace(/\b(Bearer\s+)[A-Za-z0-9._~+/-]{16,}=*/giu, (_match, prefix) => `${prefix}[redacted]`)
  replace(/(\b(?:api[\s_-]?key|access[\s_-]?token|auth[\s_-]?token|secret|password)\s*[:=]\s*)(["'])[^"']+\2/giu, (_match, prefix) => `${prefix}[redacted]`)
  replace(/(\b(?:api[\s_-]?key|access[\s_-]?token|auth[\s_-]?token|secret|password)\s*[:=]\s*)(?!\[redacted\])[^\s,"']+/giu, (_match, prefix) => `${prefix}[redacted]`)
  return { text: value, count }
}

/** Redact a narrow set of common credential forms; users must still review exports. */
export function redactSensitive(text) {
  return redactWithCount(text).text
}
