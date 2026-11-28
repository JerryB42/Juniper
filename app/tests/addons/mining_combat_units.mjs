// Unit tests for branch mining, armor, the shield, water landings and bows.
// Run: node tests/addons/mining_combat_units.mjs
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import vec3 from 'vec3';

process.env.JUNIPER_DATA = mkdtempSync(path.join(os.tmpdir(), 'juniper-mine-'));
const { Vec3 } = vec3;
const mcData = createRequire(import.meta.url)('minecraft-data')('1.21.6');
const Mi = await import('../../src/juniper/addons/mining.js');
const C = await import('../../src/juniper/addons/combat.js');

let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('ok -', name); };
const wait = ms => new Promise(r => setTimeout(r, ms));

// A stone world: solid below `surface`, air above, with blocks you set.
function world(surface = 64) {
    const blocks = new Map();
    const k = (x, y, z) => `${Math.floor(x)},${Math.floor(y)},${Math.floor(z)}`;
    const nameOf = (x, y, z) => blocks.get(k(x, y, z)) ?? (y < -63 ? 'bedrock' : y < surface ? (y < 0 ? 'deepslate' : 'stone') : 'air');
    const blockAt = p => { const name = nameOf(p.x, p.y, p.z); return { name, position: new Vec3(Math.floor(p.x), Math.floor(p.y), Math.floor(p.z)), boundingBox: ['air', 'cave_air', 'water', 'lava', 'torch'].includes(name) ? 'empty' : 'block' }; };
    return { blocks, blockAt, set: (x, y, z, name) => blocks.set(k(x, y, z), name), name: nameOf };
}
function miner(w, inv, at = new Vec3(0.5, 64, 0.5)) {
    const bot = new EventEmitter();
    bot.registry = mcData;
    bot.entity = { position: at.clone(), velocity: new Vec3(0, 0, 0), onGround: true };
    bot.game = { dimension: 'minecraft:overworld' };
    bot.health = 20; bot.food = 20;
    bot.blockAt = w.blockAt;
    bot.entities = {};
    bot.inventory = { list: inv, items() { return this.list.filter(i => i.count > 0); }, emptySlotCount() { return 30; }, slots: [] };
    const add = (name, c = 1) => { const it = bot.inventory.list.find(i => i.name === name); if (it) it.count += c; else bot.inventory.list.push({ name, count: c }); };
    const take = name => { const it = bot.inventory.list.find(i => i.name === name && i.count > 0); if (!it) return false; it.count--; return true; };
    const drops = { deepslate: 'cobbled_deepslate', stone: 'cobblestone', deepslate_diamond_ore: 'diamond', diamond_ore: 'diamond', deepslate_iron_ore: 'raw_iron', iron_ore: 'raw_iron', coal_ore: 'coal', deepslate_coal_ore: 'coal' };
    const skills = {
        dug: [], placed: [], moves: [],
        breakBlockAt: async (_b, x, y, z) => { const nm = w.name(x, y, z); skills.dug.push([x, y, z, nm]); w.set(x, y, z, 'air'); if (drops[nm]) add(drops[nm]); return true; },
        placeBlock: async (_b, name, x, y, z) => { if (!take(name)) return false; w.set(x, y, z, name); skills.placed.push([name, x, y, z]); return true; },
        goToPosition: async (_b, x, y, z) => {
            const f = new Vec3(Math.floor(x), Math.floor(y), Math.floor(z));
            // refuse to walk into stone or onto air
            if (!['air', 'torch'].includes(w.name(f.x, f.y, f.z)) || !['air', 'torch'].includes(w.name(f.x, f.y + 1, f.z))) return false;
            bot.entity.position = new Vec3(x, y, z); skills.moves.push([f.x, f.y, f.z]); return true;
        },
    };
    return { bot, skills, agent: { bot, actions: { runAction: async (l, fn) => { await fn(); return {}; } } } };
}
const tmp = () => mkdtempSync(path.join(os.tmpdir(), 'jm-'));

// ---------------------------------------------------------------- mining
await t('lava next to a block means don\'t dig it', async () => {
    const w = world();
    const { bot } = miner(w, []);
    w.set(5, 60, 0, 'lava');
    assert.equal(Mi.danger(bot, new Vec3(4, 60, 0)), 'lava');
    assert.equal(Mi.danger(bot, new Vec3(3, 60, 0)), null);
    w.set(3, 61, 0, 'water');
    assert.equal(Mi.danger(bot, new Vec3(3, 60, 0)), 'water');
});

await t('stairs down: one forward, one down, never straight down, torches on the way', async () => {
    const w = world();
    const { bot, skills, agent } = miner(w, [{ name: 'iron_pickaxe', count: 1 }, { name: 'torch', count: 10 }]);
    const m = new Mi.Miner(agent, skills, { cfg: { torchEvery: 4 } });
    const r = await m.stairsDown(Mi.DIRS.east, 56);
    assert.equal(r.bottom.y, 56);
    assert.equal(bot.entity.position.floored().x, 8, '8 steps east for 8 down');
    for (const [x, y] of skills.moves) assert.equal(64 - y, x, 'each step is one forward and one down');
    const under = skills.dug.filter(([x, , z]) => x === 0 && z === 0);
    assert.equal(under.length, 0, 'never dug where he stood');
    assert.ok(skills.placed.filter(p => p[0] === 'torch').length >= 2);
});

await t('a tunnel at diamond level takes the ores in its walls', async () => {
    const w = world();
    const { bot, skills, agent } = miner(w, [{ name: 'iron_pickaxe', count: 1 }, { name: 'torch', count: 10 }], new Vec3(0.5, -53, 0.5));
    w.set(0, -53, 0, 'air'); w.set(0, -52, 0, 'air');
    w.set(3, -52, 1, 'deepslate_diamond_ore'); w.set(3, -52, 2, 'deepslate_diamond_ore'); // a vein going into the wall
    w.set(5, -54, 0, 'deepslate_iron_ore'); // in the floor
    const m = new Mi.Miner(agent, skills);
    const went = await m.tunnel(Mi.DIRS.east, 8);
    assert.equal(went, 8);
    assert.deepEqual(m.found, { diamond: 2, iron: 1 });
    assert.equal(w.name(5, -54, 0) === 'air' ? 'hole' : 'filled', 'filled', 'the hole from the floor ore was patched');
    assert.match(m.summary(), /^2 diamond, 1 iron$/);
});

await t('lava ahead: he stops and leaves it sealed', async () => {
    const w = world();
    const { bot, skills, agent } = miner(w, [{ name: 'iron_pickaxe', count: 1 }, { name: 'torch', count: 10 }], new Vec3(0.5, -53, 0.5));
    w.set(0, -53, 0, 'air'); w.set(0, -52, 0, 'air');
    w.set(6, -53, 0, 'lava');
    const m = new Mi.Miner(agent, skills);
    const went = await m.tunnel(Mi.DIRS.east, 10);
    assert.equal(m.stopWhy, 'lava');
    assert.equal(went, 4, 'stops before the block touching the lava');
    assert.equal(w.name(5, -53, 0), 'deepslate', 'the block next to the lava is still there');
});

await t('a cave drop under the next step gets a block, or he stops', async () => {
    const w = world();
    const { bot, skills, agent } = miner(w, [{ name: 'iron_pickaxe', count: 1 }, { name: 'torch', count: 10 }], new Vec3(0.5, -53, 0.5));
    w.set(0, -53, 0, 'air'); w.set(0, -52, 0, 'air');
    for (let y = -60; y <= -54; y++) w.set(2, y, 0, 'cave_air');
    const m = new Mi.Miner(agent, skills);
    await m.tunnel(Mi.DIRS.east, 1); // collects cobbled deepslate
    await m.tunnel(Mi.DIRS.east, 3);
    assert.ok(skills.placed.some(p => p[0] === 'cobbled_deepslate' && p[1] === 2 && p[2] === -54), 'patched the hole');
    assert.equal(bot.entity.position.floored().x, 4);
    const w2 = world();
    const b2 = miner(w2, [{ name: 'iron_pickaxe', count: 1 }, { name: 'torch', count: 10 }], new Vec3(0.5, -53, 0.5));
    w2.set(0, -53, 0, 'air'); w2.set(0, -52, 0, 'air'); w2.set(1, -53, 0, 'air'); w2.set(1, -52, 0, 'air'); w2.set(1, -54, 0, 'cave_air');
    const m2 = new Mi.Miner(b2.agent, b2.skills);
    await m2.tunnel(Mi.DIRS.east, 3);
    assert.equal(m2.stopWhy, 'hole', 'nothing to patch it with');
    assert.equal(b2.bot.entity.position.floored().x, 0);
});

await t('he stops when hurt, hungry or out of torches', async () => {
    const w = world();
    const { bot, skills, agent } = miner(w, [{ name: 'iron_pickaxe', count: 1 }, { name: 'torch', count: 1 }], new Vec3(0.5, -53, 0.5));
    w.set(0, -53, 0, 'air'); w.set(0, -52, 0, 'air');
    const m = new Mi.Miner(agent, skills, { cfg: { torchEvery: 2 } });
    await m.tunnel(Mi.DIRS.east, 10);
    assert.equal(m.stopWhy, 'no torches');
    bot.health = 6;
    assert.equal(new Mi.Miner(agent, skills).worry(), 'hurt');
    bot.health = 20; bot.food = 4;
    assert.equal(new Mi.Miner(agent, skills).worry(), 'hungry');
});

await t('protected ground near home is not dug', async () => {
    const w = world();
    const { skills, agent } = miner(w, [{ name: 'iron_pickaxe', count: 1 }, { name: 'torch', count: 10 }], new Vec3(0.5, -53, 0.5));
    w.set(0, -53, 0, 'air'); w.set(0, -52, 0, 'air');
    const m = new Mi.Miner(agent, skills, { isProtected: p => p.x >= 3 });
    await m.tunnel(Mi.DIRS.east, 6);
    assert.equal(m.stopWhy, 'protected');
    assert.ok(skills.dug.every(([x]) => x < 3));
});

await t('the whole branch mine: down, along, branches, back to the stairs, remembered', async () => {
    const w = world();
    const { bot, skills, agent } = miner(w, [{ name: 'iron_pickaxe', count: 1 }, { name: 'torch', count: 20 }]);
    w.set(0, 64, 0, 'air');
    const book = new Mi.MineBook(tmp());
    const r = await Mi.branchMine(agent, skills, book, { length: 8, cfg: { mineY: -45, branchEvery: 4, branchLength: 4 } });
    assert.match(r, /^You branch mined at y -45: \d+ blocks dug/);
    assert.match(r, /Your stairs back up start at 0, 64, 0\./);
    assert.equal(bot.entity.position.floored().y, -45);
    const bottom = book.mines[0].bottom;
    assert.deepEqual(bot.entity.position.floored(), new Vec3(bottom.x, bottom.y, bottom.z), 'ends at the foot of the stairs');
    assert.equal(book.mines.length, 1);
    assert.match(book.promptLine(bot.entity.position, 'overworld'), /stairs start at 0, 64, 0 and go down to y -45/);
    // branches went both ways, across the main tunnel
    const floor = skills.dug.filter(([, y]) => y === bottom.y);
    const along = floor.filter(([x]) => x === bottom.x).length, across = floor.filter(([x]) => x !== bottom.x);
    assert.ok(along >= 8, 'the main tunnel');
    assert.ok(across.some(([x]) => x > bottom.x) && across.some(([x]) => x < bottom.x), 'branches on both sides');
    assert.equal(new Set(across.map(([, , z]) => z)).size, 2, 'two branch points, every 4 blocks');
    assert.match(await Mi.leaveMine(agent, { goToPosition: async (_b, x, y, z) => { bot.entity.position = new Vec3(x, y, z); return true; } }, book), /climbed back up/);
});

await t('branch mining: clear answers before going', async () => {
    const w = world();
    const { agent, skills, bot } = miner(w, [{ name: 'torch', count: 20 }]);
    assert.match(await Mi.branchMine(agent, skills, null, {}), /need a pickaxe/);
    bot.inventory.list.push({ name: 'stone_pickaxe', count: 1 });
    bot.inventory.list[0].count = 2;
    assert.match(await Mi.branchMine(agent, skills, null, {}), /at least 6 torches/);
    bot.game.dimension = 'minecraft:the_nether';
    assert.match(await Mi.branchMine(agent, skills, null, {}), /overworld/);
    const cmds = Mi.miningCommands({ getBook: () => null, getSkills: () => skills, isProtectedPos: () => false });
    assert.deepEqual(cmds.map(c => c.name), ['!branchMine', '!mineAncientDebris', '!leaveMine']);
});

// ---------------------------------------------------------------- armor
await t('best armor: better material, enchantments, a shield in the off hand', async () => {
    const bot = { inventory: { slots: [], items: () => items }, game: { dimension: 'overworld' } };
    let items = [{ name: 'iron_chestplate' }, { name: 'leather_helmet' }, { name: 'diamond_boots' }, { name: 'shield' },
        { name: 'iron_helmet', componentMap: new Map([['enchantments', { data: { enchantments: [{ id: 0, level: 3 }] } }]]) }];
    bot.inventory.slots[C.ARMOR_SLOTS.head] = { name: 'iron_helmet' };
    bot.inventory.slots[C.ARMOR_SLOTS.feet] = { name: 'golden_boots' };
    const plan = C.gearPlan(bot);
    assert.deepEqual(plan.map(p => [p.where, p.item.name]), [['head', 'iron_helmet'], ['torso', 'iron_chestplate'], ['feet', 'diamond_boots'], ['off-hand', 'shield']]);
    assert.ok(plan[0].item.componentMap, 'the enchanted helmet beats the plain one');
    assert.equal(C.slotFor('elytra'), null);
    assert.equal(C.slotFor('turtle_helmet'), 'head');
    // in the Nether one gold piece stays on even if iron is better
    const nb = { inventory: { slots: [], items: () => [{ name: 'iron_boots' }, { name: 'golden_boots' }, { name: 'iron_chestplate' }] }, game: { dimension: 'minecraft:the_nether' } };
    const np = C.gearPlan(nb, { nether: true });
    assert.ok(np.some(p => p.item.name === 'golden_boots'));
    assert.ok(np.some(p => p.item.name === 'iron_chestplate'));
});

// ---------------------------------------------------------------- shield
await t('the shield goes up for arrows coming at him and hissing creepers, not for others', async () => {
    const me = new Vec3(0, 64, 0);
    const keys = mcData.entitiesByName.creeper.metadataKeys;
    const bot = { entity: { position: me }, registry: mcData, entities: {} };
    bot.entities[1] = { name: 'arrow', position: new Vec3(8, 65, 0), velocity: new Vec3(-2, 0, 0) };
    assert.equal(C.threat(bot)?.kind, 'arrow');
    bot.entities[1].velocity = new Vec3(2, 0, 0); // flying away
    assert.equal(C.threat(bot), null);
    bot.entities[1].velocity = new Vec3(0, 0, 0); // stuck in the ground
    assert.equal(C.threat(bot), null);
    const meta = []; meta[keys.indexOf('swell_dir')] = -1;
    bot.entities[2] = { name: 'creeper', position: new Vec3(2, 64, 1), metadata: meta };
    assert.equal(C.threat(bot), null, 'a calm creeper');
    meta[keys.indexOf('swell_dir')] = 1;
    assert.equal(C.threat(bot)?.kind, 'creeper');
    bot.entities[2].position = new Vec3(9, 64, 0);
    assert.equal(C.threat(bot), null, 'too far to matter');
});

await t('the guard raises the shield and lowers it after', async () => {
    const calls = [];
    const bot = { entity: { position: new Vec3(0, 64, 0) }, registry: mcData, entities: {}, inventory: { slots: [] },
        lookAt() { }, activateItem: off => calls.push(['up', off]), deactivateItem: () => calls.push(['down']) };
    bot.inventory.slots[C.OFF_HAND] = { name: 'shield' };
    const agent = { bot };
    const stop = C.installShieldGuard(agent, { everyMs: 10, holdMs: 60 });
    bot.entities[1] = { name: 'arrow', position: new Vec3(6, 65, 0), velocity: new Vec3(-2, 0, 0) };
    await wait(40);
    assert.deepEqual(calls, [['up', true]]);
    assert.equal(agent.juniperShieldUp, true);
    delete bot.entities[1];
    await wait(150);
    stop();
    assert.deepEqual(calls, [['up', true], ['down']]);
});

// ---------------------------------------------------------------- water landing
await t('a long fall: water goes down just before the ground, then back in the bucket', async () => {
    const w = world(50);
    const bot = new EventEmitter();
    bot.entity = { position: new Vec3(0.5, 80, 0.5), velocity: new Vec3(0, -1, 0), onGround: false, isInWater: false };
    bot.game = { dimension: 'minecraft:overworld' };
    bot.blockAt = w.blockAt;
    bot.inventory = { list: [{ name: 'water_bucket', count: 1 }], items() { return this.list.filter(i => i.count > 0); } };
    const did = [];
    bot.equip = async it => { bot.held = it.name; };
    bot.lookAt = async () => { };
    bot.activateItem = () => {
        did.push([bot.held, Math.floor(bot.entity.position.y)]);
        if (bot.held === 'water_bucket') { bot.inventory.list = [{ name: 'bucket', count: 1 }]; w.set(0, 50, 0, 'water'); }
        else { bot.inventory.list = [{ name: 'water_bucket', count: 1 }]; w.set(0, 50, 0, 'air'); }
    };
    bot.findBlock = ({ matching }) => (w.name(0, 50, 0) === 'water' ? { position: new Vec3(0, 50, 0), name: 'water' } : null);
    const stop = C.installWaterLanding({ bot });
    for (let y = 80; y >= 51; y -= 1) {
        bot.entity.position = new Vec3(0.5, y, 0.5);
        bot.emit('physicsTick');
        await wait(2);
        if (did.length) break;
    }
    bot.entity.position = new Vec3(0.5, 50, 0.5); bot.entity.isInWater = true;
    await wait(400);
    stop();
    assert.equal(did[0][0], 'water_bucket');
    assert.ok(did[0][1] <= 53 && did[0][1] >= 51, `poured near the ground (at y ${did[0][1]})`);
    assert.equal(did[1]?.[0], 'bucket', 'picked the water back up');
    assert.equal(bot.inventory.list[0].name, 'water_bucket');
});

await t('no water for short drops, in the Nether, or onto water', async () => {
    const w = world(60);
    const bot = new EventEmitter();
    bot.entity = { position: new Vec3(0.5, 63, 0.5), velocity: new Vec3(0, -0.6, 0), onGround: false };
    bot.game = { dimension: 'overworld' };
    bot.blockAt = w.blockAt;
    bot.inventory = { items: () => [{ name: 'water_bucket', count: 1 }] };
    let used = 0;
    bot.equip = async () => { }; bot.lookAt = async () => { }; bot.activateItem = () => { used++; };
    const stop = C.installWaterLanding({ bot });
    for (let y = 63; y >= 61; y--) { bot.entity.position = new Vec3(0.5, y, 0.5); bot.emit('physicsTick'); await wait(2); }
    stop();
    assert.equal(used, 0);
    const w2 = world(50);
    w2.set(0, 49, 0, 'water');
    assert.equal(C.dropBelow({ entity: { position: new Vec3(0.5, 60, 0.5) }, blockAt: w2.blockAt }).soft, true);
});

// ---------------------------------------------------------------- bows
await t('aiming: a level shot needs a little lift, far shots more', async () => {
    const near = C.aimPitch(10, 0), far = C.aimPitch(40, 0);
    assert.ok(near > 0 && near < 0.1, `near ${near}`);
    assert.ok(far > near, 'farther means higher');
    assert.ok(Math.abs(C.arrowLands(far, 40)) < 0.05, 'lands on target');
    assert.ok(C.aimPitch(15, -8) < C.aimPitch(15, 0), 'aim lower at something below');
    assert.equal(C.aimPitch(400, 0), null, 'out of reach');
});

await t('shooting a skeleton with a bow', async () => {
    const bot = new EventEmitter();
    bot.entity = { position: new Vec3(0, 64, 0) };
    bot.inventory = { items: () => [{ name: 'bow', count: 1 }, { name: 'arrow', count: 5 }] };
    const sk = { id: 7, name: 'skeleton', type: 'hostile', position: new Vec3(12, 64, 0), height: 1.99 };
    bot.entities = { 7: sk, 8: { id: 8, name: 'wolf', type: 'animal', position: new Vec3(3, 64, 0) } };
    const log = [];
    bot.equip = async it => log.push(['equip', it.name]);
    bot.look = async (yaw, pitch) => { log.push(['look', +yaw.toFixed(2), pitch > 0]); };
    bot.activateItem = () => log.push(['draw']);
    bot.deactivateItem = () => { log.push(['loose']); if (log.filter(l => l[0] === 'loose').length === 2) delete bot.entities[7]; };
    const r = await C.shootAt({ bot }, 'skeleton', 3);
    assert.equal(r, 'You shot 2 arrows at the skeleton and it is gone.');
    assert.deepEqual(log[0], ['equip', 'bow']);
    assert.ok(log.some(l => l[0] === 'look' && l[1] === -1.57 && l[2]), 'faces east (+x), aims a little up');
    assert.match(await C.shootAt({ bot }, 'wolf', 1), /don't shoot wolfs|They are friends/);
    bot.inventory.items = () => [{ name: 'bow', count: 1 }];
    assert.match(await C.shootAt({ bot }, 'skeleton', 1), /no arrows/);
});

await t('the commands he gets', async () => {
    assert.deepEqual(C.combatCommands({}).map(c => c.name), ['!shootAt', '!wearBestArmor']);
    assert.match(C.COMBAT_HINT, /!shootAt/);
    assert.match(Mi.MINING_HINT, /!branchMine/);
});

console.log(`\nALL ${n} MINING AND COMBAT TESTS OK`);
