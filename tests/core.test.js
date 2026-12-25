import assert from 'node:assert/strict'
import test from 'node:test'
import { buildShipLogFromInput, redactWithCount } from '../lib/core.js'

function normalized(overrides = {}) {
  return {
    schemaVersion: 1,
    sessionId: 'core-session',
    title: 'Evidence-aware release',
    goal: 'Make release documents trustworthy.',
    response: [
      '## 已实现',
      '',
      '- 新增真实 Git 改动补全',
      '- 修复后台任务被误报为通过',
      '- 增加中英文发布就绪度',
      '',
      '## 后续',
      '',
      '- 接入更多 AI 工具',
      '- 发布到 npm',
      '- 补充更多模板',
      '- 这一条不应进入前五条摘要',
      '- 这一条也不应进入前五条摘要',
    ].join('\n'),
    files: [{
      path: 'src/ready.js', display: 'src/ready.js', status: 'modified',
      sources: ['session', 'git'], attributed: true,
    }],
    checks: [{ command: 'npm test', status: 'passed' }],
    changeSummary: { events: 1, records: 1, unavailable: 0 },
    generatedAt: '2026-12-26T00:00:00.000Z',
    ...overrides,
  }
}

test('normalized core returns v2 schema with concise bilingual documents and readiness', () => {
  const payload = buildShipLogFromInput(normalized())
  assert.equal(payload.schemaVersion, 2)
  assert.equal(payload.coreSchemaVersion, 1)
  assert.equal(payload.readiness.status, 'ready')
  assert.deepEqual(payload.readiness.issues, [])
  assert.equal(payload.stats.recordedFiles, 1)
  assert.equal(payload.stats.passed, 1)
  assert.equal(payload.summary.highlights.length, 5)
  assert.equal(payload.summary.highlights[0], '新增真实 Git 改动补全')
  assert.ok(payload.summary.highlights.includes('接入更多 AI 工具'))
  assert.doesNotMatch(payload.documents.en.pr.markdown, /这一条不应进入/)
  assert.match(payload.documents.en.pr.markdown, /## Why/)
  assert.match(payload.documents.en.pr.markdown, /\| `npm test` \| ✅ passed \|/)
  assert.match(payload.documents.zh.release.markdown, /## 本次亮点/)
  assert.match(payload.documents.zh.handoff.markdown, /## 待确认与风险/)
  assert.match(payload.documents.zh.handoff.markdown, /## 继续工作/)
})

test('readiness distinguishes failures from evidence gaps', () => {
  const review = buildShipLogFromInput(normalized({
    checks: [{ command: 'npm test', status: 'unknown' }],
    files: [
      { path: 'recorded.md', status: 'modified', attributed: true },
      { path: 'preexisting.txt', status: 'added', attributed: false, sources: ['git'] },
    ],
    changeSummary: { events: 2, records: 1, unavailable: 1 },
  }))
  assert.equal(review.readiness.status, 'review')
  assert.deepEqual(review.readiness.issues.map(issue => issue.code), [
    'unknown-checks', 'unavailable-changes', 'unattributed-changes',
  ])
  assert.equal(review.stats.recordedFiles, 1)
  assert.equal(review.stats.unattributedFiles, 1)
  assert.match(review.documents.en.pr.markdown, /preexisting\.txt/)
  assert.match(review.documents.en.pr.markdown, /may predate it/)

  const needsWork = buildShipLogFromInput(normalized({
    checks: [{ command: 'npm run build', status: 'failed' }],
  }))
  assert.equal(needsWork.readiness.status, 'needs-work')
  assert.equal(needsWork.readiness.issues[0].code, 'failed-checks')
})

test('redaction counts in all normalized fields and never leaks commands', () => {
  const secret = 'sk-abcdefghijklmnopqrstuvwxyz'
  const result = redactWithCount(`token ${secret} and token ${secret}`)
  assert.equal(result.count, 2)
  assert.doesNotMatch(result.text, /abcdefghijklmnopqrstuvwxyz/)
  const quoted = redactWithCount('password="two word value" and api_key=plainvalue')
  assert.equal(quoted.count, 2)
  assert.match(quoted.text, /password=\[redacted\]/)
  assert.match(quoted.text, /api_key=\[redacted\]/)
  const payload = buildShipLogFromInput(normalized({
    checks: [{ command: `npm test -- --token=${secret}`, status: 'passed' }],
    files: [{ path: 'recorded.md', status: 'modified', attributed: true }],
  }))
  assert.ok(payload.stats.redactions >= 1)
  for (const locale of ['en', 'zh']) {
    for (const document of Object.values(payload.documents[locale])) {
      assert.doesNotMatch(document.markdown, /abcdefghijklmnopqrstuvwxyz/)
    }
  }
})

test('rejects non-normalized input and falls back safely on an empty input', () => {
  assert.throws(() => buildShipLogFromInput(null), /must be an object/)
  assert.throws(() => buildShipLogFromInput({ schemaVersion: 2 }), /schemaVersion must be 1/)
  const empty = buildShipLogFromInput({ schemaVersion: 1, sessionId: 'empty' })
  assert.equal(empty.readiness.status, 'review')
  assert.deepEqual(empty.readiness.issues.map(issue => issue.code), ['no-recorded-changes', 'no-checks'])
  assert.match(empty.documents.en.pr.markdown, /No summary was recorded/)
})

test('quoted copy is kept in the full response but not promoted to change highlights', () => {
  const payload = buildShipLogFromInput(normalized({
    response: [
      '已检查文案语气。',
      '',
      '这里有两个版本。',
      '',
      '### 推荐版本',
      '',
      '> 第一次发布的完整引文，不应该变成一条变更亮点。',
      '> 这是同一段引文的第二行，也不应该出现。',
      '',
      '建议选用第一版，发布前再核对一次。',
    ].join('\n'),
  }))
  assert.deepEqual(payload.summary.highlights, [
    '已检查文案语气。',
    '这里有两个版本。',
    '建议选用第一版，发布前再核对一次。',
  ])
  assert.ok(payload.summary.highlights.every(item => !item.includes('完整引文') && !item.startsWith('>')))
  assert.match(payload.documents.en.handoff.markdown, /第一次发布的完整引文/)
})

test('caps retained file evidence without hiding the omitted count from readiness', () => {
  const files = Array.from({ length: 205 }, (_, index) => ({
    path: `src/file-${index}.js`, status: 'modified', attributed: true,
  }))
  const payload = buildShipLogFromInput(normalized({
    files,
    changeSummary: { events: 205, records: 205, unavailable: 0, omittedFiles: 0 },
  }))
  assert.equal(payload.stats.files, 200)
  assert.equal(payload.stats.recordedFiles, 200)
  assert.equal(payload.stats.omittedFiles, 5)
  assert.equal(payload.readiness.status, 'review')
  assert.deepEqual(payload.readiness.issues, [{ code: 'omitted-files', severity: 'warning', count: 5 }])
  assert.match(payload.documents.en.pr.markdown, /5 additional distinct file entries were omitted/)
  assert.match(payload.documents.zh.pr.markdown, /另有 5 个不同文件条目/)
})
