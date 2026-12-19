import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createDigestScanner } from '../src/node/digest-scan.mjs';
import { ROW_WIDTH } from '../src/core/breakdown/digest-rows.mjs';
import { zstdAvailable } from '../src/node/zstd.mjs';

const zstdSkip = zstdAvailable() ? false : 'Node has no zlib.zstdCompressSync, so the .zst transcript cannot be written here';

const fixture = (name) => fsp.readFile(new URL(`./fixtures/${name}`, import.meta.url));

async function home() {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'digest-scan-'));
  await fsp.mkdir(path.join(dir, '.claude', 'projects', 'proj'), { recursive: true });
  await fsp.mkdir(path.join(dir, '.codex', 'sessions', '2026', '11', '03'), { recursive: true });
  return dir;
}

const rowsTotal = (d) => {
  assert.ok(ArrayBuffer.isView(d.rows), 'digest rows are packed');
  let total = 0;
  for (let at = 0; at < d.rowCount * ROW_WIDTH; at += ROW_WIDTH) total += d.rows[at + 7] + d.rows[at + 8] + d.rows[at + 9] + d.rows[at + 10] + d.rows[at + 11];
  return total;
};

for (const threads of [0, 2]) {
  test(`digests every transcript, tails a grown file and reuses unchanged ones (threads ${threads})`, { skip: zstdSkip }, async () => {
    const dir = await home();
    const claudeText = await fixture('breakdown-claude.jsonl');
    const codexText = await fixture('breakdown-codex.jsonl');
    const claudeFile = path.join(dir, '.claude', 'projects', 'proj', 'sess-1.jsonl');
    await fsp.writeFile(claudeFile, claudeText);
    await fsp.writeFile(path.join(dir, '.codex', 'sessions', '2026', '11', '03', 'rollout-x.jsonl.zst'), zlib.zstdCompressSync(codexText));
    const env = { HOME: dir };
    const scanner = createDigestScanner({ home: dir, env, platform: 'linux', threads });
    try {
      const first = await scanner.scan();
      assert.equal(first.total, 2);
      assert.deepEqual(first.files.map((f) => f.state).sort(), ['ok', 'ok']);
      assert.equal(first.digests.length, 2);
      const codex = first.digests.find((d) => d.compressed);
      assert.equal(codex.digest.harness, 'codex');
      assert.ok(codex.digest.requests > 0);
      const claude = first.digests.find((d) => !d.compressed);
      const before = rowsTotal(claude.digest);
      assert.ok(before > 0);

      const again = await scanner.scan();
      assert.equal(again.digests.find((d) => !d.compressed).digest, claude.digest);

      await fsp.appendFile(claudeFile, claudeText);
      const grown = await scanner.scan();
      const d = grown.digests.find((x) => !x.compressed).digest;
      assert.ok(rowsTotal(d) >= before);
      const whole = createDigestScanner({ home: dir, env, platform: 'linux', threads });
      const w = (await whole.scan()).digests.find((x) => !x.compressed).digest;
      await whole.close();
      assert.deepEqual(d, w);

      await fsp.rm(claudeFile);
      const gone = await scanner.scan();
      assert.equal(gone.total, 1);
      assert.equal(gone.digests.length, 1);
    } finally {
      await scanner.close();
      await fsp.rm(dir, { recursive: true, force: true });
    }
  });
}

test('paths under home are labeled ~/…, and Breakdown never writes to the filesystem', async () => {
  const { createDigestConsumer } = await import('../src/node/digest-consumer.mjs');
  const homeDir = '/home/tester';
  const line = (obj) => JSON.stringify({ sessionId: 's', cwd: '/elsewhere/proj', timestamp: '2026-11-03T10:00:00.000Z', ...obj });
  const lines = [
    line({ type: 'assistant', uuid: 'a1', requestId: 'r1', message: { id: 'm1', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 'tu1', name: 'Read', input: { file_path: `${homeDir}/notes/plan.md` } }], usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 100 } } }),
    line({ type: 'user', uuid: 'u1', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'x'.repeat(500) }] } }),
    line({ type: 'assistant', uuid: 'a2', requestId: 'r2', message: { id: 'm2', model: 'claude-opus-5-5', content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 200 } } }),
  ];
  const consumer = createDigestConsumer({ kind: 'claude', ctx: { sessionId: 's', home: homeDir } });
  consumer.push(lines.join('\n') + '\n');
  const digest = consumer.digest();
  assert.ok(digest.targets.some((t) => t[0] === 'file:~/notes/plan.md'), digest.targets.map((t) => t[0]).join(', '));
  assert.ok(!JSON.stringify(digest).includes(homeDir));

  const dir = await home();
  await fsp.writeFile(path.join(dir, '.claude', 'projects', 'proj', 's.jsonl'), lines.join('\n') + '\n');
  let writes = 0;
  const countWrite = () => { writes++; };
  const fs = { ...fsp, writeFile: countWrite, mkdir: countWrite, rename: countWrite, unlink: countWrite };
  const scanner = createDigestScanner({ fs, home: dir, env: { HOME: dir }, platform: 'linux', threads: 0 });
  try {
    assert.equal((await scanner.scan()).digests.length, 1);
    assert.equal(writes, 0);
  } finally {
    await scanner.close();
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('a folder that fails to list keeps its digests', { skip: process.getuid?.() === 0 && 'root ignores permissions' }, async () => {
  const dir = await home();
  const projDir = path.join(dir, '.claude', 'projects', 'proj');
  await fsp.writeFile(path.join(projDir, 's.jsonl'), await fixture('breakdown-claude.jsonl'));
  const scanner = createDigestScanner({ home: dir, env: { HOME: dir }, platform: 'linux', threads: 0 });
  try {
    assert.equal((await scanner.scan()).digests.length, 1);
    await fsp.chmod(projDir, 0o000);
    const blocked = await scanner.scan();
    assert.equal(blocked.digests.length, 1, 'the cached digest is still reported');
  } finally {
    await fsp.chmod(projDir, 0o755).catch(() => {});
    await scanner.close();
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('a scan with other extra folders does not join the running one', async () => {
  const dir = await home();
  const text = await fixture('breakdown-claude.jsonl');
  await fsp.writeFile(path.join(dir, '.claude', 'projects', 'proj', 's.jsonl'), text);
  const extraDir = path.join(dir, 'more');
  await fsp.mkdir(extraDir);
  await fsp.writeFile(path.join(extraDir, 'x.jsonl'), text);
  const scanner = createDigestScanner({ home: dir, env: { HOME: dir }, platform: 'linux', threads: 0 });
  try {
    const running = scanner.scan();
    const wider = scanner.scan({ extra: { claude: [extraDir], codex: [] }, since: 1 });
    assert.equal((await running).total, 1);
    assert.equal((await wider).total, 2);
  } finally {
    await scanner.close();
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('a scan with other Pi folders does not join the running one', async (t) => {
  const dir = await home();
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  await fsp.writeFile(path.join(dir, '.claude', 'projects', 'proj', 's.jsonl'), await fixture('breakdown-claude.jsonl'));
  const piDir = path.join(dir, 'pi-extra');
  await fsp.mkdir(piDir, { recursive: true });
  await fsp.writeFile(path.join(piDir, 'p.jsonl'), `${JSON.stringify({ type: 'session', id: 'p', cwd: '/srv/app' })}\n`);
  const scanner = createDigestScanner({ cacheDir: null, home: dir, env: { HOME: dir }, platform: 'linux', threads: 0 });
  try {
    const running = scanner.scan({ extra: { pi: [] }, since: 1 });
    const wider = scanner.scan({ extra: { pi: [piDir] }, since: 1 });
    assert.equal((await running).total, 1);
    assert.equal((await wider).total, 2);
  } finally {
    await scanner.close();
  }
});

test('a .zst past the decompression cap is retried only after the worker restarts', { skip: zstdSkip }, async (t) => {
  const { TOO_LARGE } = await import('../src/node/zstd.mjs');
  const dir = await home();
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  const big = path.join(dir, '.codex', 'sessions', '2026', '11', '03', 'rollout-big.jsonl.zst');
  await fsp.writeFile(big, zlib.zstdCompressSync(Buffer.from('\n')));
  // macOS temp folders sit behind a symlink (/var -> /private/var), and on Windows the scanner (told the
  // platform is linux) joins with '/': match the file by any of those spellings.
  const bigPaths = new Set([big, await fsp.realpath(big)]);
  // Reading the file fails the way decompressing past the 768 MiB cap does; opens are counted.
  let opens = 0;
  const capped = {
    ...fsp,
    async open(file, flags) {
      const handle = await fsp.open(file, flags);
      if (!bigPaths.has(file) && !bigPaths.has(path.resolve(file))) return handle;
      opens++;
      return { read: async () => { throw new Error(TOO_LARGE); }, close: () => handle.close() };
    },
  };
  const make = () => createDigestScanner({ home: dir, env: { HOME: dir }, platform: 'linux', threads: 0, fs: capped });
  const first = make();
  assert.deepEqual((await first.scan()).files.map((f) => f.state), ['too-large']);
  assert.deepEqual((await first.scan()).files.map((f) => f.state), ['too-large']);
  await first.close?.();
  assert.equal(opens, 1);
  const restarted = make();
  assert.deepEqual((await restarted.scan()).files.map((f) => f.state), ['too-large']);
  await restarted.close?.();
  assert.equal(opens, 2, 'the previous skip was remembered only in memory');
});

test('a file last changed before the range is still digested when Usage has turns of its session in the range', async (t) => {
  const dir = await home();
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, '.claude', 'projects', 'proj', 'restored.jsonl');
  await fsp.writeFile(file, await fixture('breakdown-claude.jsonl'));
  const old = new Date('2020-06-01T00:00:00Z');
  await fsp.utimes(file, old, old);
  const since = Date.parse('2026-10-01T00:00:00Z');
  const make = () => createDigestScanner({ home: dir, env: { HOME: dir }, platform: 'linux', threads: 0 });
  const skipped = await make().scan({ since });
  assert.deepEqual(skipped.files.map((f) => f.state), ['old']);
  const kept = await make().scan({ since, sessions: new Set(['restored']) });
  assert.deepEqual(kept.files.map((f) => f.state), ['ok']);
  assert.equal(kept.digests.length, 1);
});

test('a folder reassigned to the other provider is digested again by that provider', { skip: zstdSkip }, async (t) => {
  const dir = await home();
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  const folder = path.join(dir, 'extra');
  await fsp.mkdir(folder, { recursive: true });
  await fsp.writeFile(path.join(folder, 'rollout-2026-11-03T10-00-00-x.jsonl'), await fixture('breakdown-codex.jsonl'));
  const scanner = createDigestScanner({ home: dir, env: { HOME: dir }, platform: 'linux', threads: 0 });
  const asClaude = await scanner.scan({ extra: { claude: [folder], codex: [] } });
  assert.deepEqual(asClaude.digests.map((d) => d.digest.harness), ['claude']);
  const asCodex = await scanner.scan({ extra: { claude: [], codex: [folder] } });
  assert.deepEqual(asCodex.digests.map((d) => d.digest.harness), ['codex']);
  assert.ok(asCodex.digests[0].digest.requests > 0);
});

test('a scan digests extra Pi folders as pi and reads an old file whose session has newer turns', async (t) => {
  const dir = await home();
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  await fsp.writeFile(path.join(dir, '.claude', 'projects', 'proj', 's.jsonl'), await fixture('breakdown-claude.jsonl'));
  const piDir = path.join(dir, 'pi-extra');
  await fsp.mkdir(piDir, { recursive: true });
  const session = JSON.stringify({ type: 'session', id: 'pi-sess', cwd: '/srv/app' });
  const assistant = JSON.stringify({
    type: 'message',
    timestamp: '2026-11-03T10:00:00.000Z',
    message: { role: 'assistant', model: 'mistral-large', usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 100, totalTokens: 115 }, content: [{ type: 'text', text: 'hi' }] },
  });
  await fsp.writeFile(path.join(piDir, '2026-11-03T10-00-00_abcd.jsonl'), `${session}\n${assistant}\n`);
  const scanner = createDigestScanner({ home: dir, env: { HOME: dir }, platform: 'linux', threads: 0 });
  try {
    // extra.pi is part of the scan's folder key, so this run does not join the default one.
    const result = await scanner.scan({ extra: { claude: [], codex: [], pi: [piDir] } });
    assert.ok(result.digests.some((d) => d.digest.harness === 'claude'), 'the default roots are still scanned');
    // By harness, not by path prefix: the temp dir can be a symlink (macOS /var), and the scan reports real paths.
    const pi = result.digests.filter((d) => d.digest.harness === 'pi');
    assert.deepEqual(pi.map((d) => [path.basename(d.path), d.digest.requests]), [['2026-11-03T10-00-00_abcd.jsonl', 1]]);

    // Records name a Pi session by its header id, the file by <time>_<id>; the date filter must match them.
    const old = createDigestScanner({ home: dir, env: { HOME: dir }, platform: 'linux', threads: 0 });
    const since = Date.now() + 60_000;
    const state = async (sessions) => (await old.scan({ extra: { pi: [piDir] }, since, sessions })).files.find((f) => f.provider === 'pi').state;
    assert.equal(await state(null), 'old');
    assert.equal(await state(new Set(['abcd'])), 'ok');
    await old.close();
  } finally {
    await scanner.close();
  }
});
