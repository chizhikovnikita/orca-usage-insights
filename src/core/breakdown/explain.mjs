import { EXPLAIN_MARKER } from './claude-events.mjs';

const KINDS = new Map([
  ['large-results', {
    title: 'Large tool result kept in context',
    advice: 'Suggest ways to limit tool output, such as narrower searches and bounded result sizes.',
  }],
  ['repeat-reads', {
    title: 'Same file read again without an edit',
    advice: 'Suggest ways to retain relevant context so the same material need not be read again.',
  }],
  ['cache-expired', {
    title: 'Prompt cache expired after a break',
    advice: 'Explain when shorter contexts, a new session, or a longer cache lifetime could reduce costs.',
  }],
]);

function metric(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
}

export function buildExplainPrompt(finding) {
  // Разрешены только известная категория и числовые показатели. Строки журнала в шаблон не попадают.
  const kind = KINDS.get(finding.kind);
  const prompt = [
    EXPLAIN_MARKER,
    'Help me reduce token usage from this anonymized Usage Insights summary.',
    '',
    `Pattern: ${kind?.title ?? 'Unclassified usage pattern'}`,
    `Tokens: ${Math.floor(metric(finding.facts?.tokens))}`,
    `Sessions: ${Math.floor(metric(finding.facts?.sessions))}`,
    `Cost at API list prices: $${metric(finding.usd).toFixed(2)}`,
    '',
    'Use only these metrics. Answer from this summary without opening files, running tools, or making changes.',
    kind?.advice ?? 'Suggest general ways to reduce token usage.',
    'Distinguish likely causes from what can be inferred from aggregate metrics.',
  ].join('\n');
  return { prompt, estTokens: Math.ceil(prompt.length / 4) };
}
