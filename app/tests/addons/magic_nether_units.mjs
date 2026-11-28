// Unit tests for enchanting, anvils, grindstones, brewing and the Nether.
// Run: node tests/addons/magic_nether_units.mjs
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import vec3 from 'vec3';

const data = mkdtempSync(path.join(os.tmpdir(), 'juniper-magic-'));
process.env.JUNIPER_DATA = data;
const { Vec3 } = vec3;
const mcData = createRequire(import.meta.url)('minecraft-data')('1.21.6');
const M = await import('../../src/juniper/addons/magic.js');
const N = await import('../../src/juniper/addons/nether.js');

let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('ok -', name); };
const ench = name => mcData.enchantmentsByName[name].id;
const comp = (type, d) => new Map([[type, { type, data: d }]]);

// ---------------------------------------------------------------- pure parts
await t('which item "pickaxe" means', async () => {
    const items = [{ name: 'stone_pickaxe' }, { name: 'diamond_pickaxe' }, { name: 'iron_sword' }];
    assert.equal(M.pickItem(items, 'pickaxe').name, 'diamond_pickaxe');
    assert.equal(M.pickItem(items, 'Stone Pickaxe').name, 'stone_pickaxe');
    assert.equal(M.pickItem(items, 'pickaxe', i => i.name === 'diamond_pickaxe').name, 'stone_pickaxe');
    assert.equal(M.pickItem(items, 'boots'), null);
});

await t('reading enchantments from 1.21 items and books', async () => {
    const sword = { name: 'iron_sword', componentMap: comp('enchantments', { enchantments: [{ id: ench('sharpness'), level: 2 }] }) };
    assert.deepEqual(M.enchantsOf(sword, mcData), [{ name: 'sharpness', lvl: 2 }]);
    const book = { name: 'enchanted_book', componentMap: comp('stored_enchantments', { enchantments: [{ id: ench('mending'), level: 1 }] }) };
    assert.deepEqual(M.enchantsOf(book, mcData), [{ name: 'mending', lvl: 1 }]);
    assert.deepEqual(M.enchantsOf({ name: 'iron_sword', componentMap: new Map() }, mcData), []);
    assert.deepEqual(M.enchantsOf({ name: 'stick' }), []);
    assert.deepEqual(M.enchantsOf({ name: 'bow', enchants: [{ name: 'power', lvl: 3 }] }), [{ name: 'power', lvl: 3 }]);
});

await t('telling potions apart', async () => {
    const potion = id => ({ name: 'potion', componentMap: comp('potion_contents', { potionId: id, customEffects: [] }) });
    assert.equal(M.potionOf(potion(0)), 'water');
    assert.equal(M.potionOf(potion(M.POTION_IDS.indexOf('awkward'))), 'awkward');
    assert.equal(M.potionOf(potion(M.POTION_IDS.indexOf('night_vision'))), 'night_vision');
    assert.equal(M.potionOf({ name: 'glass_bottle' }), null);
    // the registry order matches the game's
    const reg = mcData.potions || mcData.potionsArray;
    if (Array.isArray(reg)) for (const p of reg) if (M.POTION_IDS[p.id] && p.name) assert.equal(M.POTION_IDS[p.id], p.name, p.name);
});

await t('brewing recipes', async () => {
    assert.deepEqual(M.brewSteps('night vision'), { potion: 'night_vision', steps: ['nether_wart', 'golden_carrot'] });
    assert.deepEqual(M.brewSteps('Potion of Fire Res', 'longer'), { potion: 'fire_resistance', steps: ['nether_wart', 'magma_cream', 'redstone'] });
    assert.deepEqual(M.brewSteps('weakness'), { potion: 'weakness', steps: ['fermented_spider_eye'] });
    assert.deepEqual(M.brewSteps('healing', 'splash').steps, ['nether_wart', 'glistering_melon_slice', 'gunpowder']);
    assert.equal(M.brewSteps('love'), null);
});

await t('the best enchantment he can pay for', async () => {
    const offers = [{ level: 5 }, { level: 12 }, { level: 30 }];
    assert.equal(M.bestOffer(offers, 15, 3).choice, 1);
    assert.equal(M.bestOffer(offers, 40, 3).choice, 2);
    assert.equal(M.bestOffer(offers, 40, 1).choice, 0, 'third offer needs 3 lapis');
    assert.equal(M.bestOffer(offers, 3, 3), null);
    assert.equal(M.bestOffer([{ level: 0 }, { level: 0 }, { level: 0 }], 30, 3), null);
});

// ---------------------------------------------------------------- a pretend world
function world(ground = 64) {
    const blocks = new Map();
    const k = (x, y, z) => `${Math.floor(x)},${Math.floor(y)},${Math.floor(z)}`;
    const blockAt = p => {
        const name = blocks.get(k(p.x, p.y, p.z)) || (p.y < ground ? 'grass_block' : 'air');
        return { name, position: new Vec3(Math.floor(p.x), Math.floor(p.y), Math.floor(p.z)), boundingBox: ['air', 'water', 'lava', 'nether_portal'].includes(name) ? 'empty' : 'block', metadata: 0 };
    };
    return { blocks, blockAt, set: (x, y, z, name) => blocks.set(k(x, y, z), name), get: (x, y, z) => blockAt({ x, y, z }).name };
}
function bot(w, inv) {
    const b = new EventEmitter();
    b.registry = mcData;
    b.entity = { position: new Vec3(0.5, 64, 0.5) };
    b.game = { dimension: 'minecraft:overworld' };
    b.experience = { level: 0 };
    b.blockAt = w.blockAt;
    b.inventory = { list: inv, items() { return this.list.filter(i => i.count > 0); }, slots: [] };
    b.findBlock = ({ matching, maxDistance = 16 }) => {
        for (const [key, name] of w.blocks) {
            const [x, y, z] = key.split(',').map(Number);
            if (matching({ name, metadata: 0 }) && b.entity.position.distanceTo(new Vec3(x, y, z)) <= maxDistance) return w.blockAt({ x, y, z });
        }
        return null;
    };
    b.findBlocks = ({ matching, count = 50 }) => [...w.blocks].filter(([, name]) => matching({ name })).map(([key]) => new Vec3(...key.split(',').map(Number))).slice(0, count);
    b.lookAt = async () => { };
    b.equip = async (it, where) => { b.held = it.name; if (where !== 'hand') b.worn = it.name; };
    return b;
}
const take = (b, name, n = 1) => { const it = b.inventory.list.find(i => i.name === name && i.count >= n); if (!it) return false; it.count -= n; return true; };
const skillsFor = (w, b) => ({
    goToPosition: async (_b, x, y, z) => { b.entity.position = new Vec3(x, y, z); b.onMove?.(); },
    placeBlock: async (_b, name, x, y, z) => { if (!take(b, name)) return false; w.set(x, y, z, name); return true; },
});
// A container window like Mineflayer's: the block's own slots first, then his inventory.
function windowFor(b, own) {
    const win = new EventEmitter();
    win.slots = Array(own).fill(null);
    win.inventoryStart = own;
    const sync = () => {
        win.slots.length = own;
        for (const [i, it] of b.inventory.items().entries()) win.slots[own + i] = it.count > 0 ? { ...it, slot: own + i, type: mcData.itemsByName[it.name]?.id ?? 1, src: it } : null;
        win.inventoryEnd = win.slots.length;
    };
    sync(); win.sync = sync;
    win.close = () => { win.closed = true; };
    const moveIn = (it, to, count) => {
        if (it.src) it.src.count -= count; else take(b, it.name, count);
        it = { ...it }; delete it.src;
        const cur = win.slots[to];
        win.slots[to] = cur ? { ...cur, count: cur.count + count } : { ...it, count, slot: to };
        sync();
    };
    b.transfer = async ({ window, itemType, count, sourceStart, destStart }) => {
        const it = window.slots.slice(sourceStart).find(x => x && x.count > 0 && x.type === itemType);
        moveIn(it, destStart, count);
    };
    b.moveSlotItem = async (from, to) => { const it = win.slots[from]; moveIn(it, to, 1); };
    b.putAway = async s => {
        const it = win.slots[s];
        if (!it) return;
        const have = b.inventory.list.find(i => i.name === it.name && !it.componentMap && !i.componentMap);
        if (have) have.count += it.count; else b.inventory.list.push({ ...it, slot: undefined });
        win.slots[s] = null; sync();
    };
    return win;
}
const agentFor = b => ({ bot: b });

await t('enchanting a pickaxe at the table', async () => {
    const w = world();
    w.set(2, 64, 0, 'enchanting_table');
    const b = bot(w, [{ name: 'iron_pickaxe', count: 1 }, { name: 'lapis_lazuli', count: 5 }]);
    b.experience.level = 14;
    let enchanted = null;
    b.openEnchantmentTable = async () => {
        const win = windowFor(b, 2);
        win.enchantments = [{ level: -1 }, { level: -1 }, { level: -1 }];
        win.putTargetItem = async it => { take(b, it.name); win.slots[0] = { ...it, count: 1, slot: 0 }; win.sync();
            setTimeout(() => { win.enchantments = [{ level: 3, expected: { enchant: ench('efficiency'), level: 1 } }, { level: 9, expected: { enchant: ench('unbreaking'), level: 2 } }, { level: 20, expected: { enchant: ench('fortune'), level: 2 } }]; win.emit('ready'); }, 10); };
        win.enchant = async choice => {
            enchanted = choice;
            b.experience.level -= choice + 1;
            win.slots[1].count -= choice + 1;
            win.slots[0] = { name: 'iron_pickaxe', count: 1, slot: 0, componentMap: comp('enchantments', { enchantments: [{ id: ench('unbreaking'), level: 2 }] }) };
            return win.slots[0];
        };
        return win;
    };
    const r = await M.enchantItem(agentFor(b), skillsFor(w, b), 'pickaxe');
    assert.equal(enchanted, 1, 'level 20 is too dear at level 14, so the middle offer');
    assert.match(r, /enchanted your iron pickaxe \(it cost 2 levels and 2 lapis\): unbreaking II/);
    assert.equal(b.experience.level, 12);
    assert.ok(b.inventory.list.some(i => i.name === 'iron_pickaxe' && i.componentMap), 'the enchanted pickaxe is back in his bag');
    assert.equal(b.inventory.items().find(i => i.name === 'lapis_lazuli' && !i.componentMap).count, 3, 'one lapis from slot 1 back');
});

await t('enchanting: clear answers when he can not', async () => {
    const w = world();
    const b = bot(w, [{ name: 'iron_pickaxe', count: 1 }]);
    assert.match(await M.enchantItem(agentFor(b), skillsFor(w, b), 'pickaxe'), /no enchanting table/);
    w.set(2, 64, 0, 'enchanting_table');
    assert.match(await M.enchantItem(agentFor(b), skillsFor(w, b), 'pickaxe'), /need lapis/);
    b.inventory.list.push({ name: 'lapis_lazuli', count: 3 });
    assert.match(await M.enchantItem(agentFor(b), skillsFor(w, b), 'pickaxe'), /no experience levels/);
    b.experience.level = 5;
    b.inventory.list[0].componentMap = comp('enchantments', { enchantments: [{ id: ench('efficiency'), level: 1 }] });
    assert.match(await M.enchantItem(agentFor(b), skillsFor(w, b), 'pickaxe'), /no unenchanted pickaxe/);
});

await t('the grindstone takes enchantments off', async () => {
    const w = world();
    w.set(1, 64, 1, 'grindstone');
    const sword = { name: 'iron_sword', count: 1, componentMap: comp('enchantments', { enchantments: [{ id: ench('sharpness'), level: 1 }] }) };
    const b = bot(w, [{ name: 'iron_sword', count: 1, componentMap: new Map() }, sword]);
    b.openBlock = async () => {
        const win = windowFor(b, 3);
        const orig = b.moveSlotItem;
        b.moveSlotItem = async (from, to) => { await orig(from, to); win.slots[2] = { name: 'iron_sword', count: 1, slot: 2, componentMap: new Map() }; win.slots[0] = null; };
        return win;
    };
    const r = await M.useGrindstone(agentFor(b), skillsFor(w, b), 'sword');
    assert.match(r, /took the enchantments off your iron sword/);
    assert.equal(b.inventory.items().filter(i => i.name === 'iron_sword').length, 2);
    assert.ok(b.inventory.items().every(i => !M.enchantsOf(i, mcData).length));
});

await t('the anvil: book on a sword, and naming', async () => {
    const w = world();
    w.set(1, 64, 1, 'chipped_anvil');
    const b = bot(w, [{ name: 'iron_sword', count: 1 }, { name: 'enchanted_book', count: 1 }]);
    b.experience.level = 10;
    const calls = [];
    b.openAnvil = async () => ({ slots: [], close() { },
        combine: async (a, c, name) => { calls.push(['combine', a.name, c.name, name]); b.experience.level -= 4; },
        rename: async (a, name) => { if (b.experience.level < 1) throw new Error('Not enough xp to rename'); calls.push(['rename', a.name, name]); b.experience.level -= 1; } });
    assert.match(await M.useAnvil(agentFor(b), skillsFor(w, b), 'sword', 'enchanted book', ''), /combined your iron sword with enchanted book \(4 levels\)/);
    assert.match(await M.useAnvil(agentFor(b), skillsFor(w, b), 'sword', 'none', 'Lantern Light'), /named your iron sword "Lantern Light" \(1 levels\)/);
    assert.deepEqual(calls, [['combine', 'iron_sword', 'enchanted_book', undefined], ['rename', 'iron_sword', 'Lantern Light']]);
    b.experience.level = 0;
    assert.match(await M.useAnvil(agentFor(b), skillsFor(w, b), 'sword', 'none', 'X'), /enough XP/);
    assert.match(await M.useAnvil(agentFor(b), skillsFor(w, b), 'sword', 'none', ''), /second item to combine/);
});

await t('brewing night vision, step by step', async () => {
    const w = world();
    w.set(3, 64, 0, 'brewing_stand');
    const water = () => ({ name: 'potion', count: 1, componentMap: comp('potion_contents', { potionId: 0 }) });
    const b = bot(w, [water(), water(), water(), { name: 'nether_wart', count: 2 }, { name: 'golden_carrot', count: 1 }, { name: 'blaze_powder', count: 1 }]);
    const added = [];
    let win;
    b.openBlock = async () => {
        win = windowFor(b, 5);
        const orig = b.transfer;
        b.transfer = async opts => {
            await orig(opts);
            if (opts.destStart === 3) { added.push(win.slots[3].name); setTimeout(() => { win.slots[3] = null; }, 50); }
        };
        return win;
    };
    const r = await M.brewPotion(agentFor(b), skillsFor(w, b), 'night vision', '');
    assert.equal(r, 'You brewed potions of night vision. Drink one with !consume("potion") when you need it.');
    assert.deepEqual(added, ['nether_wart', 'golden_carrot']);
    assert.equal(win.slots[4]?.name, 'blaze_powder', 'fuel went in');
    assert.equal(b.inventory.items().filter(i => i.name === 'potion').length, 3, 'all three bottles back in his bag');
    assert.ok(win.closed);
});

await t('brewing: missing things are named', async () => {
    const w = world();
    const b = bot(w, [{ name: 'nether_wart', count: 1 }]);
    assert.match(await M.brewPotion(agentFor(b), skillsFor(w, b), 'strength', ''), /still need: blaze powder/);
    assert.match(await M.brewPotion(agentFor(b), skillsFor(w, b), 'love', ''), /don't know a recipe for love/);
    b.inventory.list.push({ name: 'blaze_powder', count: 2 });
    assert.match(await M.brewPotion(agentFor(b), skillsFor(w, b), 'strength', ''), /no brewing stand/);
});

await t('someone else\'s brewing stand is left alone', async () => {
    const w = world();
    w.set(3, 64, 0, 'brewing_stand');
    const b = bot(w, [{ name: 'potion', count: 1, componentMap: comp('potion_contents', { potionId: 0 }) }, { name: 'nether_wart', count: 1 }, { name: 'sugar', count: 1 }]);
    b.openBlock = async () => { const win = windowFor(b, 5); win.slots[0] = { name: 'potion', count: 1, slot: 0 }; return win; };
    assert.match(await M.brewPotion(agentFor(b), skillsFor(w, b), 'swiftness', ''), /left it alone/);
});

// ---------------------------------------------------------------- Nether
await t('portal frame layout', async () => {
    const f = N.frameLayout({ x: 10, y: 64, z: 5 });
    assert.equal(f.obsidian.length, 10);
    assert.equal(f.corners.length, 4);
    assert.equal(f.order.length, 14);
    assert.equal(f.inside.length, 6);
    assert.equal(new Set(f.order.map(p => `${p.x},${p.y}`)).size, 14);
    for (const p of f.order) assert.equal(p.z, 5);
    assert.deepEqual(f.light, { x: 11, y: 64, z: 5 });
});

await t('a flat open spot for the portal, not where he stands and not on protected ground', async () => {
    const w = world();
    const b = bot(w, []);
    const o = N.findPortalSpot(b, { radius: 6 });
    assert.ok(o);
    assert.ok(!(o.z === 0 && 0 >= o.x && 0 <= o.x + 3), 'not standing in it');
    const o2 = N.findPortalSpot(b, { radius: 6, isProtected: p => p.x <= 3 });
    assert.ok(o2.x > 3);
    for (let x = -10; x <= 10; x++) for (let z = -10; z <= 10; z++) w.set(x, 66, z, 'stone');
    assert.equal(N.findPortalSpot(b, { radius: 6 }), null, 'no room under a low roof');
});

async function portalRun(inv) {
    const w = world();
    const b = bot(w, inv);
    const s = skillsFor(w, b);
    b.activateBlock = async blk => {
        if (blk.name !== 'obsidian') return;
        const { x, y, z } = blk.position;
        for (let dy = 1; dy <= 3; dy++) for (const dx of [0, 1]) w.set(x + dx, y + dy, z, 'nether_portal');
    };
    const notes = [];
    const r = await N.buildPortal(agentFor(b), s, { map: { note: (...a) => notes.push(a) } });
    return { w, b, r, notes };
}

await t('building and lighting a portal with cobblestone corners', async () => {
    const { w, b, r, notes } = await portalRun([{ name: 'obsidian', count: 10 }, { name: 'cobblestone', count: 8 }, { name: 'flint_and_steel', count: 1 }]);
    assert.match(r, /built and lit a Nether portal/);
    assert.equal(b.inventory.items().find(i => i.name === 'obsidian'), undefined, 'all 10 obsidian used');
    assert.equal(b.inventory.items().find(i => i.name === 'cobblestone').count, 4);
    const names = [...w.blocks.values()];
    assert.equal(names.filter(x => x === 'obsidian').length, 10);
    assert.equal(names.filter(x => x === 'cobblestone').length, 4);
    assert.equal(names.filter(x => x === 'nether_portal').length, 6);
    assert.equal(notes[0][0], 'nether portal');
    assert.equal(b.held, 'flint_and_steel');
});

await t('a portal from 14 obsidian, and clear answers when short', async () => {
    const { w, r } = await portalRun([{ name: 'obsidian', count: 14 }, { name: 'flint_and_steel', count: 1 }]);
    assert.match(r, /built and lit/);
    assert.equal([...w.blocks.values()].filter(x => x === 'obsidian').length, 14);
    assert.match((await portalRun([{ name: 'obsidian', count: 9 }, { name: 'flint_and_steel', count: 1 }])).r, /needs 10 obsidian and you have 9/);
    assert.match((await portalRun([{ name: 'obsidian', count: 10 }])).r, /flint and steel/);
    assert.match((await portalRun([{ name: 'obsidian', count: 11 }, { name: 'flint_and_steel', count: 1 }])).r, /4 more blocks for the corners/);
});

await t('portal memory: both sides, the way home, and his prompt', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'jn-'));
    const log = new N.NetherLog(dir);
    log.link('minecraft:overworld', { x: 100.4, y: 64, z: 20.9 }, { x: 12.5, y: 70, z: 2.5 });
    log.link('the_nether', { x: 13, y: 70, z: 3 }, { x: 101, y: 64, z: 21 }); // the same pair, back
    assert.equal(log.data.links.length, 1);
    assert.equal(log.data.trips, 1);
    log.link('overworld', { x: 900, y: 70, z: 900 }, { x: 112, y: 40, z: 112 });
    assert.equal(log.data.links.length, 2);
    assert.deepEqual(log.wayHome({ x: 110, y: 40, z: 100 }, 'minecraft:the_nether'), { x: 112, y: 40, z: 112 });
    assert.match(log.promptLine({ x: 12, y: 70, z: 2 }, 'minecraft:the_nether'), /You are in the Nether\. Your portal home is at 13, 70, 3 \(1 blocks away\)/);
    assert.equal(log.promptLine({ x: 0, y: 64, z: 0 }, 'overworld'), 'You have been to the Nether 2 times.');
    assert.equal(new N.NetherLog(dir).data.links.length, 2, 'saved to nether.json');
    assert.ok(JSON.parse(readFileSync(path.join(dir, 'nether.json'), 'utf8')).links[0].at);
});

await t('going through: gold on first, and the trip is remembered', async () => {
    const w = world();
    for (let dy = 0; dy < 3; dy++) w.set(5, 64 + dy, 0, 'nether_portal');
    const b = bot(w, [{ name: 'golden_boots', count: 1 }]);
    b.inventory.slots = [];
    b.equip = async (it, where) => { if (where === 'feet') b.inventory.slots[8] = it; };
    const s = skillsFor(w, b);
    b.onMove = () => {
        if (w.get(b.entity.position.x, b.entity.position.y, b.entity.position.z) === 'nether_portal' && b.game.dimension.includes('overworld')) setTimeout(() => {
            b.game.dimension = 'minecraft:the_nether'; b.entity.position = new Vec3(0.5, 70, 0.5); b.emit('spawn');
        }, 30);
    };
    const log = new N.NetherLog(mkdtempSync(path.join(os.tmpdir(), 'jn-')));
    const r = await N.enterPortal(agentFor(b), s, log);
    assert.match(r, /You are in the Nether!/);
    assert.match(r, /gold keeps the piglins calm/);
    assert.ok(N.wearsGold(b));
    assert.deepEqual(log.data.links[0].overworld, { x: 5, y: 64, z: 0 });
    assert.deepEqual(log.data.links[0].nether, { x: 0, y: 70, z: 0 });
    assert.match(await N.goHomeThroughPortal(agentFor({ ...b, game: { dimension: 'overworld' } }), s, log), /not in the Nether/);
});

await t('piglins: no gold, no trade', async () => {
    const w = world();
    const b = bot(w, []);
    b.entities = {};
    assert.match(await N.barter(agentFor(b), skillsFor(w, b), 3), /have none/);
    b.inventory.list.push({ name: 'gold_ingot', count: 3 });
    assert.match(await N.barter(agentFor(b), skillsFor(w, b), 3), /Put on a gold armor piece/);
});

await t('the commands he gets', async () => {
    const names = M.magicCommands({ getSkills: () => ({}) }).map(c => c.name);
    assert.deepEqual(names, ['!enchantItem', '!useAnvil', '!useGrindstone', '!brewPotion']);
    const nn = N.netherCommands({ getLog: () => null, getSkills: () => ({}), getMap: () => null, isProtectedPos: () => false }).map(c => c.name);
    assert.deepEqual(nn, ['!buildNetherPortal', '!lightPortal', '!enterPortal', '!goHomeThroughPortal', '!barterWithPiglins']);
    assert.match(M.MAGIC_HINT, /!enchantItem/);
    assert.match(N.NETHER_HINT, /never sleep/);
});

console.log(`\nALL ${n} ENCHANTING, BREWING AND NETHER TESTS OK`);
