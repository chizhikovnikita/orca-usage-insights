import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { USAGE_LANGUAGES, setUsageViewLanguage, usageMessage, usageMoney, usageLanguage } from '../src/core/i18n.mjs'
import { statusText } from '../src/worker.mjs'
import { REASON_INFO } from '../src/panel/breakdown.js'

test('both message catalogs have nonempty values, matching keys and parameters', () => {
  const { en, ru } = USAGE_LANGUAGES
  assert.deepEqual(Object.keys(ru).sort(), Object.keys(en).sort())
  const params = (text) => (text.match(/\{\{\w+\}\}/g) ?? []).sort()
  for (const [key, text] of Object.entries(en)) {
    assert.ok(text.trim().length > 0 && ru[key].trim().length > 0, key)
    assert.deepEqual(params(ru[key]), params(text), key)
  }
  const template = readFileSync(new URL('../src/panel/panel.html', import.meta.url), 'utf8')
  for (const [, key] of template.matchAll(/data-translate(?:-[a-z-]+)?="(\w+)"/g)) {
    assert.ok(Object.hasOwn(en, key), key)
  }
})

test('locale and currency only affect presentation', () => {
  assert.equal(usageLanguage(undefined), 'ru')
  assert.equal(usageLanguage('en'), 'en')
  assert.equal(usageMessage('ru', 'missing'), 'missing')
  const report = { today: { total: 1300, costUsd: 12.34 }, daily: [] }
  const input = JSON.stringify(report)
  assert.match(statusText(report, 'ru').text, /Сегодня/)
  assert.match(statusText(report, 'en').text, /today/)
  assert.match(usageMoney('ru', report.today.costUsd), /12,34.*\$/u)
  assert.equal(usageMoney('en', report.today.costUsd), '$12.34')
  assert.equal(JSON.stringify(report), input)
})

test('new providers use the active interface language in Breakdown and source warnings', () => {
  setUsageViewLanguage('ru')
  assert.equal(REASON_INFO.antigravity.label, 'Сеансы Antigravity')
  assert.match(REASON_INFO.opencode.next, /журналы Claude Code, Codex и Pi/)
  assert.match(usageMessage('ru', 'antigravityListFailed', { code: 'EACCES' }), /Не удалось.*EACCES/)
  setUsageViewLanguage('en')
  assert.equal(REASON_INFO.antigravity.label, 'Antigravity sessions')
  assert.match(REASON_INFO.opencode.next, /Claude Code, Codex and Pi transcripts/)
  assert.match(usageMessage('en', 'antigravityListFailed', { code: 'EACCES' }), /Cannot list.*EACCES/)
})
