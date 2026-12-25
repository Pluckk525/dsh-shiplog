import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { buildGitInput } from './adapters.js'
import { buildShipLogFromInput } from './core.js'
import { selectDocuments } from './adapters.js'
import { VERSION } from './version.js'

const HELP = `ShipLog ${VERSION} — local, evidence-aware delivery documents

Usage:
  shiplog pr|release|handoff [options]
  shiplog generate [options]          Generate all three templates
  shiplog readiness [options]         Print release readiness and evidence gaps

Input (choose one):
  --input FILE                        Normalized ShipLog JSON (use - for stdin)
  --repo PATH                         Read Git evidence from this repository (default: .)
  --from REF --to REF                 Committed range; default is last reachable tag..HEAD
  --working-tree                      Use uncommitted working-tree changes instead of a range

Content:
  --title TEXT                        Document title
  --goal TEXT                         Goal / why context
  --summary TEXT                      Text used to derive concise highlights
  --summary-file FILE                 Read summary text from a UTF-8 file
  --check "COMMAND=STATUS"            Record a check; STATUS is passed, failed, or unknown (repeatable)

Output:
  --json                              Print the complete JSON payload
  --locale en|zh|both                 Draft locale (default: en)
  --template pr|release|handoff|all   Template override for the generate command
  --output-dir DIR                    Write Markdown files and shiplog.json
  --fail-on none|review|needs-work    Exit 2 when readiness reaches the threshold
  -h, --help                          Show help
  -v, --version                       Show version

Examples:
  shiplog pr --repo . --from v0.1.0 --to HEAD --locale zh
  shiplog release --working-tree --summary-file notes.txt --check "npm test=passed"
  shiplog generate --input session.json --output-dir shiplog-output --locale both

ShipLog never commits, pushes, uploads content, or calls a model from this CLI.`

/** Run the cross-platform CLI. Returns an exit code and writes only to injected streams. */
export async function runCli(argv, io = {}) {
  const stdout = io.stdout ?? (text => process.stdout.write(text))
  const stderr = io.stderr ?? (text => process.stderr.write(text))
  const cwd = io.cwd ?? process.cwd()
  const readStdin = io.readStdin ?? (() => readStream(process.stdin))
  const options = parseArgs(argv)
  if (options.help) {
    stdout(`${HELP}\n`)
    return 0
  }
  if (options.version) {
    stdout(`${VERSION}\n`)
    return 0
  }
  const command = options.command || 'generate'
  if (!['pr', 'release', 'handoff', 'generate', 'readiness'].includes(command)) {
    throw new Error(`Unknown command: ${command}. Run shiplog --help.`)
  }
  const template = command === 'generate' ? (options.template || 'all') : command === 'readiness' ? 'all' : command
  const input = await resolveInput(options, { cwd, readStdin })
  const payload = buildShipLogFromInput(input)
  if (command === 'readiness') {
    if (options.json) stdout(`${JSON.stringify({ readiness: payload.readiness, stats: payload.stats }, null, 2)}\n`)
    else stdout(`${formatReadiness(payload)}\n`)
    return shouldFail(options.failOn, payload.readiness.status) ? 2 : 0
  }
  const selected = selectDocuments(payload, { template, locale: options.locale })
  if (options.outputDir) {
    const written = await writeOutputs(payload, selected, options, cwd)
    if (options.json) stdout(`${JSON.stringify(payload, null, 2)}\n`)
    else {
      stdout(`ShipLog wrote ${written.files.length} document(s) to ${written.dir}\n`)
      for (const path of written.files) stdout(`  ${path}\n`)
      stdout(`Release readiness: ${payload.readiness.status}\n`)
    }
  } else if (options.json) {
    stdout(`${JSON.stringify(payload, null, 2)}\n`)
  } else {
    stdout(renderSelectedMarkdown(selected))
  }
  return shouldFail(options.failOn, payload.readiness.status) ? 2 : 0
}

function parseArgs(argv) {
  const options = {
    command: '', help: false, version: false, json: false, workingTree: false,
    locale: 'en', template: '', outputDir: '', input: '', repo: '.', from: '', to: '',
    title: '', goal: '', summary: '', summaryFile: '', checks: [], failOn: 'none',
  }
  const args = []
  for (const raw of argv) {
    if (raw.startsWith('--') && raw.includes('=')) {
      const index = raw.indexOf('=')
      args.push(raw.slice(0, index), raw.slice(index + 1))
    } else args.push(raw)
  }
  const value = (name, index) => {
    const next = args[index + 1]
    if (next === undefined) throw new Error(`${name} requires a value`)
    return next
  }
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]
    if (!arg.startsWith('-') && options.command === '') {
      options.command = arg.toLowerCase()
      continue
    }
    switch (arg) {
      case '-h': case '--help': options.help = true; break
      case '-v': case '--version': options.version = true; break
      case '--json': options.json = true; break
      case '--working-tree': options.workingTree = true; break
      case '--input': options.input = value(arg, index++); break
      case '--repo': options.repo = value(arg, index++); break
      case '--from': options.from = value(arg, index++); break
      case '--to': options.to = value(arg, index++); break
      case '--title': options.title = value(arg, index++); break
      case '--goal': options.goal = value(arg, index++); break
      case '--summary': options.summary = value(arg, index++); break
      case '--summary-file': options.summaryFile = value(arg, index++); break
      case '--check': options.checks.push(parseCheck(value(arg, index++))); break
      case '--locale': options.locale = value(arg, index++).toLowerCase(); break
      case '--template': options.template = value(arg, index++).toLowerCase(); break
      case '--output-dir': options.outputDir = value(arg, index++); break
      case '--fail-on': options.failOn = value(arg, index++).toLowerCase(); break
      default: throw new Error(`Unknown option: ${arg}`)
    }
  }
  if (!['en', 'zh', 'both'].includes(options.locale)) throw new Error('--locale must be en, zh, or both')
  if (options.template && !['pr', 'release', 'handoff', 'all'].includes(options.template)) throw new Error('Unknown --template value')
  if (!['none', 'review', 'needs-work'].includes(options.failOn)) throw new Error('--fail-on must be none, review, or needs-work')
  if (options.input && options.workingTree) throw new Error('--input and --working-tree are mutually exclusive')
  return options
}

function parseCheck(value) {
  const index = value.lastIndexOf('=')
  if (index <= 0) throw new Error('--check must use COMMAND=passed|failed|unknown')
  const command = value.slice(0, index).trim()
  const rawStatus = value.slice(index + 1).trim().toLowerCase()
  const status = ['pass', 'passed'].includes(rawStatus) ? 'passed'
    : ['fail', 'failed'].includes(rawStatus) ? 'failed'
      : rawStatus === 'unknown' ? 'unknown' : ''
  if (!command || !status) throw new Error('--check must use COMMAND=passed|failed|unknown')
  return { command, status }
}

async function resolveInput(options, { cwd, readStdin }) {
  if (options.input) {
    const text = options.input === '-' ? await readStdin() : await readFile(resolve(cwd, options.input), 'utf8')
    let parsed
    try { parsed = JSON.parse(text) } catch { throw new Error('ShipLog input is not valid JSON') }
    return parsed
  }
  let summary = options.summary
  if (options.summaryFile) summary = (await readFile(resolve(cwd, options.summaryFile), 'utf8')).trim()
  return buildGitInput({
    repoPath: resolve(cwd, options.repo),
    workingTree: options.workingTree,
    fromRef: options.from || undefined,
    toRef: options.to || 'HEAD',
    title: options.title || undefined,
    goal: options.goal || undefined,
    summary: summary || undefined,
    checks: options.checks,
  })
}

async function writeOutputs(payload, selected, options, cwd) {
  const dir = resolve(cwd, options.outputDir)
  await mkdir(dir, { recursive: true })
  const files = []
  for (const [locale, templates] of Object.entries(selected.documents)) {
    const localeDir = options.locale === 'both' ? join(dir, locale) : dir
    await mkdir(localeDir, { recursive: true })
    for (const document of Object.values(templates)) {
      const path = join(localeDir, document.filename)
      await writeFile(path, document.markdown, 'utf8')
      files.push(path)
    }
  }
  const manifest = join(dir, 'shiplog.json')
  await writeFile(manifest, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  files.push(manifest)
  return { dir, files }
}

function renderSelectedMarkdown(selected) {
  const entries = []
  for (const [locale, templates] of Object.entries(selected.documents)) {
    for (const [template, document] of Object.entries(templates)) {
      entries.push({ locale, template, document })
    }
  }
  if (entries.length === 1) return entries[0].document.markdown
  return entries.map(({ locale, template, document }) =>
    `<!-- shiplog:${locale}:${template} -->\n${document.markdown.trimEnd()}\n`).join('\n')
}

function formatReadiness(payload) {
  const { readiness, stats } = payload
  const lines = [
    `Release readiness: ${readiness.status}`,
    `Files: ${stats.files} (${stats.recordedFiles} recorded, ${stats.unattributedFiles} unattributed)`,
    `Checks: ${stats.checks} (${stats.passed} passed, ${stats.failed} failed, ${stats.unknown} unknown)`,
  ]
  if (readiness.issues.length > 0) {
    lines.push('Issues:')
    for (const issue of readiness.issues) {
      const detail = issue.code === 'unsuccessful-turns' ? ` (${issue.statuses.join(', ')})`
        : issue.count !== undefined && issue.count > 0 ? ` (${issue.count})` : ''
      lines.push(`  - ${issue.code}${detail}`)
    }
  } else lines.push('No evidence gaps were detected in the recorded inputs.')
  return lines.join('\n')
}

function shouldFail(mode, status) {
  if (mode === 'none') return false
  if (mode === 'review') return status !== 'ready'
  return status === 'needs-work'
}

function readStream(stream) {
  return new Promise((resolvePromise, reject) => {
    let value = ''
    stream.setEncoding('utf8')
    stream.on('data', chunk => { value += chunk })
    stream.on('end', () => resolvePromise(value))
    stream.on('error', reject)
  })
}

export { HELP }
