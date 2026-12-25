import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { buildGitInput, selectDocuments } from './adapters.js'
import { buildShipLogFromInput } from './core.js'

/** Execute the JavaScript GitHub Action with injectable environment and streams for tests. */
export async function runAction(env = process.env, io = {}) {
  const cwd = io.cwd ?? env.GITHUB_WORKSPACE ?? process.cwd()
  const output = io.stdout ?? (text => process.stdout.write(text))
  const input = name => env[`INPUT_${name.toUpperCase()}`] ?? ''
  const mode = input('mode') || 'all'
  const locale = input('locale') || 'both'
  const repoPath = resolve(cwd, input('repo') || '.')
  const event = await readEvent(env)
  let base = input('base')
  let head = input('head')
  if (!head) head = event?.pull_request?.head?.sha || event?.after || env.GITHUB_SHA || 'HEAD'
  if (!base) {
    if (event?.pull_request?.base?.sha) base = event.pull_request.base.sha
    else if (typeof event?.before === 'string' && !/^0+$/u.test(event.before)) base = event.before
  }
  let summary = input('summary')
  if (!summary && input('summary_file')) summary = (await readFile(resolve(cwd, input('summary_file')), 'utf8')).trim()
  if (!summary && event?.pull_request?.body) summary = String(event.pull_request.body)
  let checks = []
  if (input('checks').trim()) {
    try { checks = JSON.parse(input('checks')) } catch { throw new Error('ShipLog input "checks" is not valid JSON') }
    if (!Array.isArray(checks)) throw new Error('ShipLog input "checks" must be a JSON array')
  }
  const normalized = await buildGitInput({
    repoPath,
    workingTree: input('working_tree') === 'true',
    fromRef: base || undefined,
    toRef: head,
    title: input('title') || undefined,
    goal: input('goal') || event?.pull_request?.title || undefined,
    summary: summary || undefined,
    checks,
  })
  const payload = buildShipLogFromInput(normalized)
  const selected = selectDocuments(payload, { template: mode, locale })
  const outputDir = resolve(cwd, input('output_dir') || 'shiplog-output')
  await mkdir(outputDir, { recursive: true })
  const written = []
  const outputs = {}
  for (const [lang, templates] of Object.entries(selected.documents)) {
    const langDir = locale === 'both' ? join(outputDir, lang) : outputDir
    await mkdir(langDir, { recursive: true })
    for (const [template, document] of Object.entries(templates)) {
      const path = join(langDir, document.filename)
      await writeFile(path, document.markdown, 'utf8')
      written.push(path)
      outputs[`${lang}_${template}_path`] = path
    }
  }
  const manifest = join(outputDir, 'shiplog.json')
  await writeFile(manifest, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  if (env.GITHUB_OUTPUT) {
    const lines = [
      `readiness=${payload.readiness.status}`,
      `output_dir=${outputDir}`,
      `manifest=${manifest}`,
      ...Object.entries(outputs).map(([key, value]) => `${key}=${value}`),
    ]
    await appendFile(env.GITHUB_OUTPUT, `${lines.join('\n')}\n`, 'utf8')
  }
  const stepSummary = renderStepSummary(payload, written, outputDir)
  if (env.GITHUB_STEP_SUMMARY) await appendFile(env.GITHUB_STEP_SUMMARY, stepSummary, 'utf8')
  if (env.SHIPLOG_ACTION_JSON === 'true') output(`${JSON.stringify({ readiness: payload.readiness, files: written, manifest })}\n`)
  else output(`ShipLog generated ${written.length} Markdown document(s); readiness: ${payload.readiness.status}\n`)
  return { payload, selected, files: written, manifest, outputDir }
}

async function readEvent(env) {
  if (!env.GITHUB_EVENT_PATH) return null
  try { return JSON.parse(await readFile(env.GITHUB_EVENT_PATH, 'utf8')) } catch { return null }
}

function renderStepSummary(payload, written, outputDir) {
  const { readiness, stats } = payload
  const icon = readiness.status === 'ready' ? '✅' : readiness.status === 'needs-work' ? '❌' : '⚠️'
  const lines = [
    `## ${icon} ShipLog — release readiness: \`${readiness.status}\``,
    '',
    `- Files: **${stats.files}** (${stats.recordedFiles} recorded, ${stats.unattributedFiles} unattributed)`,
    `- Checks: **${stats.checks}** (${stats.passed} passed, ${stats.failed} failed, ${stats.unknown} unknown)`,
    `- Redactions: **${stats.redactions}** possible credential value(s) masked`,
  ]
  if (readiness.issues.length > 0) {
    lines.push('', '### Review before publishing')
    for (const issue of readiness.issues) {
      const detail = issue.code === 'unsuccessful-turns' ? `: ${issue.statuses.join(', ')}`
        : issue.count > 0 ? ` (${issue.count})` : ''
      lines.push(`- \`${issue.code}\`${detail}`)
    }
  }
  lines.push('', '### Generated documents', '')
  for (const path of written) lines.push(`- \`${path.slice(outputDir.length).replace(/^[/\\]/u, '')}\``)
  lines.push('', 'Review the drafts before publishing. ShipLog did not commit, push, or call a model.', '')
  return `${lines.join('\n')}\n`
}

const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  runAction().catch(error => {
    process.stderr.write(`shiplog-action: ${error instanceof Error ? error.message : String(error)}\n`)
    process.exitCode = 1
  })
}
