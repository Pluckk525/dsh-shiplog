import assert from 'node:assert/strict'
import test from 'node:test'
import { apply, COMMAND_RESULTS } from '../index.js'

test('Host registers /shiplog and authenticated route without sending a model turn', () => {
  const commands = []
  const routes = []
  const ctx = {
    effect(callback) { return callback() },
    commands: { register(definition) { commands.push(definition); return () => {} } },
    connection: { fetch: { register(route) { routes.push(route); return () => {} } } },
  }
  apply(ctx)
  assert.equal(commands.length, 1)
  assert.equal(commands[0].name, 'shiplog')
  const handler = commands[0].handler
  assert.deepEqual(handler({ rawInput: '' }), { kind: 'success', text: COMMAND_RESULTS.pr })
  assert.deepEqual(handler({ rawInput: ' release' }), { kind: 'success', text: COMMAND_RESULTS.release })
  assert.deepEqual(handler({ rawInput: '交接' }), { kind: 'success', text: COMMAND_RESULTS.handoff })
  assert.equal(handler({ rawInput: 'unknown' }).kind, 'error')
  assert.equal(routes[0].path, '/api/shiplog')
  assert.deepEqual(routes[0].methods, ['GET', 'HEAD'])
})
