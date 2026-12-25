import { execFile } from 'node:child_process'
import { resolve as resolvePath } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'
const EMPTY_TREE_SHA256 = '6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321'

/**
 * Read changed files from a Git working tree without modifying the index.
 * Used as supplemental evidence by the DSH Host. Files are intentionally
 * marked as unattributed until the adapter matches them with Session records.
 */
export async function readGitWorkingTree(cwd, options = {}) {
  if (typeof cwd !== 'string' || cwd.trim() === '') return unavailable('missing-directory')
  try {
    const root = await resolveRoot(cwd, options)
    const { stdout } = await git(cwd, [
      '-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false',
      'status', '--porcelain=v1', '-z', '--untracked-files=all',
    ], options)
    const files = parsePorcelain(stdout).map(file => ({ ...file, key: gitPathKey(root, file.path) }))
    return { available: true, root, mode: 'working-tree', files }
  } catch (error) {
    return unavailable(gitFailureReason(error))
  }
}

/**
 * Read a committed Git range as attributed change evidence. The returned
 * commit subjects can seed deterministic highlights when no model summary is
 * supplied. Refs are validated independently before being passed to Git.
 */
export async function readGitRange(repoPath, options = {}) {
  const root = await resolveRoot(repoPath, options)
  const toRef = await verifyCommit(root, options.toRef || 'HEAD', options)
  let fromRef = options.fromRef
  let emptyTree = EMPTY_TREE
  if (!fromRef) {
    const format = (await git(root, ['rev-parse', '--show-object-format'], options).catch(() => ({ stdout: 'sha1' }))).stdout.trim()
    emptyTree = format === 'sha256' ? EMPTY_TREE_SHA256 : EMPTY_TREE
    try {
      const described = (await git(root, ['describe', '--tags', '--abbrev=0', toRef], options)).stdout.trim()
      fromRef = described ? await verifyCommit(root, described, options) : emptyTree
    } catch {
      fromRef = emptyTree
    }
  } else {
    fromRef = await verifyCommit(root, fromRef, options)
  }
  const { stdout } = await git(root, [
    'diff', '--name-status', '--no-renames', '-z', fromRef, toRef, '--',
  ], options)
  const files = parseNameStatus(stdout).map(file => ({ ...file, key: gitPathKey(root, file.path) }))
  const logArgs = fromRef === emptyTree
    ? ['log', '--format=%s', '--max-count=30', toRef]
    : ['log', '--format=%s', '--max-count=30', `${fromRef}..${toRef}`]
  const subjects = (await git(root, logArgs, options)).stdout
    .split(/\r?\n/u).map(line => line.trim()).filter(Boolean)
  return {
    available: true,
    root,
    mode: 'range',
    fromRef,
    toRef,
    files,
    commits: subjects,
  }
}

async function resolveRoot(cwd, options) {
  let stdout
  try {
    ({ stdout } = await git(cwd, ['rev-parse', '--show-toplevel'], options))
  } catch (error) {
    if (gitFailureReason(error) === 'not-a-repository') {
      throw Object.assign(new Error('Not a Git repository'), { code: 'SHIPLOG_NOT_GIT_REPOSITORY' })
    }
    throw error
  }
  const root = stdout.trim()
  if (!root) throw Object.assign(new Error('Git did not report a working-tree root'), { code: 'SHIPLOG_NOT_GIT_REPOSITORY' })
  return root
}

async function verifyCommit(root, ref, options) {
  if (typeof ref !== 'string' || ref.trim() === '' || ref.includes('\0')) {
    throw Object.assign(new Error('Invalid Git ref'), { code: 'SHIPLOG_INVALID_REF' })
  }
  try {
    return (await git(root, ['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`], options)).stdout.trim()
  } catch (error) {
    throw Object.assign(new Error(`Unknown Git commit: ${ref}`), { code: 'SHIPLOG_INVALID_REF', cause: error })
  }
}

async function git(cwd, args, options) {
  const timeout = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : 5000
  const maxBuffer = Number.isFinite(options.maxBuffer) && options.maxBuffer > 1024 ? options.maxBuffer : 4 * 1024 * 1024
  const env = {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_PAGER: 'cat',
  }
  delete env.GIT_DIR
  delete env.GIT_WORK_TREE
  delete env.GIT_INDEX_FILE
  delete env.GIT_COMMON_DIR
  try {
    const result = await run('git', ['-C', cwd, '--no-pager', ...args], {
      timeout,
      maxBuffer,
      env,
      windowsHide: true,
      signal: options.signal,
    })
    return { stdout: String(result.stdout ?? ''), stderr: String(result.stderr ?? '') }
  } catch (error) {
    if (error?.name === 'AbortError') throw error
    const wrapped = new Error('Git command failed')
    wrapped.code = error?.code
    wrapped.killed = error?.killed
    wrapped.stderr = String(error?.stderr ?? '')
    const diagnostic = `${String(error?.message ?? '')} ${wrapped.stderr}`
    wrapped.reason = error?.code === 'ENOENT' ? 'git-unavailable'
      : error?.killed ? 'timeout'
        : /not a git repository|not a git work tree/iu.test(diagnostic) ? 'not-a-repository'
          : 'git-error'
    throw wrapped
  }
}

function parsePorcelain(stdout) {
  const tokens = stdout.split('\0')
  const files = []
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]
    if (token.length < 4) continue
    const x = token[0]
    const y = token[1]
    const path = normalizePath(token.slice(3))
    if (!path) continue
    if (x === 'R' || x === 'C' || y === 'R' || y === 'C') index += 1
    const status = fileStatus(x, y)
    files.push({ path, display: path, status })
  }
  return files
}

function parseNameStatus(stdout) {
  const tokens = stdout.split('\0')
  const files = []
  for (let index = 0; index + 1 < tokens.length; index += 2) {
    const code = tokens[index].trim()
    const path = normalizePath(tokens[index + 1])
    if (!code || !path) continue
    const status = code.startsWith('A') ? 'added'
      : code.startsWith('D') ? 'deleted'
        : code.startsWith('U') ? 'conflict'
          : 'modified'
    files.push({ path, display: path, status, sources: ['git-diff'], attributed: true })
  }
  return files
}

function gitPathKey(root, path) {
  try {
    const absolute = resolvePath(root, path)
    return `path:${process.platform === 'win32' ? absolute.toLowerCase() : absolute}`
  } catch {
    return ''
  }
}

function fileStatus(x, y) {
  if (x === '?' && y === '?') return 'added'
  if (x === 'U' || y === 'U' || (x === 'A' && y === 'A') || (x === 'D' && y === 'D')) return 'conflict'
  if (x === 'A') return 'added'
  if (x === 'D' || y === 'D') return 'deleted'
  if (x === 'R' || y === 'R' || x === 'C' || y === 'C') return 'renamed'
  return 'modified'
}

function normalizePath(path) {
  return String(path ?? '').replace(/\\/gu, '/').replace(/^\.\//u, '').trim().slice(0, 500)
}

function unavailable(reason) {
  return { available: false, reason, files: [] }
}

function gitFailureReason(error) {
  if (error?.code === 'SHIPLOG_NOT_GIT_REPOSITORY') return 'not-a-repository'
  if (error?.reason) return error.reason
  if (error?.code === 'ENOENT') return 'git-unavailable'
  if (error?.code === 'ABORT_ERR') return 'aborted'
  if (error?.killed) return 'timeout'
  if (/not a git repository/iu.test(error?.stderr || '')) return 'not-a-repository'
  return 'git-error'
}

export { EMPTY_TREE, EMPTY_TREE_SHA256 }
