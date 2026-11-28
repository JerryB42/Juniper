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
const { ScaffoldTracker, installScaffoldCleanup, findOldPillars } = await imp('src/juniper/addons/scaffold.js');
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
bot.on('kicked', r => { console.log('KICKED', JSON.stringify(r)); process.exit(1); });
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
const action = (label, fn) => agent.actions.runAction(label, fn);
const strayScaffold = (cx, cz, r = 10, names = ['dirt', 'cobblestone']) => {
    let n = 0;
    for (let x = cx - r; x <= cx + r; x++) for (let z = cz - r; z <= cz + r; z++) for (let y = ground; y < ground + 14; y++) {
        const b = at(x, y, z);
        if (b && names.includes(b.name)) n++;
    }
    return n;
};
let area = 0;
const nextArea = () => { area++; return { x: area * 40, z: 0 }; };

// ------------------------------------------------------------------ drills
// Each returns [ok, note]. Each starts on a fresh patch of flat ground.
const DRILLS = {
    // Kai's bug: he towers up to reach something, then leaves the pillar.
    async pillar() {
        const { x, z } = nextArea();
        clearInv(); give('dirt', 32); give('wooden_shovel', 1);
        await teleport(x, ground, z);
        // a lone platform 6 up, nothing to climb: he has to tower
        await setBlock(x + 3, ground + 5, z, 'oak_planks');
        await action('action:goToPosition', async () => {
            await skills.goToPosition(bot, x + 3, ground + 6, z, 0);
        });
        const left = strayScaffold(x, z, 10, ['dirt', 'cobblestone', 'stone']);
        const reached = at(x + 3, ground + 5, z)?.name === 'oak_planks';
        if (process.argv.includes('--verbose')) {
            const where = [];
            for (let bx = x - 10; bx <= x + 10; bx++) for (let bz = z - 10; bz <= z + 10; bz++) for (let by = ground; by < ground + 14; by++) if (['dirt', 'cobblestone', 'stone'].includes(at(bx, by, bz)?.name)) where.push(`${bx - x},${by - ground},${bz - z}${tracker.at({ x: bx, y: by, z: bz }) ? 't' : ''}`);
            const fp = bot.entity.position.floored();
            console.log('   bot at', fp.offset(-x, -ground, -z).toString(), 'left:', where.join(' '), 'under:', bot.blockAt(fp.offset(0, -1, 0))?.name, 'onGround', bot.entity.onGround, 'vy', bot.entity.velocity.y.toFixed(2), 'phys', bot.physicsEnabled);
        }
        return [left === 0 && reached, left ? `${left} dirt blocks left standing` : 'clean'];
    },
    // an old pillar from before he kept track: found, climbed and taken down
    async oldPillar() {
        const { x, z } = nextArea();
        clearInv(); give('dirt', 32); give('wooden_shovel', 1);
        await fill(x + 3, ground, z, x + 3, ground + 6, z, 'dirt');
        await teleport(x, ground, z);
        if (process.env.SCAFFOLD_DEBUG) for (let yy = ground - 2; yy <= ground + 1; yy++) console.log('row', yy, [0,1,2,3,4].map(d => at(x + d, yy, z)?.name).join(' '));
        const found = await findOldPillars(bot, { center: new Vec3(x, ground, z), radius: 8 });
        for (const b of found) tracker.track(b.position, b.name, bot.game?.dimension, { old: true });
        await action('action:cleanUpScaffold', async () => { await tidy({ bridges: true }); });
        const left = strayScaffold(x, z);
        return [found.length === 7 && left === 0, `found ${found.length} of 7, ${left} left`];
    },
    // a gap he bridges over, then the bridge comes down from the ends
    async bridge() {
        const { x, z } = nextArea();
        clearInv(); give('dirt', 32);
        await fill(x - 2, ground, z - 2, x + 12, ground, z + 2, 'stone'); // a raised strip
        await fill(x + 3, ground - 1, z - 3, x + 6, ground, z + 3, 'air'); // a 4-wide gap, 1 deep under the strip
        await fill(x + 3, ground - 6, z - 3, x + 6, ground - 2, z + 3, 'air'); // make it a real drop
        await teleport(x, ground + 1, z);
        await action('action:goToPosition', async () => { await skills.goToPosition(bot, x + 10, ground + 1, z, 0); });
        // he must end up across, with his bridge still there for the way back
        const crossed = bot.entity.position.x > x + 7;
        let bridge = 0;
        for (let bx = x + 3; bx <= x + 6; bx++) for (let bz = z - 3; bz <= z + 3; bz++) for (let by = ground - 6; by <= ground + 2; by++) if (['dirt', 'cobblestone'].includes(at(bx, by, bz)?.name)) bridge++;
        return [crossed, `${crossed ? 'crossed' : 'did not cross'}, bridge of ${bridge} left for the way back`];
    },
    // walk round a wall instead of towering over it
    async walkAround() {
        const { x, z } = nextArea();
        clearInv(); give('dirt', 32);
        await fill(x + 4, ground, z - 4, x + 4, ground + 2, z + 4, 'stone'); // a wall 9 wide, 3 high
        await teleport(x, ground, z);
        await action('action:goToPosition', async () => { await skills.goToPosition(bot, x + 8, ground, z, 1); });
        const there = bot.entity.position.distanceTo(new Vec3(x + 8.5, ground, z + 0.5)) < 2.5;
        const placed = 32 - count('dirt');
        return [there && placed === 0, `${there ? 'got there' : 'did not get there'}, placed ${placed} dirt`];
    },
    async mineStone() {
        const { x, z } = nextArea();
        clearInv(); give('wooden_pickaxe', 1);
        await fill(x + 3, ground, z - 1, x + 5, ground + 1, z + 1, 'stone');
        await teleport(x, ground, z);
        await action('action:collectBlocks', async () => { await skills.collectBlock(bot, 'stone', 4); });
        // this test server's item pickup is unreliable, so count what he dug out
        let dug = 0;
        for (let bx = x + 3; bx <= x + 5; bx++) for (let by = ground; by <= ground + 1; by++) for (let bz = z - 1; bz <= z + 1; bz++) if (at(bx, by, bz)?.name !== 'stone') dug++;
        return [dug >= 4, `dug ${dug} stone`];
    },
    async chopTree() {
        const { x, z } = nextArea();
        clearInv();
        await fill(x + 3, ground, z, x + 3, ground + 4, z, 'oak_log');
        await fill(x + 2, ground + 3, z - 1, x + 4, ground + 5, z + 1, 'oak_leaves');
        await setBlock(x + 3, ground + 3, z, 'oak_log'); await setBlock(x + 3, ground + 4, z, 'oak_log');
        await teleport(x, ground, z);
        await action('action:collectBlocks', async () => { await skills.collectBlock(bot, 'oak_log', 4); });
        const got = [0, 1, 2, 3, 4].filter(d => at(x + 3, ground + d, z)?.name !== 'oak_log').length; // dug out (pickup is unreliable here)
        const left = strayScaffold(x, z, 6);
        return [got >= 4 && left === 0, `${got} logs cut, ${left} scaffold left`];
    },
    async placeTorch() {
        const { x, z } = nextArea();
        clearInv(); give('torch', 4);
        await teleport(x, ground, z);
        await action('placeHere', async () => { await skills.placeBlock(bot, 'torch', x + 2, ground, z); });
        const ok = at(x + 2, ground, z)?.name?.includes('torch');
        return [!!ok, ok ? 'placed' : 'no torch'];
    },
};

const results = {};
for (const [name, drill] of Object.entries(DRILLS)) {
    if (ONLY && !ONLY.split(',').includes(name)) continue;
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
bot.quit();
serv.quit?.();
setTimeout(() => process.exit(allOk ? 0 : 1), 500);
