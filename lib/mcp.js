import { resolve } from 'node:path'
import process from 'node:process'
import { createInterface } from 'node:readline'
import { buildGitInput, createSimpleInput, selectDocuments } from './adapters.js'
import { buildShipLogFromInput } from './core.js'
import { VERSION } from './version.js'

const SUPPORTED_PROTOCOLS = new Set(['2024-11-05', '2025-03-26', '2025-06-18'])
const CHECK_SCHEMA = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      command: { type: 'string' },
      status: { type: 'string', enum: ['passed', 'failed', 'unknown'] },
      detail: { type: 'string' },
    },
    required: ['command', 'status'],
  },
}
const TOOLS = [
  {
    name: 'generate_shiplog',
    description: 'Generate local, evidence-aware ShipLog drafts (PR description, release notes, handoff) and release readiness from a summary, files, and validation records. Does not call a model or modify files.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Document title.' },
        goal: { type: 'string', description: 'What the work was trying to achieve.' },
        summary: { type: 'string', description: 'Assistant final answer or other source text; concise highlights are derived deterministically.' },
        highlights: { type: 'array', items: { type: 'string' }, description: 'Optional explicit summary bullets.' },
        files: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              path: { type: 'string' },
              status: { type: 'string', enum: ['added', 'modified', 'deleted', 'renamed', 'conflict', 'changed'] },
            },
            required: ['path'],
          },
        },
        checks: CHECK_SCHEMA,
        turnCount: { type: 'integer', minimum: 0 },
        unsuccessfulTurns: { type: 'array', items: { type: 'string' } },
        omittedFiles: { type: 'integer', minimum: 0, description: 'Known additional file entries omitted before this call.' },
        template: { type: 'string', enum: ['all', 'pr', 'release', 'handoff'], default: 'all' },
        locale: { type: 'string', enum: ['en', 'zh', 'both'], default: 'en' },
      },
    },
  },
  {
    name: 'generate_shiplog_from_git',
    description: 'Read actual Git changes from a local repository and generate ShipLog drafts with source-aware file evidence and release readiness. Read-only: does not commit, push, or call a model.',
    inputSchema: {
      type: 'object',
      properties: {
        repoPath: { type: 'string', description: 'Local repository path, absolute or relative to the MCP server working directory.' },
        workingTree: { type: 'boolean', description: 'When true, read uncommitted working-tree files (reported as unattributed). Otherwise read a committed range.' },
        fromRef: { type: 'string', description: 'Start ref/tag/commit for the range. Defaults to the last reachable tag.' },
        toRef: { type: 'string', default: 'HEAD' },
        title: { type: 'string' },
        goal: { type: 'string' },
        summary: { type: 'string', description: 'Optional summary; when omitted, deterministic highlights come from commit subjects or file names.' },
        highlights: { type: 'array', items: { type: 'string' } },
        checks: CHECK_SCHEMA,
        template: { type: 'string', enum: ['all', 'pr', 'release', 'handoff'], default: 'all' },
        locale: { type: 'string', enum: ['en', 'zh', 'both'], default: 'en' },
      },
      required: ['repoPath'],
    },
  },
]

/** Handle one JSON-RPC/MCP message. Exported for deterministic protocol tests. */
export async function handleMcpMessage(message, context = {}) {
  const cwd = context.cwd ?? process.cwd()
  if (message === null || typeof message !== 'object' || Array.isArray(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    return rpcError(message?.id ?? null, -32600, 'Invalid JSON-RPC request')
  }
  const isNotification = !Object.prototype.hasOwnProperty.call(message, 'id')
  const id = message.id ?? null
  const params = message.params !== null && typeof message.params === 'object' ? message.params : {}
  if (isNotification) return null
  try {
    switch (message.method) {
      case 'initialize': {
        const requested = params.protocolVersion
        return rpcResult(id, {
          protocolVersion: SUPPORTED_PROTOCOLS.has(requested) ? requested : '2024-11-05',
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'shiplog', version: VERSION },
          instructions: 'Generate local ShipLog drafts with generate_shiplog or generate_shiplog_from_git. Review the returned readiness and documents before publishing; tools do not call a model or write files.',
        })
      }
      case 'ping': return rpcResult(id, {})
      case 'tools/list': return rpcResult(id, { tools: TOOLS })
      case 'tools/call': return await callTool(id, params, cwd)
      default: return rpcError(id, -32601, `Method not found: ${message.method}`)
    }
  } catch (error) {
    return rpcError(id, -32603, error instanceof Error ? error.message : 'Internal error')
  }
}

async function callTool(id, params, cwd) {
  const args = params.arguments !== null && typeof params.arguments === 'object' ? params.arguments : {}
  if (params.name !== 'generate_shiplog' && params.name !== 'generate_shiplog_from_git') {
    return rpcResult(id, toolError(`Unknown tool: ${String(params.name)}`))
  }
  try {
    let input
    if (params.name === 'generate_shiplog') {
      input = createSimpleInput(args)
    } else {
      if (typeof args.repoPath !== 'string' || args.repoPath.trim() === '') return rpcResult(id, toolError('repoPath is required'))
      input = await buildGitInput({
        repoPath: resolve(cwd, args.repoPath),
        workingTree: args.workingTree === true,
        fromRef: typeof args.fromRef === 'string' ? args.fromRef : undefined,
        toRef: typeof args.toRef === 'string' ? args.toRef : 'HEAD',
        title: args.title,
        goal: args.goal,
        summary: args.summary,
        highlights: args.highlights,
        checks: args.checks,
      })
    }
    const payload = buildShipLogFromInput(input)
    const selected = selectDocuments(payload, {
      template: args.template || 'all',
      locale: args.locale || 'en',
    })
    return rpcResult(id, {
      content: [{ type: 'text', text: JSON.stringify(selected, null, 2) }],
      structuredContent: selected,
      isError: false,
    })
  } catch (error) {
    return rpcResult(id, toolError(error instanceof Error ? error.message : 'ShipLog generation failed'))
  }
}

function rpcResult(id, result) {
  return { jsonrpc: '2.0', id, result }
}

function rpcError(id, code, message) {
  return { jsonrpc: '2.0', id, error: { code, message } }
}

function toolError(message) {
  return { content: [{ type: 'text', text: `ShipLog error: ${message}` }], isError: true }
}

/** Serve MCP over newline-delimited JSON on stdin/stdout. No stdout logging is permitted. */
export async function runMcpServer({ input = process.stdin, output = process.stdout, cwd = process.cwd() } = {}) {
  const lines = createInterface({ input, crlfDelay: Infinity })
  for await (const line of lines) {
    if (!line.trim()) continue
    let message
    try {
      message = JSON.parse(line)
    } catch {
      output.write(`${JSON.stringify(rpcError(null, -32700, 'Parse error'))}\n`)
      continue
    }
    const response = await handleMcpMessage(message, { cwd })
    if (response !== null) output.write(`${JSON.stringify(response)}\n`)
  }
}

export { TOOLS }
