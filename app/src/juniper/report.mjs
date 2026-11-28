// juniper report: packs the last few hours of what Juniper decided, did,
// failed at, and said into one small text file Kai can send for a look.
// Keys, tokens, passwords, e-mail and IP addresses are taken out.
//
//   node report.mjs --data /srv/juniper/data --hours 6     (reads journalctl itself)
//   node report.mjs --input some.log --data DIR --out f    (for tests)
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const MAX_BYTES = 600_000;
const KEEP_REPORTS = 10;

export function scrub(text) {
    return String(text)
        .replace(/sk-ant-[A-Za-z0-9_-]+/g, '[key removed]')
        .replace(/\b[A-Za-z0-9_-]{23,28}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{27,}\b/g, '[token removed]')
        .replace(/\b(Bearer|Bot)\s+[A-Za-z0-9._~+/-]{16,}=*/g, '$1 [token removed]')
        .replace(/((?:api[_-]?key|x-api-key|token|secret|password|passwd|authorization)["']?\s*[:=]\s*["']?)[^\s"',}]+/gi, '$1[removed]')
        .replace(/\b[A-Za-z0-9+/_-]{40,}={0,2}/g, '[long string removed]')
        .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]')
        .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '[ip]');
}

// "2026-11-28T10:00:00+0900 host node[1]: text" -> { t: '10:00:00', msg }
export function parseLine(line) {
    const m = line.match(/^(\d{4}-\d\d-\d\dT(\d\d:\d\d:\d\d))\S*\s+\S+\s+[^:\s]+:\s?(.*)$/);
    if (m) return { t: m[2], msg: m[3] };
    return { t: '', msg: line };
}

const FAIL = /\b(fail(ed|s)?|error|could ?n[o']t|cannot|can't|unable|not enough|no path|interrupted|timed out|too far|don't have|do not have|invalid)\b/i;
const short = (s, n = 300) => (s.length > n ? s.slice(0, n) + ' ...' : s);

export function classify(msg) {
    let m;
    if ((m = msg.match(/^Agent executed: (!?\w+) and got: ?(.*)$/))) return { kind: 'action', cmd: m[1], result: m[2], failed: FAIL.test(m[2]) };
    if (/^Agent died/.test(msg)) return { kind: 'death' };
    if (/\[event\] stuck/.test(msg)) return { kind: 'stuck' };
    if (/^\[thought\]/.test(msg)) return { kind: 'thought' };
    if (/full response to /.test(msg)) return { kind: 'said' };
    if (/^received message from system/.test(msg)) return { kind: 'prompt' };
    if (/^received message from /.test(msg)) return { kind: 'heard' };
    if (/hallucinated command|Fast action loop|Infinite action loop|timed out after|Code execution triggered catch|Error event|Unhandled|TypeError|ReferenceError|ECONNRESET|ECONNREFUSED|KICKED|kicked/.test(msg)) return { kind: 'error' };
    if (/leaving the game|logged in!|spawned\.|Initializing agent|\[update\]/.test(msg)) return { kind: 'life' };
    if (/^\[(claude|spend|scaffold|skill|lesson|juniper|home|trip|farm|build|blueprint|animals|fish|discord)\]/.test(msg)) return { kind: 'note' };
    return { kind: 'other' };
}

function readJson(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } }

function tokyoDay(now = new Date()) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: process.env.JUNIPER_TZ || 'Asia/Tokyo' }).format(now);
}

function header(dataDir, hours, version) {
    const out = [`Juniper report, made ${new Date().toISOString()}, covering the last ${hours} hour(s).`];
    if (version) out.push(`Version: ${version}`);
    const hb = dataDir && readJson(path.join(dataDir, 'heartbeat.json'));
    if (hb) {
        const p = hb.position ? `${hb.position.x} ${hb.position.y} ${hb.position.z}` : '?';
        out.push(`Last heartbeat ${hb.time}: ${hb.connected ? 'in the world' : 'not in the world'} at ${p}, health ${hb.health ?? '?'}, food ${hb.food ?? '?'}${hb.paused ? ', paused' : ''}${hb.action ? `, doing ${hb.action}` : ''}.`);
    }
    const sp = dataDir && readJson(path.join(dataDir, 'spend.json'));
    const d = sp?.days?.[tokyoDay()];
    if (d) {
        const by = Object.entries(d.by || {}).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} $${v.toFixed(2)}`).join(', ');
        out.push(`Claude spend today: $${Number(d.usd || 0).toFixed(2)} over ${d.calls || 0} calls${by ? ` (${by})` : ''}.`);
    }
    return out;
}

export function buildReport(lines, { dataDir = null, hours = 6, version = '' } = {}) {
    const ev = lines.filter(l => l.trim()).map(l => {
        const p = parseLine(l);
        const c = classify(p.msg);
        return { t: p.t, msg: scrub(p.msg), ...c, result: c.result != null ? scrub(c.result) : undefined };
    });
    const actions = ev.filter(e => e.kind === 'action');
    const byCmd = new Map();
    for (const a of actions) {
        const c = byCmd.get(a.cmd) || { n: 0, failed: 0 };
        c.n++; if (a.failed) c.failed++;
        byCmd.set(a.cmd, c);
    }
    const count = k => ev.filter(e => e.kind === k).length;
    const out = header(dataDir, hours, version);
    out.push('', '== Summary');
    out.push(`Actions: ${actions.length}, failed: ${actions.filter(a => a.failed).length}. Deaths: ${count('death')}. Got stuck: ${count('stuck')}. Errors: ${count('error')}. Things he said: ${count('said')}. Messages he heard: ${count('heard')}.`);
    const rows = [...byCmd].sort((a, b) => b[1].n - a[1].n);
    if (rows.length) {
        out.push('Actions by command (used / failed):');
        for (const [cmd, c] of rows) out.push(`  ${cmd.padEnd(24)} ${String(c.n).padStart(4)} / ${c.failed}`);
    }
    out.push('', '== Problems (failed actions, deaths, stuck, errors)');
    const problems = ev.filter(e => (e.kind === 'action' && e.failed) || ['death', 'stuck', 'error'].includes(e.kind));
    if (!problems.length) out.push('  none');
    for (const e of problems.slice(-400)) out.push(`${e.t} ${e.kind === 'action' ? `${e.cmd} failed: ${short(e.result)}` : short(e.msg, 400)}`);
    out.push('', '== Timeline (decisions, actions, chat)');
    for (const e of ev) {
        if (e.kind === 'other') continue;
        out.push(`${e.t} [${e.kind}] ${e.kind === 'action' ? `${e.cmd} -> ${short(e.result, 200)}` : short(e.msg, 500)}`);
    }
    let text = out.join('\n') + '\n';
    if (Buffer.byteLength(text) > MAX_BYTES) {
        // keep the summary and problems whole, cut the oldest timeline lines
        const cut = text.indexOf('== Timeline');
        const head = text.slice(0, cut);
        const tail = text.slice(cut).split('\n');
        while (Buffer.byteLength(head + tail.join('\n')) > MAX_BYTES && tail.length > 202) tail.splice(1, 200);
        tail.splice(1, 0, '(older lines cut to keep the file small)');
        text = head + tail.join('\n');
    }
    return text;
}

function arg(name, dflt = null) {
    const i = process.argv.indexOf(name);
    return i > 0 ? process.argv[i + 1] : dflt;
}

function main() {
    const hours = Math.max(1, Math.min(48, Number(arg('--hours', 6)) || 6));
    const dataDir = arg('--data', process.env.JUNIPER_DATA || null);
    let raw;
    if (arg('--input')) raw = fs.readFileSync(arg('--input'), 'utf8');
    else {
        const r = spawnSync('journalctl', ['-u', 'juniper', '-u', 'juniper-discord', '--since', `-${hours}h`, '-o', 'short-iso', '--no-pager'],
            { encoding: 'utf8', maxBuffer: 256 << 20 });
        raw = r.stdout || '';
    }
    const text = buildReport(raw.split('\n'), { dataDir, hours, version: arg('--version', '') });
    let outFile = arg('--out');
    if (!outFile) {
        const dir = path.join(dataDir || '.', 'reports');
        fs.mkdirSync(dir, { recursive: true });
        const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 13);
        outFile = path.join(dir, `juniper-report-${stamp}.txt`);
        // only the newest few reports stay
        const old = fs.readdirSync(dir).filter(f => /^juniper-report-\d{8}T\d{4}\.txt$/.test(f)).sort();
        for (const f of old.slice(0, Math.max(0, old.length - (KEEP_REPORTS - 1)))) {
            try { fs.unlinkSync(path.join(dir, f)); } catch { }
        }
    }
    fs.writeFileSync(outFile, text);
    console.log(outFile);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    try { main(); } catch (e) { console.error('juniper report:', e.message); process.exit(1); }
}
