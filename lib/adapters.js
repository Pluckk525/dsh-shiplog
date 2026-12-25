import { basename } from 'node:path'
import { readGitRange, readGitWorkingTree } from './git.js'

/** Create the normalized input accepted by the shared core from simple AI/tool fields. */
export function createSimpleInput(args = {}) {
  if (args === null || typeof args !== 'object' || Array.isArray(args)) args = {}
  if (args !== null && typeof args === 'object' && Number(args.schemaVersion) === 1) return args
  const files = normalizeFileArgs(args.files)
  const checks = Array.isArray(args.checks) ? args.checks : []
  const total = files.length
  return {
    schemaVersion: 1,
    sessionId: cleanString(args.sessionId) || 'remote-session',
    title: cleanString(args.title),
    goal: cleanString(args.goal),
    response: cleanString(args.summary ?? args.response),
    highlights: Array.isArray(args.highlights) ? args.highlights : undefined,
    turns: {
      total: Number.isSafeInteger(args.turnCount) && args.turnCount >= 0 ? args.turnCount : 0,
      unsuccessful: Array.isArray(args.unsuccessfulTurns) ? args.unsuccessfulTurns : [],
      interruptedReplyExcluded: args.interruptedReplyExcluded === true,
    },
    files,
    checks,
    changeSummary: {
      events: files.length,
      records: files.length,
      unavailable: Number.isSafeInteger(args.unavailableChangeRecords) && args.unavailableChangeRecords >= 0
        ? args.unavailableChangeRecords
        : 0,
      omittedFiles: Number.isSafeInteger(args.omittedFiles) && args.omittedFiles >= 0 ? args.omittedFiles : 0,
    },
    ...(validDate(args.generatedAt) ? { generatedAt: args.generatedAt } : {}),
  }
}

function normalizeFileArgs(value) {
  if (!Array.isArray(value)) return []
  return value.flatMap(item => {
    if (typeof item === 'string' && item.trim()) {
      return [{ path: item.trim(), status: 'changed', sources: ['input'], attributed: true }]
    }
    if (item !== null && typeof item === 'object' && typeof item.path === 'string' && item.path.trim()) {
      return [{ ...item, sources: Array.isArray(item.sources) ? item.sources : ['input'], attributed: item.attributed !== false }]
    }
    return []
  })
}

/**
 * Build normalized input from actual Git evidence. `workingTree` explicitly
 * selects uncommitted changes; otherwise a committed range is read.
 */
export async function buildGitInput(options = {}) {
  const repoPath = options.repoPath || '.'
  const evidence = options.workingTree === true
    ? await readGitWorkingTree(repoPath, options)
    : await readGitRange(repoPath, options)
  if (!evidence.available) {
    throw Object.assign(new Error(`Git evidence unavailable: ${evidence.reason}`), { code: 'SHIPLOG_GIT_UNAVAILABLE' })
  }
  const project = basename(evidence.root) || 'project'
  const title = cleanString(options.title) || project
  const files = evidence.files.map(file => ({
    ...file,
    sources: evidence.mode === 'working-tree' ? ['git-working-tree'] : ['git-diff'],
    attributed: evidence.mode !== 'working-tree',
  }))
  const commits = Array.isArray(evidence.commits) ? evidence.commits : []
  const rangeLabel = evidence.mode === 'range'
    ? `${String(evidence.fromRef).slice(0, 12)}..${String(evidence.toRef).slice(0, 12)}`
    : 'working tree'
  const defaultGoal = evidence.mode === 'range'
    ? `Prepare release documentation for ${project}, commit range ${rangeLabel}.`
    : `Review uncommitted changes in ${project}.`
  const defaultSummary = commits.length > 0
    ? commits.slice(0, 8).map(subject => `- ${subject}`).join('\n')
    : files.slice(0, 8).map(file => `- ${capitalize(file.status)} ${file.display}`).join('\n')
  const checks = Array.isArray(options.checks) ? options.checks : []
  return {
    schemaVersion: 1,
    sessionId: `${project}@${evidence.mode === 'range' ? String(evidence.toRef).slice(0, 12) : 'working-tree'}`,
    title,
    goal: cleanString(options.goal) || defaultGoal,
    response: cleanString(options.summary) || defaultSummary,
    highlights: Array.isArray(options.highlights) ? options.highlights : undefined,
    turns: { total: commits.length, unsuccessful: [], interruptedReplyExcluded: false },
    files,
    checks,
    changeSummary: evidence.mode === 'range'
      ? { events: commits.length, records: commits.length, unavailable: 0 }
      : { events: 0, records: 0, unavailable: 0 },
    ...(validDate(options.generatedAt) ? { generatedAt: options.generatedAt } : {}),
  }
}

/** Select templates/locales from a generated payload for a tool or CLI caller. */
export function selectDocuments(payload, options = {}) {
  const template = options.template || 'all'
  const locale = options.locale || 'both'
  if (!['pr', 'release', 'handoff', 'all'].includes(template)) throw new TypeError('Unknown ShipLog template')
  if (!['en', 'zh', 'both'].includes(locale)) throw new TypeError('Unknown ShipLog locale')
  const locales = locale === 'both' ? ['en', 'zh'] : [locale]
  const templates = template === 'all' ? ['pr', 'release', 'handoff'] : [template]
  return {
    schemaVersion: payload.schemaVersion,
    title: payload.title,
    generatedAt: payload.generatedAt,
    readiness: payload.readiness,
    stats: payload.stats,
    documents: Object.fromEntries(locales.map(code => [
      code,
      Object.fromEntries(templates.map(name => [name, payload.documents[code][name]])),
    ])),
  }
}

function cleanString(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function validDate(value) {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value))
}

function capitalize(value) {
  return value ? `${value[0].toUpperCase()}${value.slice(1)}` : 'Changed'
}
