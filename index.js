import { createShipLogResponse } from './lib/route.js'

export const name = 'shiplog'
export const inject = ['connection']

/** Register the authenticated, read-only ShipLog document route. */
export function apply(ctx) {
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
