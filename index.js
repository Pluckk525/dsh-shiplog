import { createShipLogResponse } from './lib/route.js'

export const name = 'shiplog'
export const inject = ['connection', 'commands']

/** Stable command results also understood by the browser half. */
export const COMMAND_RESULTS = Object.freeze({
  pr: 'ShipLog · PR',
  release: 'ShipLog · Release',
  handoff: 'ShipLog · Handoff',
})

const ALIASES = new Map([
  ['', 'pr'],
  ['pr', 'pr'],
  ['pull-request', 'pr'],
  ['release', 'release'],
  ['release-notes', 'release'],
  ['发布', 'release'],
  ['发布说明', 'release'],
  ['handoff', 'handoff'],
  ['交接', 'handoff'],
  ['交接文档', 'handoff'],
])

/** Register the authenticated, read-only ShipLog document route. */
export function apply(ctx) {
  ctx.effect(() => ctx.commands.register({
    name: 'shiplog',
    description: 'Generate ShipLog drafts: /shiplog [pr|release|handoff]',
    input: { hint: 'pr | release | handoff' },
    handler: invocation => {
      const requested = invocation.rawInput.trim().toLowerCase().split(/\s+/u)[0] ?? ''
      const template = ALIASES.get(requested)
      if (template === undefined) return { kind: 'error', text: '用法：/shiplog [pr|release|handoff]' }
      return { kind: 'success', text: COMMAND_RESULTS[template] }
    },
  }), 'shiplog: command')

  ctx.effect(() => ctx.connection.fetch.register({
    path: '/api/shiplog',
    methods: ['GET', 'HEAD'],
    requestBody: 'buffered',
    fetch: async (request) => {
      const response = await createShipLogResponse(ctx, request)
      if (request.method !== 'HEAD') return response
      await response.body?.cancel()
      return new Response(null, { status: response.status, headers: response.headers })
    },
  }), 'shiplog: document route')
}
