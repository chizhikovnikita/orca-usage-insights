import { EXPLAIN_MARKER } from './claude-events.mjs';
import { usageMessage, usageMoney, usageNumber } from '../i18n.mjs';

const KINDS = new Map([
  ['large-results', {
    title: 'largeToolResultKeptInContext',
    advice: 'explainLimits',
  }],
  ['repeat-reads', {
    title: 'explainRepeatTitle',
    advice: 'explainRetain',
  }],
  ['cache-expired', {
    title: 'explainCacheTitle',
    advice: 'explainCacheAdvice',
  }],
]);

function metric(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
}

export function buildExplainPrompt(finding, language = 'en') {
  // Разрешены только известная категория и числовые показатели. Строки журнала в шаблон не попадают.
  const kind = KINDS.get(finding.kind);
  const message = (key, values) => usageMessage(language, key, values);
  const count = (value) => usageNumber(language, Math.floor(metric(value)), { useGrouping: false });
  const cost = language === 'ru' ? usageMoney(language, metric(finding.usd)) : `$${metric(finding.usd).toFixed(2)}`;
  const prompt = [
    EXPLAIN_MARKER,
    message('explainIntro'),
    '',
    message('explainPattern', { title: message(kind?.title ?? 'explainUnclassified') }),
    message('explainSummaryTokens', { count: count(finding.facts?.tokens) }),
    message('explainSummarySessions', { count: count(finding.facts?.sessions) }),
    message('explainSummaryCost', { cost }),
    '',
    message('explainOnlyMetrics'),
    message(kind?.advice ?? 'explainGeneral'),
    message('explainDistinguish'),
  ].join('\n');
  return { prompt, estTokens: Math.ceil(prompt.length / 4) };
}
