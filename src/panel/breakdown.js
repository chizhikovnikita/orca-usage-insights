import { usageViewMessage, usageViewLanguage, usageMoney, usageNumber } from '../core/i18n.mjs'
// Breakdown view, Sync dialog and price line: HTML builders from the worker's replies. No DOM
// access and no dollar math beyond formatting; panel.js owns events and requests.
import { esc, sparkline, PROVIDER_LABELS } from './charts.mjs'

export const BUCKET_INFO = {
  startup: { get label() { return usageViewMessage('bucketStart') }, get tip() { return usageViewMessage('systemPromptToolDefinitionsAndMemoryFilesLoadedBeforeYourFirstMess') }, color: 'var(--s4)' },
  tools: { get label() { return usageViewMessage('bucketTools') }, get tip() { return usageViewMessage('fileReadsCommandOutputAndOtherToolResultsPaidForAgainOnEveryTurnTh') }, color: 'var(--s1)' },
  messages: { get label() { return usageViewMessage('bucketMessages') }, get tip() { return usageViewMessage('whatYouTypedKeptInContext') }, color: 'var(--s3)' },
  injected: { get label() { return usageViewMessage('bucketInjected') }, get tip() { return usageViewMessage('remindersAttachmentsAndHookOutputTheHarnessAddsToTheConversation') }, color: 'var(--s5)' },
  replies: { get label() { return usageViewMessage('bucketReplies') }, get tip() { return usageViewMessage('theModelSOwnEarlierAnswersReReadOnEveryTurn') }, color: 'var(--q4)' },
  compaction: { get label() { return usageViewMessage('bucketCompaction') }, get tip() { return usageViewMessage('summariesWrittenWhenALongSessionWasCompacted') }, color: 'var(--s7)' },
  rebuilds: { get label() { return usageViewMessage('bucketRebuilds') }, get tip() { return usageViewMessage('contextWrittenToTheCacheAgainAfterItExpiredAfterAModelSwitchOrAfte') }, color: 'var(--s2)' },
  output: { get label() { return usageViewMessage('output') }, get tip() { return usageViewMessage('tokensTheModelWroteAnswersToolCallsAndThinking') }, color: 'var(--s6)' },
  unattributed: { get label() { return usageViewMessage('bucketUnattributed') }, get tip() { return usageViewMessage('contextGrowthTheTranscriptDoesnTExplain') }, color: 'var(--muted-fg)' },
}

export const REASON_INFO = {
  ssh: { get label() { return usageViewMessage('reasonSSH') }, get next() { return usageViewMessage('breakdownReadsTranscriptsOnThisMachineOnlySshUsageStillCountsInThe') } },
  opencode: { get label() { return usageViewMessage('reasonOpenCode') }, get next() { return usageViewMessage('reasonOpenCodeHint') } },
  antigravity: { get label() { return usageViewMessage('reasonAntigravity') }, get next() { return usageViewMessage('reasonAntigravityHint') } },
  zstd: { get label() { return usageViewMessage('reasonZstd') }, get next() { return usageViewMessage('reasonZstdHint') } },
  'too-large': { get label() { return usageViewMessage('reasonSize') }, get next() { return usageViewMessage('compressedTranscriptsOver64MbAreSkipped') } },
  parse: { get label() { return usageViewMessage('reasonParse') }, get next() { return usageViewMessage('seeTheThisMachineStatusAboveForWhichFilesFailed') } },
  unmatched: { get label() { return usageViewMessage('reasonDetail') }, get next() { return usageViewMessage('usageWhoseTranscriptLinesAreGoneOrTrimmedSoItCanBeCountedButNotSpl') } },
  unpriced: { get label() { return usageViewMessage('reasonPrice') }, get next() { return usageViewMessage('addTheirPricesInPriceOverridesJsonSeeTheReadme') } },
}

export const FINDING_INFO = {
  'large-results': { get title() { return usageViewMessage('largeToolResultKeptInContext') }, get what() { return usageViewMessage('outputFromThisTargetStayedInContextAndWasPaidForOnLaterTurns') } },
  'repeat-reads': { get title() { return usageViewMessage('sameFileReadAgain') }, get what() { return usageViewMessage('thisFileWasReadAgainWithNoEditInBetween') } },
  'cache-expired': { get title() { return usageViewMessage('cacheExpiredAfterABreak') }, get what() { return usageViewMessage('afterAPauseLongerThanTheCacheLifetimeTheWholeContextWasWrittenToTh') } },
}

const SYNC_STATUS = {
  get agree() { return usageViewMessage('syncAgree') },
  get disagree() { return usageViewMessage('syncDisagree') },
  get single() { return usageViewMessage('syncSingle') },
  get flagged() { return usageViewMessage('syncFlagged') },
  get new() { return usageViewMessage('syncNew') },
  get removed() { return usageViewMessage('syncRemoved') },
  get overridden() { return usageViewMessage('syncOverridden') },
}
const FIELD_LABELS = {
  get input() { return usageViewMessage('input') },
  get output() { return usageViewMessage('output') },
  get cacheRead() { return usageViewMessage('cacheRead') },
  get 'cacheWrite.5m'() { return usageViewMessage('cacheWrite5Min') },
  get 'cacheWrite.1h'() { return usageViewMessage('cacheWrite1H') },
  get 'cacheWrite.default'() { return usageViewMessage('cacheWrite') },
}
const breakdownNumber = (value) => usageNumber(usageViewLanguage(), value)

function breakdownCount(key, count) {
  const category = usageViewLanguage() === 'en' && count === 1 ? 'one' : 'other'
  return usageViewMessage(`${key}_${category}`, { count: breakdownNumber(count) })
}

function fieldLabel(field) {
  const whole = /^tier\.(\d+)$/.exec(field)
  if (whole) return usageViewMessage('tierWhole', { size: breakdownNumber(Number(whole[1]) / 1000) })
  const tier = /^tier\.(\d+)\.(.+)$/.exec(field)
  if (!tier) return FIELD_LABELS[field] || field
  return usageViewMessage('tierField', { field: FIELD_LABELS[tier[2]] || tier[2], size: breakdownNumber(Number(tier[1]) / 1000) })
}

// Dollars: ≈ when estimated, + when some usage is unpriced, — when the value can't be measured.
export function usd(n, { est = false, plus = false } = {}) {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return '—'
  const v = Number(n)
  if (v > 0 && v < 0.0001) return `${est ? '≈' : ''}<${usageMoney(usageViewLanguage(), 0.0001, 4)}`
  if (usageViewLanguage() === 'ru') {
    const digits = v >= 1000 ? 0 : v >= 0.995 || v === 0 ? 2 : v < 0.01 ? 4 : 3
    return `${est ? '≈' : ''}${usageMoney('ru', v, digits)}${plus ? '+' : ''}`
  }
  const text = v >= 1000 ? Math.round(v).toLocaleString('en-US') : v >= 0.995 || v === 0 ? v.toFixed(2) : v.toFixed(v < 0.01 ? 4 : 3)
  return `${est ? '≈' : ''}$${text}${plus ? '+' : ''}`
}

function share(x) {
  const v = (Number(x) || 0) * 100
  const percent = usageNumber(usageViewLanguage(), Math.max(v > 0 ? 0.1 : 0, v) / 100, { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 })
  return v > 0 && v < 0.1 ? `<${percent}` : percent
}

function tipAttr(title, rows) {
  return `data-tip="${esc(JSON.stringify({ title, rows }))}"`
}

export function headline(view) {
  const t = view.totals
  const unpriced = (t.unpricedModels || []).length > 0
  const rest = t.usageUsd - t.analysedUsd
  const buckets = view.buckets || []
  const bar = buckets.length
    ? `<div class="stack" role="img" aria-label="${esc(usageViewMessage('spendByBucket'))}">${buckets
        .map((b) => {
          const info = BUCKET_INFO[b.key] || { label: b.key, tip: '', color: 'var(--muted-fg)' }
          return `<span style="flex-grow:${Math.max(b.share, 0.004)};background:${info.color}" ${tipAttr(info.label, [[usageViewMessage('cost'), usd(b.usd, { est: b.est })], [usageViewMessage('tokenShareLabel'), share(b.share)], ['', info.tip]])}></span>`
        })
        .join('')}</div>`
    : ''
  const list = buckets
    .map((b) => {
      const info = BUCKET_INFO[b.key] || { label: b.key, tip: '', color: 'var(--muted-fg)' }
      return `<li title="${esc(info.tip)}"><span class="sw" style="background:${info.color}"></span><span class="name">${esc(info.label)}</span><span class="amt">${esc(usd(b.usd, { est: b.est }))}</span><span class="pct">${esc(share(b.share))}</span></li>`
    })
    .join('')
  const sub = rest > 0.005
    ? usageViewMessage('partialBreakdown', { analysed: usd(t.analysedUsd), remaining: usd(rest) })
    : usageViewMessage('fullBreakdown')
  return `<div class="bd-head"><div><span class="label">${esc(usageViewMessage('spent'))}</span><strong class="bd-total">${esc(usd(t.usageUsd, { plus: unpriced }))}</strong><p class="muted">${esc(sub)}</p></div></div>${bar}<ul class="bucket-list">${list}</ul>`
}

const OWN_TARGETS = {
  get startup() { return usageViewMessage('bucketStart') },
  get replies() { return usageViewMessage('bucketReplies') },
  get output() { return usageViewMessage('output') },
  get unattributed() { return usageViewMessage('bucketUnattributed') },
  get other() { return usageViewMessage('otherGroup') },
  get 'rebuild:idle'() { return usageViewMessage('cacheRebuiltAfterABreak') },
  get 'rebuild:model'() { return usageViewMessage('cacheRebuiltAfterAModelSwitch') },
  get 'rebuild:compaction'() { return usageViewMessage('cacheRebuiltAfterCompaction') },
  get 'rebuild:other'() { return usageViewMessage('otherCacheRewrites') },
}

export function tree(view) {
  const path = view.path || []
  const crumbs = [`<button class="crumb" data-depth="0"${path.length === 0 ? ' aria-current="page"' : ''}>${esc(usageViewMessage('allProjects'))}</button>`]
  path.forEach((key, i) => {
    const label = i === 0 ? lastSegment(key) : key
    crumbs.push(`<span class="sep" aria-hidden="true">›</span><button class="crumb" data-depth="${i + 1}"${i === path.length - 1 ? ' aria-current="page"' : ''} title="${esc(key)}">${esc(label)}</button>`)
  })
  const nodes = view.nodes || []
  const top = Math.max(0, ...nodes.map((n) => n.usd))
  const rows = nodes
    .map((n) => {
      const width = top > 0 ? Math.max(1.5, (n.usd / top) * 100) : 0
      const label = n.kind === 'bucket' ? OWN_TARGETS[n.key] ?? n.label : n.label || n.key
      const name = `<span class="nm"><span class="txt">${esc(label)}</span>${n.kind === 'folder' || n.kind === 'group' || n.kind === 'project' ? '' : `<small>${esc(kindLabel(n.kind))}</small>`}</span><span class="share-line" style="width:${width.toFixed(1)}%"></span>`
      const cells = `<span class="amt">${esc(usd(n.usd, { est: n.est }))}</span><span class="pct">${esc(share(n.share))}</span>`
      return n.children
        ? `<li><button class="node" data-key="${esc(n.key)}" title="${esc(n.key)}"><span class="cell-name">${name}</span>${cells}<span class="chev" aria-hidden="true">›</span></button></li>`
        : `<li><div class="node leaf" title="${esc(n.key)}"><span class="cell-name">${name}</span>${cells}<span class="chev" aria-hidden="true"></span></div></li>`
    })
    .join('')
  const more = view.more ? `<li class="more muted">${esc(usageViewMessage('moreNodes', { count: breakdownNumber(view.more.count), cost: usd(view.more.usd) }))}</li>` : ''
  const empty = nodes.length ? '' : `<li class="muted empty">${esc(usageViewMessage('nothingAnalysedHereInThisRange'))}</li>`
  return { crumbs: crumbs.join(''), rows: `<ul class="nodes">${rows}${more}${empty}</ul>` }
}

function kindLabel(kind) {
  return { get file() { return usageViewMessage('file') }, get command() { return usageViewMessage('command') }, get agent() { return usageViewMessage('subagent') }, get web() { return usageViewMessage('web') }, mcp: 'MCP', get tool() { return usageViewMessage('tool') }, get messages() { return usageViewMessage('message') }, get injected() { return usageViewMessage('injected') }, get summary() { return usageViewMessage('summary') }, bucket: '' }[kind] ?? ''
}

function lastSegment(path) {
  const parts = String(path).split(/[\\/]+/).filter(Boolean)
  return parts[parts.length - 1] || String(path)
}

// They overlap, so no total is shown.
export function findings(view) {
  const list = view.findings || []
  if (!list.length) return `<p class="muted empty">${esc(usageViewMessage('noPatterns'))}</p>`
  return list
    .map((f) => {
      const info = FINDING_INFO[f.kind] || { title: f.kind, what: '' }
      const where = f.kind === 'cache-expired' ? lastSegment(f.where.project) : `${f.where.label} · ${lastSegment(f.where.project)}`
      const spark = (f.daily || []).length > 1 ? `<span class="spark-wrap" aria-hidden="true">${sparkline(f.daily.map((d) => d[1]), { width: 80, height: 22 })}</span>` : ''
      const facts = [breakdownCount('findingsSessions', f.facts?.sessions ?? 0), f.lastSeen ? usageViewMessage('lastSeen', { date: f.lastSeen }) : ''].filter(Boolean).join(' · ')
      return `<article class="finding"><header><span class="tag">${esc(PROVIDER_LABELS[f.harness] ?? f.harness ?? usageViewMessage('unknown'))}</span><h3>${esc(info.title)}</h3></header>
<p class="where" title="${esc(f.where.key)}">${esc(where)}</p>
<div class="fig"><div><span class="label">${esc(usageViewMessage('patternCost'))}</span><strong>${esc(usd(f.usd, { est: f.est }))}</strong></div>${spark}</div>
<p class="muted">${esc(info.what)} ${esc(facts)}.</p>
<footer><button class="btn" data-explain="${esc(f.id)}">${esc(usageViewMessage('explain'))}</button></footer></article>`
    })
    .join('')
}

export function notAnalysed(view) {
  const rows = view.totals.notAnalysed || []
  if (!rows.length) return ''
  const models = (view.totals.unpricedModels || []).map((m) => m.model).filter(Boolean)
  const items = rows
    .map((r) => {
      const info = REASON_INFO[r.reason] || { label: r.reason, next: '' }
      const extra = r.reason === 'unpriced' && models.length ? ` ${usageViewMessage('listedModels', { models: models.slice(0, 6).join(', ') + (models.length > 6 ? '…' : '') })}` : ''
      return `<li><div class="row"><span class="name">${esc(info.label)}</span><span class="amt">${esc(usd(r.usd))}</span><span class="pct muted">${esc(breakdownCount('turns', r.turns))}</span></div><p class="muted">${esc(info.next + extra)}</p></li>`
    })
    .join('')
  return `<header><h2>${esc(usageViewMessage('notAnalysed'))}</h2></header><ul class="reasons">${items}</ul>`
}

export function legend(view) {
  const h = view.health || {}
  const parts = [usageViewMessage('legendEstimated', { share: share(h.splitShare) }), usageViewMessage('legendUnpriced'), usageViewMessage('legendUnknown')]
  if (h.dedupeUsd > 0.005) parts.push(usageViewMessage('legendDeduped', { cost: usd(h.dedupeUsd) }))
  if (h.explainUsd > 0.005) parts.push(usageViewMessage('legendExplain', { cost: usd(h.explainUsd) }))
  return parts.join(' · ')
}

export function priceLine(status) {
  if (!status) return ''
  const sourceNames = status.overlay?.sources?.join(' + ')
  const from = status.overlay
    ? usageViewMessage(sourceNames ? 'priceSyncedFrom' : 'priceSynced', { date: String(status.overlay.appliedAt || '').slice(0, 10), sources: sourceNames })
    : usageViewMessage('priceBundled', { date: status.asOf || '' })
  const o = status.overrides
  const counts = o ? [breakdownCount('priceModels', o.models), o.aliases ? breakdownCount('priceAliases', o.aliases) : ''].filter(Boolean).join(', ') : ''
  const own = o ? ` · <span title="${esc(o.file)}">${esc(usageViewMessage('priceOverrides', { counts }))}</span>` : ''
  const problems = o?.problems?.length ? `<p class="warn">${esc(usageViewMessage('priceOverrideProblems', { problems: o.problems.slice(0, 3).join('; ') + (o.problems.length > 3 ? '…' : '') }))}</p>` : ''
  const actions = [
    `<button class="link-btn" data-price="sync">${esc(usageViewMessage('syncPricesAction'))}</button>`,
    status.canUndo ? `<button class="link-btn" data-price="undo">${esc(usageViewMessage('undo'))}</button>` : '',
    status.overlay ? `<button class="link-btn" data-price="reset">${esc(usageViewMessage('resetToBundled'))}</button>` : '',
  ].join('')
  return `<span class="muted">${esc(from)}${own}</span>${actions}${problems}`
}

// A row whose sources give exactly the price in use changes nothing, so it is counted, not listed.
export function changedSyncRows(rows = []) {
  return rows.filter((r) => {
    const values = [r.litellm, r.modelsdev].filter((v) => v !== null && v !== undefined)
    return r.status === 'removed' || r.current === null || r.current === undefined || values.some((v) => Math.abs(v - r.current) > 1e-9)
  })
}

export function syncBody(result, checked = new Map()) {
  const sources = (result.sources || [])
    .map((s) => `<li class="${s.ok ? 'ok' : 'bad'}">${esc(s.name === 'litellm' ? 'LiteLLM' : s.name)}: ${esc(s.ok ? usageViewMessage('syncSourcePrices', { count: breakdownNumber(s.rows) }) : s.error || usageViewMessage('failed'))}</li>`)
    .join('')
  const all = result.rows || []
  const rows = changedSyncRows(all)
  const same = all.length - rows.length
  const impact = result.impact
    ? `<p class="impact">${usageViewMessage('syncImpact', {
        before: `<strong>${esc(usd(result.impact.beforeUsd))}</strong>`,
        after: `<strong>${esc(usd(result.impact.afterUsd))}</strong>`,
      })}</p>`
    : ''
  const fmt = (v) => (v === null || v === undefined ? '—' : usageNumber(usageViewLanguage(), v, { style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 20, useGrouping: false }))
  // The price a ticked row applies (LiteLLM's, else models.dev's); the other source's follows when it differs.
  const proposed = (r) => {
    if (r.status === 'removed') return esc(usageViewMessage('remove'))
    const first = r.litellm ?? r.modelsdev
    const other = r.litellm !== null && r.litellm !== undefined && r.modelsdev !== null && r.modelsdev !== undefined && Math.abs(r.litellm - r.modelsdev) > 1e-9
      ? `<span class="muted small">models.dev ${esc(fmt(r.modelsdev))}</span>`
      : ''
    return `${esc(fmt(first))}${other}`
  }
  const table = rows.length
    ? `<div class="table-wrap"><table class="bd sync"><thead><tr><th></th><th>${esc(usageViewMessage('unitPrice'))}</th><th>${esc(usageViewMessage('now'))}</th><th>${esc(usageViewMessage('new'))}</th></tr></thead><tbody>${rows
        .map((r) => {
          const id = `sync-${esc(r.key)}`
          const disabled = r.status === 'overridden' ? ' disabled' : ''
          const field = fieldLabel(r.field)
          return `<tr class="${esc(r.status)}"><td><input type="checkbox" id="${id}" data-key="${esc(r.key)}"${(checked.get(r.key) ?? r.ticked) ? ' checked' : ''}${disabled} aria-label="${esc(usageViewMessage('syncApplyRow', { model: r.model, field }))}"></td><td class="name"><label for="${id}">${esc(r.model)}</label><span class="sub">${esc(field)} <span class="chip-s ${esc(r.status)}">${esc(SYNC_STATUS[r.status] || r.status)}</span></span></td><td>${esc(fmt(r.current))}</td><td class="new">${proposed(r)}</td></tr>`
        })
        .join('')}</tbody></table></div>`
    : `<p class="muted">${esc(usageViewMessage('syncAllMatch'))}</p>`
  const matching = same > 0 && rows.length ? `<p class="muted small">${esc(breakdownCount('syncMatches', same))}</p>` : ''
  const note = rows.some((r) => r.status === 'flagged')
    ? `<p class="muted small">${esc(usageViewMessage('syncFlaggedHint'))}</p>`
    : ''
  return `${impact}<ul class="src-list">${sources}</ul>${table}${matching}${note}`
}
