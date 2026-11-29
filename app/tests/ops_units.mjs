// Tests for the server scripts: AMP auto-start (ops/amp-watch.sh), juniper
// status when AMP or Minecraft is offline, and juniper reset. Every system
// command (ss, su, systemctl...) is a stand-in, so nothing real is touched.
// Run: node tests/ops_units.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, chmodSync, readdirSync } from 'node:fs';

const ops = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../ops');
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('ok -', name); };

// Stand-in commands. FAKE_LISTEN lists the ports that are "listening".
function fakeBin() {
    const bin = mkdtempSync(path.join(os.tmpdir(), 'juniper-bin-'));
    const put = (name, body) => { writeFileSync(path.join(bin, name), `#!/usr/bin/env bash\n${body}\n`); chmodSync(path.join(bin, name), 0o755); };
    put('ss', 'for p in $FAKE_LISTEN; do echo "LISTEN 0 4096 0.0.0.0:$p 0.0.0.0:*"; done');
    put('id', '[ "$1" = "-u" ] && { echo 0; exit 0; }; [ "$1" = "${FAKE_AMP_USER:-amp}" ] && exit 0; exit 1');
    put('su', 'echo "su $*" >> "$FAKE_CALLS"; exit ${FAKE_SU_CODE:-0}');
    put('systemd-run', 'echo "systemd-run $*" >> "$FAKE_CALLS"; while [ "${1#-}" != "$1" ]; do shift; done; exec "$@"');
    put('pgrep', '[ -n "$FAKE_PGREP" ]');
    put('logger', 'exit 0');
    put('systemctl', 'echo "systemctl $*" >> "$FAKE_CALLS"; exit 0');
    return bin;
}
const bin = fakeBin();

// A stand-in for the Discord link, to see what Kai would be told.
const told = [];
const discord = http.createServer((req, res) => {
    let b = ''; req.on('data', c => b += c);
    req.on('end', () => { told.push(JSON.parse(b).text); res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}'); });
});
await new Promise(r => discord.listen(0, '127.0.0.1', r));
const discordPort = discord.address().port;

function run(cmd, args, env, input = '') {
    return new Promise(resolve => {
        const p = spawn(cmd, args, { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, JUNIPER_DISCORD_PORT: String(discordPort), ...env } });
        let out = ''; p.stdout.on('data', d => out += d); p.stderr.on('data', d => out += d);
        p.stdin.end(input);
        p.on('close', code => resolve({ code, out }));
    });
}
function world() {
    const data = mkdtempSync(path.join(os.tmpdir(), 'juniper-data-'));
    const calls = path.join(data, 'calls.txt');
    writeFileSync(calls, '');
    return { data, calls, calls_() { return readFileSync(calls, 'utf8'); } };
}
const watch = (w, env = {}) => run('bash', [path.join(ops, 'amp-watch.sh')], { JUNIPER_DATA: w.data, FAKE_CALLS: w.calls, ...env });

await t('AMP up and Minecraft up: nothing to do', async () => {
    const w = world();
    await watch(w, { FAKE_LISTEN: '8080 25565' });
    assert.equal(w.calls_(), '');
    assert.equal(told.length, 0);
});

await t('AMP down: waits 4 minutes, then starts it in its own scope and tells Kai', async () => {
    const w = world();
    await watch(w, { FAKE_LISTEN: '' });
    assert.equal(w.calls_(), '', 'not on the first look');
    writeFileSync(path.join(w.data, '.amp-down-since'), String(Math.floor(Date.now() / 1000) - 300));
    await watch(w, { FAKE_LISTEN: '' });
    assert.match(w.calls_(), /systemd-run --scope .*su -l amp -c ampinstmgr startall/);
    assert.match(told.at(-1), /AMP \(the game panel\) had stopped, so I started it again/);
    assert.match(readFileSync(path.join(w.data, 'watchdog.log'), 'utf8'), /down for 5 minutes, starting it/);
    assert.equal(readFileSync(path.join(w.data, 'amp-restarts.log'), 'utf8').trim().split('\n').length, 1);
});

await t('at most 3 starts in 6 hours, then it stops trying and says so once', async () => {
    const w = world();
    const now = Math.floor(Date.now() / 1000);
    writeFileSync(path.join(w.data, 'amp-restarts.log'), [now - 3000, now - 2000, now - 1000].map(x => `${x} earlier`).join('\n') + '\n');
    writeFileSync(path.join(w.data, '.amp-down-since'), String(now - 600));
    const before = told.length;
    await watch(w, { FAKE_LISTEN: '' });
    assert.equal(w.calls_(), '', 'no fourth start');
    assert.match(told.at(-1), /AMP keeps stopping: I started it 3 times/);
    await watch(w, { FAKE_LISTEN: '' });
    assert.equal(told.length, before + 1, 'told only once');
    // starts older than 6 hours don't count
    const v = world();
    writeFileSync(path.join(v.data, 'amp-restarts.log'), [now - 30000, now - 25000, now - 22000].map(x => `${x} old`).join('\n') + '\n');
    writeFileSync(path.join(v.data, '.amp-down-since'), String(now - 600));
    await watch(v, { FAKE_LISTEN: '' });
    assert.match(v.calls_(), /ampinstmgr startall/);
});

await t('off switch, reset pause, AMP updating, and no AMP on the box', async () => {
    const past = String(Math.floor(Date.now() / 1000) - 600);
    const off = world(); writeFileSync(path.join(off.data, 'amp-autorestart.off'), ''); writeFileSync(path.join(off.data, '.amp-down-since'), past);
    await watch(off, { FAKE_LISTEN: '' });
    assert.equal(off.calls_(), '');
    const paused = world(); writeFileSync(path.join(paused.data, '.amp-watch-paused-until'), String(Math.floor(Date.now() / 1000) + 600)); writeFileSync(path.join(paused.data, '.amp-down-since'), past);
    await watch(paused, { FAKE_LISTEN: '' });
    assert.equal(paused.calls_(), '');
    const busy = world(); writeFileSync(path.join(busy.data, '.amp-down-since'), past);
    await watch(busy, { FAKE_LISTEN: '', FAKE_PGREP: '1' });
    assert.equal(busy.calls_(), '');
    assert.match(readFileSync(path.join(busy.data, 'watchdog.log'), 'utf8'), /ampinstmgr is already running/);
    const none = world(); writeFileSync(path.join(none.data, '.amp-down-since'), past);
    await watch(none, { FAKE_LISTEN: '', FAKE_AMP_USER: 'nobody' });
    assert.equal(none.calls_(), '');
});

await t('a failed start is logged and Kai gets the command to try', async () => {
    const w = world();
    writeFileSync(path.join(w.data, '.amp-down-since'), String(Math.floor(Date.now() / 1000) - 600));
    await watch(w, { FAKE_LISTEN: '', FAKE_SU_CODE: '3' });
    assert.match(readFileSync(path.join(w.data, 'watchdog.log'), 'utf8'), /AMP start failed \(3\)/);
    assert.match(told.at(-1), /couldn't start it.*ampinstmgr startall/);
});

await t('AMP up but Minecraft stopped: never starts it, tells Kai once after 4 minutes', async () => {
    const w = world();
    const before = told.length;
    await watch(w, { FAKE_LISTEN: '8080' });
    assert.equal(told.length, before);
    writeFileSync(path.join(w.data, '.mc-offline-since'), String(Math.floor(Date.now() / 1000) - 300));
    await watch(w, { FAKE_LISTEN: '8080' });
    await watch(w, { FAKE_LISTEN: '8080' });
    assert.equal(told.length, before + 1);
    assert.match(told.at(-1), /Minecraft server is stopped in AMP/);
    assert.equal(w.calls_(), '');
    await watch(w, { FAKE_LISTEN: '8080 25565' });
    assert.ok(!existsSync(path.join(w.data, '.mc-offline-told')), 'ready to tell again next time');
});

// ---------------------------------------------------------------- juniper status and reset
function base() {
    const b = mkdtempSync(path.join(os.tmpdir(), 'juniper-base-'));
    const data = path.join(b, 'data');
    mkdirSync(path.join(data, 'bots', 'Junie_Lantern', 'dreams'), { recursive: true });
    for (const f of ['keys.json', 'config.json', 'settings.json', 'spend.json', 'heartbeat.json', 'control.json', 'watchdog.log']) writeFileSync(path.join(data, f), '{}');
    writeFileSync(path.join(data, 'bots', 'Junie_Lantern', 'memory.json'), '{"memory":"lighthouse"}');
    writeFileSync(path.join(data, 'bots', 'Junie_Lantern', 'kai_rules.json'), '["never break my door"]');
    mkdirSync(path.join(data, 'schematics'));
    const mc = path.join(b, 'amp', 'JunipersHome01', 'Minecraft');
    for (const d of ['world', 'world_nether', 'world_the_end', 'juniper_practice', 'plugins/JuniperHelper']) mkdirSync(path.join(mc, d), { recursive: true });
    writeFileSync(path.join(mc, 'server.properties'), 'level-name=world\r\nlevel-seed=\r\n');
    writeFileSync(path.join(mc, 'plugins/JuniperHelper/areas.txt'), 'base');
    writeFileSync(path.join(mc, 'plugins/JuniperHelper/config.txt'), 'keep');
    const calls = path.join(b, 'calls.txt'); writeFileSync(calls, '');
    return { b, data, mc, env: { JUNIPER_BASE: b, JUNIPER_AMP_DIR: path.join(b, 'amp'), FAKE_CALLS: calls }, calls: () => readFileSync(calls, 'utf8') };
}
const cli = (x, args, env = {}, input = '') => run('bash', [path.join(ops, 'juniper'), ...args], { ...x.env, ...env }, input);

await t('juniper status says when AMP or Minecraft is offline', async () => {
    const x = base();
    writeFileSync(path.join(x.data, 'heartbeat.json'), JSON.stringify({ time: new Date(Date.now() - 600000).toISOString(), connected: false }));
    let r = await cli(x, ['status'], { FAKE_LISTEN: '' });
    assert.match(r.out, /Game panel \(AMP\): OFFLINE   Minecraft server: OFFLINE   AMP auto-start: on/);
    assert.match(r.out, /Waiting for the Minecraft server .* AMP \(the game panel\) is offline/);
    r = await cli(x, ['status'], { FAKE_LISTEN: '8080' });
    assert.match(r.out, /Minecraft server is stopped in AMP\. Press Start on Juniper's Home/);
    r = await cli(x, ['status'], { FAKE_LISTEN: '8080 25565' });
    assert.match(r.out, /Program not running/);
    r = await cli(x, ['amp-watch', 'off']);
    assert.match(r.out, /Off/);
    r = await cli(x, ['status'], { FAKE_LISTEN: '8080 25565' });
    assert.match(r.out, /AMP auto-start: off/);
    await cli(x, ['amp-watch', 'on']);
    assert.ok(!existsSync(path.join(x.data, 'amp-autorestart.off')));
});

const root = process.getuid?.() === 0;
await t('juniper reset: only with the server stopped and RESET typed', async () => {
    if (!root) return console.log('  (skipped: needs root)');
    const x = base();
    let r = await cli(x, ['reset'], { FAKE_LISTEN: '8080 25565' }, 'RESET\n');
    assert.match(r.out, /still running.*press Stop/s);
    assert.ok(existsSync(path.join(x.mc, 'world')));
    r = await cli(x, ['reset'], { FAKE_LISTEN: '8080' }, 'nope\n');
    assert.match(r.out, /Nothing changed/);
    assert.ok(existsSync(path.join(x.data, 'bots', 'Junie_Lantern', 'memory.json')));
});

await t('two Minecraft servers in AMP: Juniper\'s Home is picked, a test server is left alone', async () => {
    const x = base();
    const test = path.join(x.b, 'amp', 'Test01', 'Minecraft');
    mkdirSync(path.join(test, 'world'), { recursive: true });
    writeFileSync(path.join(test, 'server.properties'), 'level-name=world\nserver-port=25566\n');
    let r = await cli(x, ['reset', '--dry-run'], { FAKE_LISTEN: '8080' });
    assert.match(r.out, /the Minecraft server JunipersHome01\)/, r.out + r.err);
    // same port on both: the one named for Juniper
    writeFileSync(path.join(test, 'server.properties'), 'level-name=world\n');
    r = await cli(x, ['reset', '--dry-run'], { FAKE_LISTEN: '8080' });
    assert.match(r.out, /JunipersHome01/);
    // two that both could be his: ask
    const other = path.join(x.b, 'amp', 'JuniperOld01', 'Minecraft'); mkdirSync(other, { recursive: true });
    writeFileSync(path.join(other, 'server.properties'), 'level-name=world\n');
    r = await cli(x, ['reset', '--dry-run'], { FAKE_LISTEN: '8080' });
    assert.match(r.err + r.out, /more than one Minecraft server[\s\S]*--server "JuniperOld01"[\s\S]*--server "JunipersHome01"/);
});

await t('juniper reset: moves him and the worlds aside, keeps keys and settings, pauses the AMP watch', async () => {
    if (!root) return console.log('  (skipped: needs root)');
    const x = base();
    const r = await cli(x, ['reset'], { FAKE_LISTEN: '8080' }, '\x1b[200~RESET\x1b[201~\n');   // pasted in the web terminal
    assert.match(r.out, /Done\. Juniper starts fresh, and 4 world folder\(s\) were put aside/);
    for (const f of ['keys.json', 'config.json', 'settings.json', 'spend.json', 'watchdog.log', 'schematics']) assert.ok(existsSync(path.join(x.data, f)), f);
    assert.ok(!existsSync(path.join(x.data, 'bots')), 'his memory is gone from the live folder');
    const bk = readdirSync(x.data).find(f => f.startsWith('reset-backup-'));
    assert.equal(readFileSync(path.join(x.data, bk, 'bots', 'Junie_Lantern', 'memory.json'), 'utf8'), '{"memory":"lighthouse"}');
    assert.ok(existsSync(path.join(x.data, bk, 'heartbeat.json')));
    for (const w of ['world', 'world_nether', 'world_the_end', 'juniper_practice']) assert.ok(!existsSync(path.join(x.mc, w)), w);
    const old = readdirSync(x.mc).find(f => f.startsWith('old-worlds-'));
    assert.ok(existsSync(path.join(x.mc, old, 'world')));
    assert.ok(existsSync(path.join(x.mc, old, 'JuniperHelper', 'areas.txt')));
    assert.ok(existsSync(path.join(x.mc, 'plugins/JuniperHelper/config.txt')), 'plugin settings stay');
    assert.ok(Number(readFileSync(path.join(x.data, '.amp-watch-paused-until'), 'utf8')) > Date.now() / 1000 + 3000);
    assert.match(x.calls(), /systemctl stop juniper[\s\S]*systemctl start --no-block juniper/);
    // --keep-rules
    const y = base();
    await cli(y, ['reset', '--keep-rules'], { FAKE_LISTEN: '8080' }, 'RESET\n');
    assert.equal(readFileSync(path.join(y.data, 'bots', 'Junie_Lantern', 'kai_rules.json'), 'utf8'), '["never break my door"]');
    assert.ok(!existsSync(path.join(y.data, 'bots', 'Junie_Lantern', 'memory.json')));
});

await t('juniper reset warns about a fixed seed', async () => {
    if (!root) return console.log('  (skipped: needs root)');
    const x = base();
    writeFileSync(path.join(x.mc, 'server.properties'), 'level-name=world\nlevel-seed=12345\n');
    const r = await cli(x, ['reset'], { FAKE_LISTEN: '8080' }, 'no\n');
    assert.match(r.out, /fixed seed \(12345\)/);
});

await t('juniper reset: --dry-run only shows, --yes needs no typing, an empty Level Name is caught', async () => {
    if (!root) return console.log('  (skipped: needs root)');
    const x = base();
    writeFileSync(path.join(x.mc, 'server.properties'), 'level-name=\nlevel-seed=\n');
    let r = await cli(x, ['reset', '--dry-run'], { FAKE_LISTEN: '8080 25565' });
    assert.equal(r.code, 0);
    assert.match(r.out, /Level Name is empty/);
    assert.ok(existsSync(path.join(x.mc, 'world')) && existsSync(path.join(x.data, 'bots')), 'dry run changes nothing');
    r = await cli(x, ['reset', '--yes'], { FAKE_LISTEN: '8080' });
    assert.equal(r.code, 0, r.out);
    assert.ok(!existsSync(path.join(x.mc, 'world')), 'moved without typing RESET');
    assert.match(r.out, /Before you press Start: Level Name is empty[\s\S]*Set it to: world/);
    assert.match(r.out, /Done\./);
});

discord.close();
console.log(`${n} server script tests passed`);
