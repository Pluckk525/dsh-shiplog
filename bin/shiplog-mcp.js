#!/usr/bin/env node
import process from 'node:process'
import { runMcpServer } from '../lib/mcp.js'

runMcpServer().catch(error => {
  process.stderr.write(`shiplog-mcp: ${error instanceof Error ? error.message : String(error)}\n`)
  process.exitCode = 1
})
