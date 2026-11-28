// Practice world: a local test server (flying-squid, superflat, no Claude
// calls) where Juniper's own skills are run over and over, and each drill
// reports how often it worked. It catches broken skills before Kai sees them.
//   node tests/practice/practice.mjs --squid /path/with/flying-squid [--runs 5] [--only pillar]
// flying-squid is a simple stand-in for Minecraft: blocks, digging, placing,
// items and walking work; crafting, smelting, crops, animals and fishing do
// not, so those drills run on the real server with `juniper practice`.
import path from 'node:path';
import os from 'node:os';
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; };
const SQUID = path.resolve(arg('squid', process.env.PRACTICE_SQUID || path.join(APP, '../../practice')));
const RUNS = parseInt(arg('runs', '5'), 10);
const ONLY = arg('only', '');
const VERSION = '1.21.4';
const PORT = 25600 + Math.floor(Math.random() * 300);

const sq = createRequire(path.join(SQUID, 'package.json'));
const mcServer = sq('flying-squid');
const vanilla = createRequire(import.meta.url)('../addons/vanilla_place.cjs');
const imp = f => import(pathToFileURL(path.join(APP, f)).href);

// Mindcraft's own bot setup, pointed at the practice server
const settings = (await imp('src/agent/settings.js')).default;
Object.assign(settings, { minecraft_version: VERSION, host: '127.0.0.1', port: PORT, auth: 'offline' });
const { initBot } = await imp('src/utils/mcdata.js');
const skills = await imp('src/agent/library/skills.js');
const { ScaffoldTracker, installScaffoldCleanup } = await imp('src/juniper/addons/scaffold.js');
const { DRILLS: SHARED, pickDrills } = await imp('src/juniper/practice_drills.js');
const { Vec3 } = (await import('vec3')).default ? { Vec3: (await import('vec3')).default } : await import('vec3');

const serv = mcServer.createMCServer({
    motd: 'practice', port: PORT, 'max-players': 3, 'online-mode': false, logging: false,
    gameMode: 0, difficulty: 0, generation: { name: 'superflat', options: { worldHeight: 80 } },
    kickTimeout: 120000, plugins: {}, modpe: false, 'view-distance': 4, 'player-list-text': { header: '', footer: '' },
    'everybody-op': true, 'max-entities': 50, version: VERSION
});
let bot = null;
vanilla.install(serv, { heldName: () => bot?.heldItem?.name });
await new Promise(r => serv.on('listening', r));
let splayer = null;
serv.on('newPlayer', p => { splayer = p; });

bot = initBot('Junie_Lantern');
// flying-squid's dropped-item data trips mineflayer: make reading it safe
const safeDrop = e => {
    if (!e || e.__safeDrop) return;
    const o = e.getDroppedItem;
    e.getDroppedItem = function (...a) { try { return o.apply(this, a); } catch { return null; } };
    e.__safeDrop = true;
};
bot.prependListener('entitySpawn', safeDrop);
bot.prependListener('playerCollect', (_c, collected) => safeDrop(collected));
let closing = false;
bot.on('kicked', r => { if (closing) return; console.log('KICKED', JSON.stringify(r)); process.exit(1); });
bot.on('error', e => { console.log('BOT ERROR', e.message); });
await new Promise(r => bot.once('spawn', r));
await bot.waitForChunksToLoad();
await bot.waitForTicks(20);
bot.output = '';
bot.modes = { pause() { }, unpause() { }, isOn: () => false, flushBehaviorLog: () => '' };
bot.interrupt_code = false;

const reg = serv.registry;
const SItem = sq('prismarine-item')(reg);
const world = () => splayer.world;
const ground = Math.floor(bot.entity.position.y); // first air block above the flat ground
const at = (x, y, z) => bot.blockAt(new Vec3(x, y, z));
async function setBlock(x, y, z, name) {
    await serv.setBlock(world(), new Vec3(x, y, z), reg.blocksByName[name].defaultState ?? reg.blocksByName[name].minStateId);
}
async function fill(x1, y1, z1, x2, y2, z2, name) {
    for (let x = Math.min(x1, x2); x <= Math.max(x1, x2); x++) for (let y = Math.min(y1, y2); y <= Math.max(y1, y2); y++) for (let z = Math.min(z1, z2); z <= Math.max(z1, z2); z++) await setBlock(x, y, z, name);
}
let slot = 9;
function give(name, count) {
    while (count > 0) {
        const n = Math.min(64, count);
        splayer.inventory.updateSlot(slot++, new SItem(reg.itemsByName[name].id, n));
        count -= n;
    }
}
function clearInv() { for (let i = 0; i < 46; i++) splayer.inventory.updateSlot(i, null); slot = 9; }
const wait = ms => new Promise(r => setTimeout(r, ms));
const count = name => bot.inventory.items().filter(i => i.name === name).reduce((a, i) => a + i.count, 0);
async function teleport(x, y, z) {
    splayer.teleport(new Vec3(x + 0.5, y, z + 0.5));
    await wait(600);
    await bot.waitForTicks(5);
}
// an agent-like wrapper so the cleanup hooks into actions as in the game
const agent = { bot, isIdle: () => true, actions: { currentActionLabel: '', executing: false,
    async runAction(label, fn) { this.currentActionLabel = label; this.executing = true; try { await fn(); } finally { this.executing = false; this.currentActionLabel = ''; } } } };
const tracker = new ScaffoldTracker(mkdtempSync(path.join(os.tmpdir(), 'practice-')), { auto: false, sweep: false });
// the test server sometimes puts stone where he placed dirt (a flying-squid quirk)
tracker.aliases = { stone: 'dirt' };
const tidy = installScaffoldCleanup(agent, tracker, {});
let area = 0;

// The same drills as `juniper practice` on Kai's server (src/juniper/practice_drills.js);
// here the "practice world" is this flying-squid server.
const w = {
    async arena() { area++; const o = { x: area * 40, y: ground, z: 0 }; clearInv(); await teleport(o.x, o.y, o.z); return o; },
    async give(name, n) { give(name, n); await wait(150); },
    async clear() { clearInv(); await wait(100); },
    async fill(x1, y1, z1, x2, y2, z2, name) { await fill(x1, y1, z1, x2, y2, z2, name); await wait(100); },
    async tp(x, y, z) { await teleport(x, y, z); },
    async spawn() { throw new Error('this test server has no animals'); },
};
const c = {
    real: false, bot, agent, skills, w, tracker, tidy,
    at, count, settle: (ms = 300) => wait(Math.min(ms, 500)),
    action: (label, fn) => agent.actions.runAction(label, fn),
    scaffoldNames: ['dirt', 'cobblestone', 'stone'],
};
const DRILLS = Object.fromEntries(pickDrills({ only: ONLY, real: false }).map(n => [n, () => SHARED[n].run(c)]));

const results = {};
for (const [name, drill] of Object.entries(DRILLS)) {
    results[name] = { pass: 0, runs: 0, notes: [] };
    for (let i = 0; i < RUNS; i++) {
        let ok = false, note = '';
        bot.output = '';
        try {
            [ok, note] = await Promise.race([drill(), wait(90_000).then(() => [false, 'took over 90 s'])]);
        } catch (e) { note = 'error: ' + (e?.message || e); }
        try { bot.pathfinder.stop(); } catch { }
        results[name].runs++;
        if (ok) results[name].pass++;
        results[name].notes.push(note);
        console.log(`${ok ? 'pass' : 'FAIL'} ${name} #${i + 1}: ${note}`);
        if (!ok && process.argv.includes('--verbose')) console.log('   log: ' + String(bot.output || '').trim().split('\n').slice(-8).join('\n        '));
    }
}
console.log('\nPractice results:');
let allOk = true;
for (const [name, r] of Object.entries(results)) {
    const pct = Math.round(100 * r.pass / r.runs);
    if (pct < 80) allOk = false;
    console.log(`  ${name.padEnd(12)} ${r.pass}/${r.runs} (${pct}%)`);
}
// --channel: the whole `juniper practice` path over the real plugin channel,
// with this server standing in for the helper plugin (see plugin/Practice.java).
if (process.argv.includes('--channel')) {
    const { installServerLink } = await imp('src/juniper/server_link.js');
    const { runPractice } = await imp('src/juniper/practice.js');
    const pc = splayer._client;
    const home = bot.entity.position.floored();
    let n = -1;
    const reply = obj => pc.write('custom_payload', { channel: 'juniper:events', data: Buffer.from(JSON.stringify({ type: 'practice', ...obj })) });
    pc.on('custom_payload', async pk => {
        if (pk.channel !== 'juniper:practice') return;
        const m = JSON.parse(Buffer.from(pk.data).toString('utf8'));
        const ok = extra => reply({ id: m.id, op: m.op, ok: true, ...extra });
        switch (m.op) {
            case 'start': clearInv(); return ok();
            case 'arena': { n = m.n; const x = 5000 + n * 64; await teleport(x, ground, 0); return ok({ x, y: ground, z: 0 }); }
            case 'give': give(m.item, m.count); return ok();
            case 'clear': clearInv(); return ok();
            case 'fill': await fill(m.x1, m.y1, m.z1, m.x2, m.y2, m.z2, m.block); return ok();
            case 'tp': await teleport(m.x, m.y, m.z); return ok();
            case 'end': clearInv(); await teleport(home.x, home.y, home.z); return ok();
            default: return reply({ id: m.id, op: m.op, ok: false, error: 'unknown practice step' });
        }
    });
    agent.history = { add() { } };
    agent.self_prompter = { on: true, isActive() { return this.on; }, async pause() { this.on = false; }, start() { this.on = true; } };
    agent.actions.stop = async () => { };
    const link = installServerLink(agent, mkdtempSync(path.join(os.tmpdir(), 'practice-link-')));
    await wait(500);
    pc.write('custom_payload', { channel: 'juniper:events', data: Buffer.from(JSON.stringify({ type: 'areas', areas: [] })) });
    await wait(500);
    const r = await runPractice(agent, { runs: 2, only: 'placeTorch,walkOut,pillar' }, { link, skills, tracker, tidy });
    console.log('\n' + r.report);
    const back = bot.entity.position.distanceTo(home.offset(0.5, 0, 0.5)) < 2;
    console.log(back ? 'he is back where he started' : 'he is NOT back where he started');
    if (r.error || r.pass < r.runs * 0.8 || !back || !agent.self_prompter.on) allOk = false;
}
closing = true;
bot.quit();
serv.quit?.();
setTimeout(() => process.exit(allOk ? 0 : 1), 500);
