import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'
import { buildShipLog } from '../lib/generate.js'

async function loadClient(fetchImpl) {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  let factory
  const revoked = []
  const sandbox = vm.createContext({
    window: { __ModuleLoader__: { load: definition => { factory = definition.factory } } },
    fetch: fetchImpl,
    URLSearchParams,
    URL: { revokeObjectURL: url => revoked.push(url) },
    AbortController,
    setTimeout,
    clearTimeout,
    navigator: {},
  })
  vm.runInContext(source, sandbox)
  const plugin = factory(request => {
    assert.equal(request, 'react')
    return { createElement: () => null }
  })
  const overlays = []
  const menus = []
  const effects = []
  const events = {}
  const ctx = {
    locale: {
      getLocale: () => ({ active: 'zh' }),
      bind: () => key => key,
      register: () => () => {},
    },
    contextMenus: {
      register(definition) { menus.push(definition); return () => {} },
    },
    on(name, handler) {
      ;(events[name] ??= []).push(handler)
    },
    slots: {
      inject(name, callback) {
        const registration = callback()
        if (name === 'shell.overlay') overlays.push(registration)
        return registration
      },
      register: (definition, component) => ({ definition, component }),
    },
    effect(callback) {
      const disposer = callback()
      if (typeof disposer === 'function') effects.push(disposer)
      return disposer
    },
  }
  plugin.apply(ctx)
  assert.equal(overlays.length, 1)
  const controller = overlays[0].definition.inject().controller
  return { controller, menus, effects, revoked, events }
}

function payload(sessionId = 'session-1') {
  return buildShipLog({
    sessionId,
    events: [
      { type: 'session/title', data: { title: 'Controller test' } },
      { type: 'user/message', surfaceOp: 'append', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'Test the controller' }] } },
    ],
  })
}

test('registers the Session action and keeps independent localized drafts', async () => {
  const { controller, menus } = await loadClient(async () => new Response(JSON.stringify(payload()), {
    status: 200, headers: { 'content-type': 'application/json' },
  }))
  assert.equal(menus[0].target, 'sessionHeader')
  assert.equal(menus[0].id, 'shiplog.generate')
  await controller.open('session-1')
  let state = controller.store.getSnapshot()
  assert.equal(state.status, 'ready')
  assert.equal(state.locale, 'zh')
  assert.equal(state.template, 'pr')
  const originalEnglish = state.drafts.en.pr.markdown
  controller.updateCurrent('title', 'Edited PR title')
  controller.updateCurrent('markdown', 'Edited Chinese body\n')
  controller.setLocale('en')
  controller.setTemplate('release')
  state = controller.store.getSnapshot()
  assert.equal(state.drafts.zh.pr.title, 'Edited PR title')
  assert.equal(state.drafts.zh.pr.markdown, 'Edited Chinese body\n')
  assert.equal(state.drafts.en.pr.markdown, originalEnglish)
  assert.equal(state.template, 'release')
  controller.close()
  assert.equal(controller.store.getSnapshot().open, false)
})

test('surfaces HTTP and payload failures and supports retry', async () => {
  let calls = 0
  const { controller } = await loadClient(async () => {
    calls += 1
    if (calls === 1) return new Response('no', { status: 500 })
    return new Response(JSON.stringify(payload()), { status: 200 })
  })
  await controller.open('session-1')
  assert.equal(controller.store.getSnapshot().status, 'error')
  const retrying = controller.retry()
  assert.equal(controller.store.getSnapshot().status, 'loading')
  await retrying
  assert.equal(controller.store.getSnapshot().status, 'ready')
  assert.equal(calls, 2)
})

test('closing aborts the active read and ignores its late result', async () => {
  let observedSignal
  const { controller } = await loadClient((_input, init) => {
    observedSignal = init.signal
    return new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
    })
  })
  const opening = controller.open('session-1')
  assert.equal(controller.store.getSnapshot().status, 'loading')
  controller.close()
  await opening
  assert.equal(observedSignal.aborted, true)
  assert.equal(controller.store.getSnapshot().status, 'idle')
})

test('a newer Session supersedes an earlier request', async () => {
  const signals = []
  const { controller } = await loadClient(async (input, init) => {
    signals.push(init.signal)
    const url = String(input)
    if (url.includes('first')) {
      return await new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
      })
    }
    return new Response(JSON.stringify(payload('second')), { status: 200 })
  })
  const first = controller.open('first')
  const second = controller.open('second')
  await Promise.all([first, second])
  const state = controller.store.getSnapshot()
  assert.equal(state.sessionId, 'second')
  assert.equal(state.payload.sessionId, 'second')
  assert.equal(state.status, 'ready')
  assert.equal(signals[0].aborted, true)
})

test('disposal revokes every outstanding object URL', async () => {
  const { controller, revoked } = await loadClient(async () => new Response('unused'))
  controller.scheduleRevoke('blob:shiplog-test')
  assert.equal(controller.downloads.size, 1)
  controller.dispose()
  assert.deepEqual(revoked, ['blob:shiplog-test'])
  assert.equal(controller.downloads.size, 0)
})

test('supports roving template navigation keys', async () => {
  const { controller } = await loadClient(async () => new Response('unused'))
  assert.equal(controller.moveTemplate('ArrowLeft'), 'handoff')
  assert.equal(controller.moveTemplate('ArrowRight'), 'pr')
  assert.equal(controller.moveTemplate('End'), 'handoff')
  assert.equal(controller.moveTemplate('Home'), 'pr')
  assert.equal(controller.moveTemplate('Tab'), undefined)
  assert.equal(controller.store.getSnapshot().template, 'pr')
})

test('a successful /shiplog command opens the requested template', async () => {
  const { controller, events } = await loadClient(async () => new Response(JSON.stringify(payload())))
  assert.equal(events['command/executed'].length, 1)
  events['command/executed'][0]('session-1', 'shiplog', { kind: 'success', text: 'ShipLog · Release' })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(controller.store.getSnapshot().status, 'ready')
  assert.equal(controller.store.getSnapshot().template, 'release')
  controller.close()
  events['command/executed'][0]('session-1', 'shiplog', { kind: 'error', text: 'bad' })
  assert.equal(controller.store.getSnapshot().open, false)
})

test('rejects clipboard completion from an edited or replaced document', async () => {
  const { controller } = await loadClient(async input => new Response(JSON.stringify(
    payload(String(input).includes('second') ? 'second' : 'first'),
  )))
  await controller.open('first')
  const state = controller.store.getSnapshot()
  const ticket = {
    requestSeq: controller.requestSeq,
    sessionId: state.sessionId,
    template: state.template,
    locale: state.locale,
    document: state.drafts[state.locale][state.template],
  }
  assert.equal(controller.isCurrentCopy(ticket), true)
  controller.updateCurrent('markdown', 'changed while copying')
  assert.equal(controller.isCurrentCopy(ticket), false)
  controller.close()
  await controller.open('second')
  assert.equal(controller.isCurrentCopy(ticket), false)
  assert.equal(controller.store.getSnapshot().notice, '')
})

test('asks before discarding edits and can return to the same draft', async () => {
  const { controller } = await loadClient(async () => new Response(JSON.stringify(payload())))
  await controller.open('session-1')
  controller.requestClose()
  assert.equal(controller.store.getSnapshot().open, false)
  await controller.open('session-1')
  controller.updateCurrent('markdown', 'unsaved edit')
  controller.requestClose()
  let state = controller.store.getSnapshot()
  assert.equal(state.open, true)
  assert.equal(state.confirmClose, true)
  assert.equal(state.drafts.zh.pr.markdown, 'unsaved edit')
  controller.keepEditing()
  assert.equal(controller.store.getSnapshot().confirmClose, false)
  controller.requestClose()
  controller.close()
  state = controller.store.getSnapshot()
  assert.equal(state.open, false)
  assert.equal(state.dirty, false)
  assert.equal(state.confirmClose, false)
})
