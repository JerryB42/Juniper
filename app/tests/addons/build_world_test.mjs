// In-world test of the blueprint builder: a flying-squid 1.21.4 server with
// vanilla-like placement (vanilla_place.cjs) and a mineflayer 4.33.0 bot
// (Mindcraft's own, with its patches). No Sonnet calls: blueprints are saved
// in the store first, or the designer is a mock.
// node build_world_test.mjs <addonDir> [scenario]
import path from 'node:path';
import os from 'node:os';
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
const addon = path.resolve(process.argv[2] || '../addon');
const only = process.argv[3] || 'all';
const sq = createRequire('/home/user/work/squid/package.json');
const mf = createRequire('/home/user/work/mindcraft/package.json');
const mcServer = sq('flying-squid');
const vanilla = createRequire(import.meta.url)('./vanilla_place.cjs');
const VERSION = '1.21.4';
const imp = f => import(pathToFileURL(path.join(addon, f)).href);
const bpm = await imp('blueprint.js');
const { Builder } = await imp('builder.js');
const { BlueprintStore } = await imp('blueprint_store.js');

const serv = mcServer.createMCServer({
  motd: 'test', port: 25599, 'max-players': 5, 'online-mode': false, logging: false,
  gameMode: 0, difficulty: 0, generation: { name: 'superflat', options: { worldHeight: 80 } },
  kickTimeout: 120000, plugins: {}, modpe: false, 'view-distance': 4, 'player-list-text': { header: '', footer: '' },
  'everybody-op': true, 'max-entities': 50, version: VERSION
});
let botRef = null;
vanilla.install(serv, { heldName: () => botRef?.heldItem?.name });
await new Promise(r => serv.on('listening', r));
let splayer = null;
serv.on('newPlayer', p => { splayer = p; });

const mineflayer = mf('mineflayer');
const pf = mf('mineflayer-pathfinder');
const { Vec3 } = mf('vec3');
const bot = mineflayer.createBot({ host: 'localhost', port: 25599, username: 'Junie_Lantern', version: VERSION, auth: 'offline' });
bot.loadPlugin(pf.pathfinder);
botRef = bot;
bot.on('kicked', r => { console.log('KICKED', JSON.stringify(r)); process.exit(1); });
bot.on('error', e => { console.log('BOTERR', e.message); process.exit(1); });
await new Promise(r => bot.once('spawn', r));
await bot.waitForChunksToLoad();
await bot.waitForTicks(20);
const SItem = sq('prismarine-item')(serv.registry);
let slot = 9;
function give(name, count) {
  while (count > 0) {
    const n = Math.min(64, count);
    splayer.inventory.updateSlot(slot++, new SItem(serv.registry.itemsByName[name].id, n));
    count -= n;
  }
}
function clearInv() { for (let i = 9; i < 45; i++) splayer.inventory.updateSlot(i, null); slot = 9; }

const stubSkills = {
  log: (b, m) => { b.output = (b.output || '') + m + '\n'; },
  pickupNearbyItems: async () => {},
  craftRecipe: async () => false
};
const world = { getInventoryCounts: b => { const c = {}; for (const i of b.inventory.items()) c[i.name] = (c[i.name] || 0) + i.count; return c; } };
bot.modes = { pause() {}, isOn: () => false };
const chat = [];
const agent = { name: 'Junie_Lantern', bot, memory_bank: { places: {}, rememberPlace(n, x, y, z) { this.places[n] = [x, y, z]; } }, openChat: m => chat.push(m) };
const notes = [];
const botDir = mkdtempSync(path.join(os.tmpdir(), 'junie-'));
const store = new BlueprintStore(botDir);
const cfg = { model: 'm', maxSize: 16, maxHeight: 16, maxBlocks: 700, startWhenMissingAtMost: 0.15, siteSearchRadius: 12, lookWhenDone: false, reach: 4.4, placeDelayMs: 60 };
const mockDesigner = { design: async (req) => ({ blueprint: { ...COTTAGE, name: 'Mock ' + req, id: undefined, created: new Date().toISOString() }, problems: [] }) };
const builder = new Builder({ agent, cfg, designer: mockDesigner, store, dayLog: { record: (n, t) => notes.push(t) }, lessons: null,
  skills: stubSkills, world, Vec3, pf, makeItem: null, getRecipes: null, isCreative: () => false });

// A small cottage: log corners, plank walls, glass, a door, a stairs roof with
// a slab ridge, a wall torch outside, a hanging lantern inside, a trapdoor shutter.
const COTTAGE = {
  id: 'test-cottage', name: 'Test Cottage', description: 'A small test cottage.', created: '2026-11-27T00:00:00Z',
  palette: {
    L: 'oak_log[axis=y]', P: 'oak_planks', C: 'cobblestone', G: 'glass', D: 'oak_door[facing=south,half=lower]',
    N: 'oak_stairs[facing=north,half=bottom]', S: 'oak_stairs[facing=south,half=bottom]', B: 'oak_slab[type=bottom]',
    T: 'wall_torch[facing=south]', H: 'lantern[hanging=true]', R: 'spruce_trapdoor[facing=west,half=top]', X: 'oak_log[axis=x]'
  },
  layers: [
    ['CCCCC', 'CCCCC', 'CCCCC', 'CCCCC', ' ... '],
    ['LPPPL', 'P...P', 'P...P', 'LPDPL', ' ... '],
    ['LPGPL', 'G...G', 'P...P', 'LP.PL', ' ... '],
    ['LXXXL', 'P...P', 'P.H.P', 'LXXXL', ' .T. '],
    ['SSSSS', 'PPPPP', 'PPPPP', 'NNNNN', '     '],
    ['     ', 'SSSSS', 'NNNNN', '     ', '     '],
  ]
};
// Fix the trapdoor: a shutter on the west wall window would need a support; keep it simple:
COTTAGE.layers[2][1] = 'G...G';

function ground() { return Math.floor(bot.entity.position.y) - 1; }
let failures = 0;
const check = (ok, msg) => { console.log(ok ? 'PASS' : 'FAIL', msg); if (!ok) failures++; };
const t0 = Date.now();
async function run(name, fn) {
  if (only !== 'all' && only !== name) return;
  const s = Date.now();
  console.log(`--- ${name}`);
  try { await fn(); } catch (e) { console.log('FAIL', name, e.stack); failures++; }
  console.log(`    (${((Date.now() - s) / 1000).toFixed(1)} s)`);
}
const need = bpm.materials(bpm.cells(COTTAGE), bot.registry);

await run('missing materials', async () => {
  clearInv(); await bot.waitForTicks(5);
  store.save(structuredClone(COTTAGE));
  const r = await builder.build('Test Cottage');
  console.log('   report:', r);
  check(/still need/.test(r) && /oak_planks/.test(r), 'tells him what to gather');
});

await run('build cottage survival', async () => {
  clearInv();
  for (const [k, v] of Object.entries(need)) give(k, v + 4);
  give('dirt', 64);
  give('stone_axe', 1); give('stone_pickaxe', 1);
  if (!store.find('Test Cottage')) store.save(structuredClone(COTTAGE));
  // an obstacle and a dip in the way
  const me = bot.entity.position.floored();
  await bot.waitForTicks(10);
  const r = await builder.build('Test Cottage');
  console.log('   report:', r);
  console.log('   output:', (bot.output || '').trim().split('\n').slice(-6).join(' | '));
  bot.output = '';
  const rec = store.builds()['test-cottage'];
  check(rec?.status === 'done', `build record done (${rec?.status}, wrong ${rec?.wrong})`);
  check(/finished/.test(r || ''), 'reports finished');
  if (rec?.origin) {
    const plan = builder.layout(COTTAGE, new Vec3(rec.origin.x, rec.origin.y, rec.origin.z), rec.turns);
    const wrong = builder.diff(plan);
    check(wrong.length === 0, `world matches blueprint (${wrong.length} wrong: ${wrong.slice(0, 6).map(c => `${c.cell.name ?? 'air'}@${c.pos} is ${bot.blockAt(c.pos)?.name}${JSON.stringify(bot.blockAt(c.pos)?.getProperties?.())}`).join('; ')})`);
    const door = plan.cells.find(c => c.cell.name === 'oak_door');
    const up = bot.blockAt(door.pos.offset(0, 1, 0));
    const low = bot.blockAt(door.pos);
    check(up?.name === 'oak_door' && up.getProperties().half === 'upper', `door has its top half (${low?.name}${JSON.stringify(low?.getProperties())} / ${up?.name}${JSON.stringify(up?.getProperties())})`);
    check(!!agent.memory_bank.places['test-cottage'], 'place remembered');
    check(notes.some(n => /finished building Test Cottage/.test(n)), 'day log note written');
    // scaffolding cleanup: no dirt left standing next to the build above ground
    let stray = 0;
    const b = plan.box;
    for (let x = b.x0 - 3; x <= b.x1 + 3; x++) for (let z = b.z0 - 3; z <= b.z1 + 3; z++) for (let y = b.y0; y <= b.y1 + 2; y++) {
      if (builder.inBox(new Vec3(x, y, z), b)) continue;
      if (bot.blockAt(new Vec3(x, y, z))?.name === 'dirt') stray++;
    }
    check(stray === 0, `no scaffolding left (${stray} dirt blocks)`);
  }
});

await run('again is a no-op check', async () => {
  const r = await builder.build('Test Cottage');
  console.log('   report:', r);
  check(/finished/.test(r || '') && /0 placed/.test(r || ''), 'rebuild of a finished build only checks it');
});

await run('interrupt and resume', async () => {
  clearInv();
  const small = { ...structuredClone(COTTAGE), id: 'resume-hut', name: 'Resume Hut', created: '2026-11-27T01:00:00Z' };
  store.save(small);
  for (const [k, v] of Object.entries(need)) give(k, v + 4);
  give('dirt', 64);
  await bot.pathfinder.goto(new pf.goals.GoalNear(bot.entity.position.x + 16, ground() + 1, bot.entity.position.z, 1)).catch(() => {});
  if (only === 'interrupt and resume') { store.save(structuredClone(COTTAGE)); }
  setTimeout(() => { bot.interrupt_code = true; }, 15000);
  const r1 = await builder.build('Resume Hut');
  bot.interrupt_code = false;
  const rec1 = store.builds()['resume-hut'];
  check(r1 === null && rec1?.status === 'building', `interrupted build is saved as in progress (${rec1?.status})`);
  const r2 = await builder.build('Resume Hut');
  console.log('   report:', r2);
  const rec2 = store.builds()['resume-hut'];
  check(rec2?.status === 'done' && rec2.origin.x === rec1.origin.x && rec2.origin.z === rec1.origin.z, 'resumed at the same place and finished');
});

await run('designer path and rotation', async () => {
  clearInv();
  for (const [k, v] of Object.entries(need)) give(k, v + 4);
  give('dirt', 64);
  await bot.waitForTicks(10);
  console.log('   inventory:', JSON.stringify(world.getInventoryCounts(bot)));
  const r = await builder.build('a little house');
  console.log('   report:', r);
  const rec = Object.entries(store.builds()).find(([id]) => id.startsWith('mock-a-little-house'));
  check(!!rec && rec[1].status === 'done', `designed, saved and built (${rec?.[1]?.status}, turns ${rec?.[1]?.turns})`);
  check(store.list().some(b => b.name === 'Mock a little house'), 'blueprint saved for reuse');
  check(/blueprints:/i.test(builder.listText()), 'list works');
});

console.log(`\n${failures ? failures + ' FAILED' : 'ALL BUILD TESTS PASSED'} in ${((Date.now() - t0) / 1000).toFixed(0)} s; chat: ${JSON.stringify(chat)}`);
process.exit(failures ? 1 : 0);
