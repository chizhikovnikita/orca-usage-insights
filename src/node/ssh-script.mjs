// POSIX sh scripts run on an SSH host (Linux or macOS) and parsers for what they print.
// Nothing here talks to the network; ssh-source.mjs runs these through `ssh <host> sh -s`.
//
// Output framing uses 0x1E (record separator). JSON lines never contain a raw 0x1E (control
// characters must be escaped in JSON), so it can't collide with transcript content.

const RS = '\x1e';

// Lists JSONL transcripts and Antigravity SQLite databases. Compressed .jsonl.zst files stay local.
// Lists each source as `RS F <tab> kind <tab> size <tab> mtime <tab> path`, then `RS E`.
// `RS A` confirms that absent Antigravity databases can be removed from the cache.
// GNU find has -printf; BSD/macOS find doesn't, so fall back to stat -f in batches.
export const LIST_SCRIPT = [
  'LC_ALL=C; export LC_ALL',
  "RS=$(printf '\\036')",
  'roots_claude() {',
  '  if [ -n "${CLAUDE_CONFIG_DIR:-}" ]; then',
  "    printf '%s\\n' \"$CLAUDE_CONFIG_DIR\" | tr ',' '\\n' | sed 's/^ *//;s/ *$//' | while IFS= read -r d; do [ -n \"$d\" ] && printf '%s/projects\\n' \"$d\"; done",
  '  else',
  "    printf '%s/.claude/projects\\n' \"$HOME\"",
  "    printf '%s/claude/projects\\n' \"${XDG_CONFIG_HOME:-$HOME/.config}\"",
  '  fi',
  '}',
  'roots_codex() {',
  '  c="${CODEX_HOME:-$HOME/.codex}"',
  "  printf '%s/sessions\\n%s/archived_sessions\\n' \"$c\" \"$c\"",
  '}',
  'roots_pi() {',
  '  d="${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}"',
  '  case "$d" in "~"|"~/"*) d="$HOME${d#?}" ;; esac',
  '  printf \'%s/sessions\\n\' "$d"',
  '}',
  'roots_antigravity() {',
  '  a="${ANTIGRAVITY_APP_DATA_DIR:-${ANTIGRAVITY_CLI_DIR:-$HOME/.gemini/antigravity-cli}}"',
  "  printf '%s/conversations\\n' \"$a\"",
  '}',
  "if find / -maxdepth 0 -printf '' >/dev/null 2>&1; then GNU=1; else GNU=0; fi",
  'seen=""',
  'list() {',
  '  kind=$1',
  '  while IFS= read -r d; do',
  '    [ -d "$d" ] || continue',
  '    real=$(cd "$d" 2>/dev/null && pwd -P) || continue',
  '    case " $seen " in *" $real "*) continue ;; esac',
  '    seen="$seen $real"',
  '    if [ "$GNU" = 1 ]; then',
  "      find \"$real\" -type f -name '*.jsonl' -printf \"$RS\"\"F\\t$kind\\t%s\\t%T@\\t%p\\n\" 2>/dev/null",
  '    else',
  "      find \"$real\" -type f -name '*.jsonl' -exec stat -f \"$RS\"\"F\t$kind\t%z\t%m\t%N\" {} + 2>/dev/null",
  '    fi',
  '  done',
  '}',
  'roots_claude | list claude',
  'roots_codex | list codex',
  'roots_pi | list pi',
  'if command -v python3 >/dev/null 2>&1; then',
  `  python3 -I -S -c 'import os,sys
d = os.path.realpath(sys.argv[1])
rs = "\\x1e"
try:
    with os.scandir(d) as entries:
        found = sorted(entries, key=lambda e: e.name)
except (FileNotFoundError, NotADirectoryError):
    found = []
except OSError:
    sys.exit(1)
complete = True
for entry in found:
    if not entry.name.lower().endswith(".db") or "\\n" in entry.name:
        continue
    try:
        if not entry.is_file():
            continue
        st = entry.stat()
    except (FileNotFoundError, NotADirectoryError):
        continue
    except OSError:
        complete = False
        continue
    size, mtime = st.st_size, st.st_mtime
    try:
        wal = os.stat(entry.path + "-wal")
        size += wal.st_size
        mtime = max(mtime, wal.st_mtime)
    except (FileNotFoundError, NotADirectoryError):
        pass
    except OSError:
        complete = False
        continue
    sys.stdout.write(f"{rs}F\\tantigravity\\t{size}\\t{mtime:.6f}\\t{entry.path}\\n")
if complete:
    sys.stdout.write(f"{rs}A\\n")
' "$(roots_antigravity)" 2>/dev/null`,
  'fi',
  "printf '%sE\\n' \"$RS\"",
  '',
].join('\n');

// Если на хосте нет Python, прерываем чтение. grep и awk не гарантируют удаления
// текста сообщений из коротких или нестандартно отформатированных JSON-строк.
const PY = String.raw`
import json, os, sys
RS = '\x1e'
w = sys.stdout.buffer.write
KEEP = ('input_tokens', 'output_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens',
        'cached_input_tokens', 'reasoning_output_tokens', 'total_tokens', 'cache_write_input_tokens')
PI_KEEP = ('input', 'output', 'cacheRead', 'cacheWrite', 'cacheWrite1h')
MARKS = {
    'claude': (b'"usage"',),
    'codex': (b'token_count', b'turn_context', b'session_meta'),
    'pi': (b'"usage"', b'"session"'),
}
def usage(u):
    r = {k: u[k] for k in KEEP if type(u.get(k)) is int and u[k] >= 0}
    c = u.get('cache_creation')
    if isinstance(c, dict) and type(c.get('ephemeral_1h_input_tokens')) is int:
        r['cache_creation'] = {'ephemeral_1h_input_tokens': c['ephemeral_1h_input_tokens']}
    return r
def bounded_text(value, limit=512):
    return value if isinstance(value, str) and len(value) <= limit else None
def text(o, key):
    return bounded_text(o.get(key), 4096 if key == 'cwd' else 512)
def info(p):
    data = p.get('info')
    if not isinstance(data, dict):
        return None
    return {key: usage(data[key]) for key in ('last_token_usage', 'total_token_usage') if isinstance(data.get(key), dict)}
def claude(o):
    m = o.get('message')
    if o.get('type') != 'assistant' or not isinstance(m, dict) or not isinstance(m.get('usage'), dict):
        return None
    u = m['usage']
    return {'type': 'assistant', 'timestamp': text(o, 'timestamp'), 'requestId': text(o, 'requestId'), 'cwd': text(o, 'cwd'),
            'sessionId': text(o, 'sessionId'), 'message': {'model': text(m, 'model'), 'id': text(m, 'id'), 'usage': usage(u)}}
def codex(o):
    t = o.get('type')
    p = o.get('payload') if isinstance(o.get('payload'), dict) else {}
    if t == 'turn_context':
        return {'type': t, 'timestamp': text(o, 'timestamp'), 'payload': {'model': text(p, 'model'), 'turn_id': text(p, 'turn_id')}}
    if t == 'session_meta':
        return {'type': t, 'timestamp': text(o, 'timestamp'), 'payload': {'id': text(p, 'id'), 'cwd': text(p, 'cwd')}}
    if t == 'event_msg' and p.get('type') == 'token_count':
        return {'type': t, 'id': text(o, 'id'), 'timestamp': text(o, 'timestamp'), 'payload': {'id': text(p, 'id'), 'type': 'token_count', 'info': info(p)}}
    return None
def pi_usage(u):
    return {k: u[k] for k in PI_KEEP if type(u.get(k)) is int and u[k] >= 0}
def pi(o):
    t = o.get('type')
    if t == 'session':
        return {'type': t, 'id': text(o, 'id'), 'cwd': text(o, 'cwd')}
    out = {'type': t, 'id': text(o, 'id'), 'timestamp': text(o, 'timestamp')}
    if t == 'message':
        m = o.get('message')
        if not isinstance(m, dict) or m.get('role') not in ('assistant', 'toolResult') or not isinstance(m.get('usage'), dict):
            return None
        at = m.get('timestamp')
        at = at if type(at) in (int, float) and 0 <= at <= 9007199254740991 else None
        out['message'] = {'role': m['role'], 'timestamp': at,
                          'model': text(m, 'model') if m['role'] == 'assistant' else None,
                          'usage': pi_usage(m['usage'])}
    elif t in ('usage', 'compaction', 'branch_summary') and isinstance(o.get('usage'), dict):
        if t == 'usage':
            out['model'] = text(o, 'model')
        out['usage'] = pi_usage(o['usage'])
    else:
        return None
    return out
PICK = {'claude': claude, 'codex': codex, 'pi': pi}
def _rv(buf, i):
    v = s = 0
    n = len(buf)
    lim = min(n, i + 10)
    while i < lim:
        b = buf[i]; i += 1
        v |= (b & 0x7f) << s
        if not (b & 0x80): return v, i
        s += 7
    return None, i
def _pb(buf):
    i, n = 0, len(buf)
    while i < n:
        tag, i = _rv(buf, i)
        if tag is None: return
        fn, wt = tag >> 3, tag & 7
        if fn <= 0: return
        if wt == 0:
            v, i = _rv(buf, i)
            if v is None: return
            yield fn, 0, v
        elif wt == 1:
            if i + 8 > n: return
            yield fn, 1, buf[i:i+8]; i += 8
        elif wt == 2:
            ln, i = _rv(buf, i)
            if ln is None or i + ln > n: return
            yield fn, 2, buf[i:i+ln]; i += ln
        elif wt == 5:
            if i + 4 > n: return
            yield fn, 5, buf[i:i+4]; i += 4
        else:
            return
def _ts_ms(buf):
    sec = nano = 0; has = False
    for fn, wt, val in _pb(buf):
        if wt != 0: return None
        if fn == 1: sec = val; has = True
        elif fn == 2: nano = val
        else: return None
    if not has or sec < 1577836800 or sec > 2524608000: return None
    return sec * 1000 + nano // 1000000
def _step_ms(buf):
    found = {}
    for fn, wt, val in _pb(buf):
        if wt != 2: continue
        ms = _ts_ms(val)
        if ms is not None:
            if fn == 1: return ms
            found.setdefault(fn, ms)
    for fn in (1, 6, 7, 8):
        if fn in found: return found[fn]
    return next(iter(found.values()), None)
def read_antigravity(path):
    try:
        import sqlite3, urllib.parse  # a python3 without sqlite3 must not end the other reads
        st = os.stat(path)
        if st.st_size == 0: return 0
        conn = sqlite3.connect('file:' + urllib.parse.quote(path, safe='/') + '?mode=ro', uri=True, timeout=2.0)
    except Exception:
        return -1
    try:
        tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
        if 'gen_metadata' not in tables:
            return st.st_size
        cwd = ''; fallback_ms = int(st.st_mtime * 1000); sid = os.path.splitext(os.path.basename(path))[0]
        if 'trajectory_metadata_blob' in tables:
            row = conn.execute('SELECT data FROM trajectory_metadata_blob LIMIT 1').fetchone()
            if row and row[0]:
                for fn, wt, val in _pb(row[0]):
                    if wt != 2: continue
                    if fn == 1 and not cwd:
                        for sf, sw, sv in _pb(val):
                            if sf == 1 and sw == 2:
                                u = sv.decode('utf-8', 'replace').strip()
                                cwd = urllib.parse.unquote(u[7:]) if u.startswith('file://') else u
                                break
                    elif fn == 2:
                        ms = _ts_ms(val)
                        if ms is not None: fallback_ms = ms
                    elif fn == 6 and val:
                        sid = val.decode('utf-8', 'replace').strip() or sid
        has_steps = 'steps' in tables
        step_cache = {}
        last_ms = fallback_ms
        for idx, blob in conn.execute('SELECT idx, data FROM gen_metadata ORDER BY idx ASC'):
            if not blob: continue
            inner = next((val for fn, wt, val in _pb(blob) if fn == 1 and wt == 2), None)
            if not inner: continue
            model = ''; usage_b = None; req = ''; cid = ''; step_idx = -1; ms = None
            for fn, wt, val in _pb(inner):
                if wt != 2: continue
                if fn == 9:
                    for sf, sw, sv in _pb(val):
                        if sf == 4 and sw == 2: ms = _ts_ms(sv)
                elif fn == 4: usage_b = val
                elif fn == 19: model = val.decode('utf-8', 'replace').strip()
                elif fn == 20:
                    k = v = ''
                    for sf, sw, sv in _pb(val):
                        if sw == 2:
                            if sf == 1: k = sv.decode('utf-8', 'replace')
                            elif sf == 2: v = sv.decode('utf-8', 'replace')
                    if k == 'request_id' and v: req = v
                    elif k == 'cascade_id' and v: cid = v
                    elif k == 'last_step_index' and v and all(c in '0123456789' for c in v): step_idx = int(v)
            if not usage_b: continue
            inp = out = cw = cr = th = tx = 0
            for fn, wt, val in _pb(usage_b):
                if wt != 0: continue
                if fn == 2: inp = val
                elif fn == 3: out = val
                elif fn == 4: cw = val
                elif fn == 5: cr = val
                elif fn == 9: th = val
                elif fn == 10: tx = val
            if out == 0 and (th > 0 or tx > 0): out = th + tx
            if inp == 0 and out == 0 and cr == 0 and cw == 0: continue
            if ms is None and has_steps and step_idx >= 0:
                if step_idx not in step_cache:
                    try:
                        sr = conn.execute('SELECT metadata FROM steps WHERE idx = ?', (step_idx,)).fetchone()
                        step_cache[step_idx] = _step_ms(sr[0]) if sr and sr[0] else None
                    except Exception: step_cache[step_idx] = None
                ms = step_cache[step_idx]
            if ms is None: ms = last_ms
            last_ms = ms
            rec_sid = bounded_text(cid or sid) or os.path.splitext(os.path.basename(path))[0]
            rec = {'type': 'antigravity_usage', 'key': 'antigravity:' + (bounded_text(req) or f'{rec_sid}:{idx}'),
                   'ms': ms, 'model': bounded_text(model) or 'unknown', 'cwd': bounded_text(cwd, 4096) or '',
                   'sessionId': rec_sid, 'input': inp, 'output': out, 'cacheRead': cr, 'cacheWrite': cw}
            w(json.dumps(rec, separators=(',', ':'), ensure_ascii=False).encode('utf-8', 'surrogatepass') + b'\n')
        return st.st_size
    except Exception:
        return -1
    finally:
        try: conn.close()
        except Exception: pass
for job in sys.stdin.read().split('\n'):
    if not job:
        continue
    kind, off, sz, path = job.split('\t', 3)
    off, sz = int(off), int(sz)
    w((RS + 'B\t' + path + '\n').encode('utf-8', 'surrogateescape'))
    if kind == 'antigravity':
        res = read_antigravity(path)
        w((RS + 'N\t' + str(res) + '\n').encode())
        continue
    try:
        if os.stat(path).st_size < sz:
            w((RS + 'N\t-1\n').encode())
            continue
        with open(path, 'rb') as f:
            # A stored offset always follows an LF; any other byte means the file was rewritten.
            if off > 0:
                f.seek(off - 1)
                if f.read(1) != b'\n':
                    w((RS + 'N\t-1\n').encode())
                    continue
            f.seek(off)
            data = f.read(max(0, sz - off))
    except OSError:
        w((RS + 'N\t-1\n').encode())
        continue
    cut = data.rfind(b'\n') + 1
    marks = MARKS.get(kind, MARKS['claude'])
    pick = PICK.get(kind, claude)
    for raw in data[:cut].split(b'\n'):
        if not any(m in raw for m in marks):
            continue
        try:
            o = json.loads(raw.decode('utf-8', 'replace'))
        except ValueError:
            continue
        if not isinstance(o, dict):
            continue
        r = pick(o)
        if r is not None:
            w(json.dumps(r, separators=(',', ':'), ensure_ascii=False).encode('utf-8', 'surrogatepass') + b'\n')
    w((RS + 'N\t' + str(cut) + '\n').encode())
`;

function shq(s) {
  return `'${String(s).replace(/'/g, `'\\''`)}'`;
}

// Reads [offset, size) of each file. Per file prints `RS B <tab> path`, the kept lines, then
// `RS N <tab> bytes` (bytes of complete lines consumed), and `RS E` at the very end.
export function readScript(jobs) {
  const lines = ['LC_ALL=C; export LC_ALL'];
  const calls = jobs.map((job) => {
    const off = Math.max(0, Math.floor(job.offset) || 0);
    const size = Math.max(0, Math.floor(job.size) || 0);
    const kind = job.kind === 'codex' || job.kind === 'pi' || job.kind === 'antigravity' ? job.kind : 'claude';
    return { kind, path: String(job.path), off, size };
  });
  // Paths with a newline can't be framed; they never come out of the listing either.
  const safe = calls.filter((c) => !c.path.includes('\n'));
  lines.push(`PYP=${shq(PY)}`);
  lines.push('if command -v python3 >/dev/null 2>&1; then');
  lines.push("python3 -I -S -c \"$PYP\" <<'__USAGE_JOBS__'");
  for (const c of safe) lines.push(`${c.kind}\t${c.off}\t${c.size}\t${c.path}`);
  lines.push('__USAGE_JOBS__');
  lines.push('status=$?; [ "$status" -eq 0 ] || exit "$status"');
  lines.push('else');
  lines.push('echo USAGE_REQUIRES_PYTHON3 >&2; exit 69');
  lines.push('fi');
  lines.push("printf '\\036E\\n'");
  return `${lines.join('\n')}\n`;
}

// Parses LIST_SCRIPT output. Returns null unless the end marker arrived (a cut-off listing must
// not be mistaken for "these are all the files").
export function parseListing(text) {
  const files = [];
  let complete = false;
  let antigravityComplete = false;
  for (const raw of String(text).split('\n')) {
    if (!raw.startsWith(RS)) continue;
    if (raw === `${RS}E`) {
      complete = true;
      continue;
    }
    if (raw === `${RS}A`) {
      antigravityComplete = true;
      continue;
    }
    if (!raw.startsWith(`${RS}F\t`)) continue;
    const [, kind, size, mtime, ...rest] = raw.slice(1).split('\t');
    const path = rest.join('\t');
    if ((kind !== 'claude' && kind !== 'codex' && kind !== 'pi' && kind !== 'antigravity') || !path || !/^\d+$/.test(size)) continue;
    files.push({ kind, path, size: Number(size), key: `${size}:${mtime}` });
  }
  return complete ? { files, antigravityComplete } : null;
}

// Incremental reader for readScript output. Feed it stdout text as it arrives; it calls
// onLines(path, text) for kept lines (in order, possibly several times per file) and
// onDone(path, bytes) when a file block ends. `end()` returns true when the final marker arrived.
export function createReadParser({ onLines, onDone }) {
  let buffer = '';
  let current = null;
  let pending = [];
  let pendingSize = 0;
  let finished = false;
  const flushLines = () => {
    if (current !== null && pending.length) onLines(current, `${pending.join('\n')}\n`);
    pending = [];
    pendingSize = 0;
  };
  return {
    push(chunk) {
      buffer += chunk;
      let nl;
      while ((nl = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 1);
        if (line.startsWith(RS)) {
          const tag = line[1];
          if (tag === 'B') {
            flushLines();
            current = line.slice(3);
          } else if (tag === 'N') {
            flushLines();
            const bytes = Number(line.slice(3));
            if (current !== null) onDone(current, Number.isFinite(bytes) ? bytes : -1);
            current = null;
          } else if (tag === 'E') {
            finished = true;
          }
          continue;
        }
        if (current === null) continue;
        pending.push(line);
        pendingSize += line.length;
        if (pendingSize > 1 << 20) flushLines();
      }
    },
    end() {
      return finished;
    },
  };
}
