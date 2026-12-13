import test from 'node:test';
import assert from 'node:assert/strict';
import { buildExplainPrompt } from '../src/core/breakdown/explain.mjs';
import { createClaudeEvents } from '../src/core/breakdown/claude-events.mjs';
import { createCodexEvents } from '../src/core/breakdown/codex-events.mjs';
import { createFold } from '../src/core/breakdown/fold.mjs';

const finding = (over = {}) => ({
  id: 'large-results:1', kind: 'large-results', harness: 'claude', usd: 12.345, est: false,
  where: { project: '/w/proj', label: 'big.mjs', key: 'src/big.mjs' },
  facts: { tokens: 1000, sessions: 3 }, lastSeen: '2026-11-03', daily: [],
  evidence: [{ file: '/t/a.jsonl', offset: 10, bytes: 50_000, compressed: false }],
  ...over,
});

test('Explain exports only fixed text and numeric metrics', () => {
  const { prompt, estTokens } = buildExplainPrompt(finding());
  assert.ok(prompt.startsWith('<!-- usage-insights explain v1 -->\n'));
  assert.match(prompt, /Tokens: 1000/);
  assert.match(prompt, /Sessions: 3/);
  assert.match(prompt, /\$12\.35/);
  assert.doesNotMatch(prompt, /\/w\/proj|big\.mjs|\/t\/a\.jsonl|node -e|2026-11-03/);
  assert.match(prompt, /without opening files, running tools/);
  assert.equal(estTokens, Math.ceil(prompt.length / 4));
});

test('Explain drops unrecognized categories and nonnumeric data', () => {
  const marker = 'PRIVATE_MARKER';
  const { prompt } = buildExplainPrompt(finding({
    id: marker, kind: marker, harness: marker, usd: marker,
    facts: { tokens: marker, sessions: Infinity, notes: marker },
    where: { project: marker, label: marker }, evidence: [{ file: marker }],
  }));
  assert.ok(!prompt.includes(marker));
  assert.match(prompt, /Unclassified usage pattern/);
  assert.match(prompt, /Tokens: 0/);
  assert.match(prompt, /Sessions: 0/);
  assert.match(prompt, /\$0\.00/);
});

test('the Claude adapter marks a session whose first message is an Explain prompt', () => {
  const adapter = createClaudeEvents({ sessionId: 's' });
  const line = JSON.stringify({ type: 'user', sessionId: 's', timestamp: '2026-11-03T10:00:00Z', message: { role: 'user', content: buildExplainPrompt(finding()).prompt } });
  const [arrival] = adapter.push(line, 0).filter((e) => e.t === 'arrival');
  assert.equal(arrival.bucket, 'messages');
  assert.equal(arrival.explain, true);
  const other = createClaudeEvents({ sessionId: 's' }).push(JSON.stringify({ type: 'user', sessionId: 's', timestamp: '2026-11-03T10:00:00Z', message: { role: 'user', content: 'hello' } }), 0).find((e) => e.t === 'arrival');
  assert.equal(other.explain, undefined);
});

test('the Codex adapter marks a session whose first prompt, after AGENTS.md and context, is an Explain prompt', () => {
  const user = (text) => JSON.stringify({ timestamp: '2026-11-03T10:00:00Z', type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] } });
  const run = (...texts) => {
    const adapter = createCodexEvents({ sessionId: 's' });
    const fold = createFold({ harness: 'codex', host: 'local' });
    texts.forEach((text, i) => adapter.push(user(text), i).forEach((event) => fold.add(event)));
    return fold.digest().explain;
  };
  const prompt = buildExplainPrompt(finding()).prompt;
  assert.equal(run('# AGENTS.md instructions for /w', '<environment_context>x</environment_context>', prompt), true);
  assert.equal(run(prompt), true);
  assert.equal(run('# AGENTS.md instructions for /w', 'fix the build', prompt), false, 'only the first prompt counts');
  const first = createCodexEvents({ sessionId: 's' });
  first.push(user('# AGENTS.md instructions for /w'), 0);
  const events = createCodexEvents({ sessionId: 's' }, first.state()).push(user(prompt), 1);
  assert.ok(events.some((e) => e.t === 'explain'));
});
