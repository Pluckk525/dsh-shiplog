import assert from 'node:assert/strict'
import { spawn, execFile } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { handleMcpMessage, TOOLS } from '../lib/mcp.js'

const run = promisify(execFile)
const git = (cwd, ...args) => run('git', ['-C', cwd, ...args], { windowsHide: true })
const bin = fileURLToPath(new URL('../bin/shiplog-mcp.js', import.meta.url))

test('MCP initialize, discovery, notifications, and errors follow JSON-RPC', async () => {
  const initialized = await handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } })
  assert.equal(initialized.result.protocolVersion, '2025-06-18')
  assert.equal(initialized.result.serverInfo.version, '0.2.0')
  assert.equal((await handleMcpMessage({ jsonrpc: '2.0', method: 'notifications/initialized' })), null)
  const listed = await handleMcpMessage({ jsonrpc: '2.0', id: 'tools', method: 'tools/list' })
  assert.deepEqual(listed.result.tools.map(tool => tool.name), ['generate_shiplog', 'generate_shiplog_from_git'])
  assert.deepEqual(TOOLS[0].inputSchema.properties.checks.type, 'array')
  assert.equal((await handleMcpMessage({ jsonrpc: '2.0', id: 2, method: 'ping' })).result.constructor, Object)
  assert.equal((await handleMcpMessage({ jsonrpc: '2.0', id: 3, method: 'unknown/method' })).error.code, -32601)
  assert.equal((await handleMcpMessage({ bad: true })).error.code, -32600)
})

test('MCP tool returns structured bilingual drafts, readiness, and errors', async () => {
  const response = await handleMcpMessage({
    jsonrpc: '2.0', id: 4, method: 'tools/call',
    params: {
      name: 'generate_shiplog',
      arguments: {
        title: 'MCP test', goal: 'Generate from any MCP client.',
        summary: '## Done\n\n- Added MCP support\n- Added release readiness',
        files: ['lib/mcp.js'], checks: [{ command: 'npm test', status: 'passed' }],
        locale: 'both',
      },
    },
  })
  assert.equal(response.result.isError, false)
  assert.equal(response.result.structuredContent.readiness.status, 'ready')
  assert.match(response.result.structuredContent.documents.en.pr.markdown, /Added MCP support/)
  assert.match(response.result.structuredContent.documents.zh.handoff.markdown, /## 已验证|## 验证记录/)
  assert.equal(JSON.parse(response.result.content[0].text).readiness.status, 'ready')

  const unknown = await handleMcpMessage({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'nope', arguments: {} } })
  assert.equal(unknown.result.isError, true)
  const missing = await handleMcpMessage({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'generate_shiplog_from_git', arguments: {} } })
  assert.match(missing.result.content[0].text, /repoPath is required/)
})

test('MCP Git tool reads actual changes with explicit readiness gaps', async t => {
  const repo = await mkdtemp(join(tmpdir(), 'shiplog-mcp-git-'))
  t.after(() => rm(repo, { recursive: true, force: true }))
  await git(repo, 'init', '-b', 'main')
  await git(repo, 'config', 'user.name', 'ShipLog Test')
  await git(repo, 'config', 'user.email', 'shiplog@example.invalid')
  await writeFile(join(repo, 'one.txt'), 'first\n')
  await git(repo, 'add', '.')
  await git(repo, 'commit', '-m', 'feat: first')
  await writeFile(join(repo, 'untracked.txt'), 'new\n')
  const response = await handleMcpMessage({
    jsonrpc: '2.0', id: 7, method: 'tools/call',
    params: { name: 'generate_shiplog_from_git', arguments: { repoPath: repo, workingTree: true, locale: 'en' } },
  }, { cwd: tmpdir() })
  assert.equal(response.result.isError, false)
  const result = response.result.structuredContent
  assert.equal(result.stats.unattributedFiles, 1)
  assert.ok(result.readiness.issues.some(issue => issue.code === 'unattributed-changes'))
  assert.match(result.documents.en.pr.markdown, /untracked\.txt/)
})

test('MCP stdio entry speaks newline-delimited JSON and exits on EOF', async () => {
  const child = spawn(process.execPath, [bin], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
  let stdout = ''
  let stderr = ''
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  child.stdout.on('data', chunk => { stdout += chunk })
  child.stderr.on('data', chunk => { stderr += chunk })
  const messages = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'generate_shiplog', arguments: { title: 'Stdio', summary: 'Added stdio transport.', files: [], checks: [], locale: 'en' } } },
  ]
  child.stdin.end(`${messages.map(message => JSON.stringify(message)).join('\n')}\n`)
  const [code] = await once(child, 'close')
  assert.equal(code, 0)
  assert.equal(stderr, '')
  const responses = stdout.trim().split('\n').map(line => JSON.parse(line))
  assert.equal(responses.length, 2)
  assert.equal(responses[0].result.serverInfo.name, 'shiplog')
  assert.equal(responses[1].result.structuredContent.documents.en.pr.title, 'Stdio')
})
