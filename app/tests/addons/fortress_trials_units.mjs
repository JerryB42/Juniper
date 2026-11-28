// Unit tests for fortresses, blazes, wart, netherite, smithing, ancient
// debris mining and trial chambers. Run: node tests/addons/fortress_trials_units.mjs
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import vec3 from 'vec3';

process.env.JUNIPER_DATA = mkdtempSync(path.join(os.tmpdir(), 'juniper-fort-'));
const { Vec3 } = vec3;
const mcData = createRequire(import.meta.url)('minecraft-data')('1.21.6');
const F = await import('../../src/juniper/addons/fortress.js');
const T = await import('../../src/juniper/addons/trials.js');
const Mi = await import('../../src/juniper/addons/mining.js');

let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('ok -', name); };

// A small fake world and bot.
function fake({ dim = 'minecraft:the_nether', inv = [], at = new Vec3(0, 64, 0), blocks = {}, ground = 'netherrack', groundY = 63 } = {}) {
    const map = new Map(Object.entries(blocks));
    const nameAt = p => map.get(`${Math.floor(p.x)},${Math.floor(p.y)},${Math.floor(p.z)}`) ?? (Math.floor(p.y) <= groundY ? ground : 'air');
    const props = new Map();
    const blockAt = p => {
        const pos = new Vec3(Math.floor(p.x), Math.floor(p.y), Math.floor(p.z));
        const k = `${pos.x},${pos.y},${pos.z}`;
        return { name: nameAt(pos), position: pos, getProperties: () => props.get(k) || {}, metadata: (props.get(k) || {}).age ?? 0 };
    };
    const bot = {
        registry: mcData, game: { dimension: dim }, health: 20, food: 20,
        entity: { position: at.clone() }, entities: {},
        inventory: { list: inv.map(i => ({ ...i })), items() { return this.list.filter(i => i.count > 0); }, emptySlotCount: () => 20, slots: [] },
        blockAt,
        findBlock({ matching, maxDistance = 64 }) { return this.findBlocks({ matching, maxDistance, count: 1 }).map(blockAt)[0] || null; },
        findBlocks({ matching, maxDistance = 64, count = 1 }) {
            const out = [];
            for (const k of map.keys()) {
                const [x, y, z] = k.split(',').map(Number);
                const b = blockAt(new Vec3(x, y, z));
                if (matching(b) && b.position.distanceTo(this.entity.position) <= maxDistance) out.push(b.position);
            }
            return out.sort((a, b) => a.distanceTo(this.entity.position) - b.distanceTo(this.entity.position)).slice(0, count);
        },
        equip: async () => { },
        pathfinder: { goto: async goal => { bot.entity.position = new Vec3(goal.x, bot.entity.position.y, goal.z); }, stop() { } },
        pvp: { target: null, attack(e) { this.target = e; }, stop() { this.target = null; } },
    };
    const add = (name, c = 1) => { const it = bot.inventory.list.find(i => i.name === name); if (it) it.count += c; else bot.inventory.list.push({ name, count: c, type: mcData.itemsByName[name]?.id }); };
    const take = (name, c = 1) => { const it = bot.inventory.list.find(i => i.name === name); if (!it || it.count < c) return false; it.count -= c; return true; };
    const skills = {
        goToPosition: async (_b, x, y, z) => { bot.entity.position = new Vec3(x, y, z); return true; },
        pickupNearbyItems: async () => { },
        breakBlockAt: async (_b, x, y, z) => { const k = `${x},${y},${z}`; const nm = map.get(k); map.set(k, 'air'); if (nm === 'nether_wart') add('nether_wart', (props.get(k)?.age ?? 0) >= 3 ? 3 : 1); return true; },
        placeBlock: async (_b, name, x, y, z) => { if (!take(name)) return false; map.set(`${x},${y},${z}`, name); props.set(`${x},${y},${z}`, { age: 0 }); return true; },
        craftRecipe: async (_b, name, num = 1) => {
            if (name === 'netherite_ingot') { if (!take('netherite_scrap', 4 * num) || !take('gold_ingot', 4 * num)) return false; add('netherite_ingot', num); return true; }
            if (name.endsWith('_smithing_template')) { if (!take('diamond', 7)) return false; add(name, 2); return true; }
            return false;
        },
    };
    return { bot, skills, map, props, add, take, agent: { bot } };
}

// ---------------------------------------------------------------- finding a fortress
await t('walking: away from lava, toward nether bricks', async () => {
    const blocks = {};
    for (let i = 2; i <= 12; i++) blocks[`${i},63,0`] = 'lava';         // east is a lava lake
    for (let i = 2; i <= 12; i++) blocks[`0,64,${i}`] = 'nether_bricks'; // south has bricks
    const { bot } = fake({ blocks });
    const w = F.walkDirection(bot);
    assert.equal(w.name, 'south');
    const { bot: b2 } = fake({ blocks: Object.fromEntries(Object.entries(blocks).filter(([k]) => !k.startsWith('0,64'))) });
    assert.notEqual(F.walkDirection(b2).name, 'east');
});

await t('findFortress: only in the Nether, uses one he remembers, or walks until he sees bricks', async () => {
    const a = fake({ dim: 'minecraft:overworld' });
    assert.match(await F.findFortress(a.agent, a.skills, null), /only in the Nether/);
    const b = fake();
    const map = { nearest: (_p, dim, _n, f) => [{ kind: 'nether fortress', x: 200, y: 70, z: -40, dimension: 'the_nether' }].filter(f) };
    assert.match(await F.findFortress(b.agent, b.skills, map), /fortress you remember.*200, 70, -40/);
    assert.equal(Math.round(b.bot.entity.position.x), 200);
    const c = fake({ blocks: { '0,66,-150': 'nether_bricks' } }); // the way he walks when nothing is in the way
    const noted = [];
    const map2 = { nearest: () => [], note: (kind, pos) => noted.push([kind, pos.x]), save() { } };
    const r = await F.findFortress(c.agent, c.skills, map2, { cfg: { hop: 48, hops: 6 } });
    assert.match(r, /found a nether fortress after walking \d+ blocks/);
    assert.deepEqual(noted[0], ['nether fortress', 0]);
    const d = fake();
    assert.match(await F.findFortress(d.agent, d.skills, { nearest: () => [] }, { cfg: { hops: 2 } }), /saw no fortress yet/);
});

// ---------------------------------------------------------------- fights
function mob(bot, id, name, pos, { dies = true, drops = [] } = {}) {
    const e = { id, name, position: pos, health: 20 };
    bot.entities[id] = e;
    return Object.assign(e, { dies, drops });
}
function killer(f) {
    // pvp.attack: the target dies a moment later and drops its loot
    f.bot.pvp.attack = e => { setTimeout(() => { if (!e.dies) return; delete f.bot.entities[e.id]; for (const d of e.drops) f.add(d); }, 20); };
}

await t('blaze rods: fights blazes until he has enough, then stops', async () => {
    const f = fake({ inv: [{ name: 'iron_sword', count: 1 }] });
    killer(f);
    for (let i = 1; i <= 5; i++) mob(f.bot, i, 'blaze', new Vec3(i, 64, 2), { drops: i % 2 ? ['blaze_rod'] : [] });
    mob(f.bot, 99, 'piglin', new Vec3(1, 64, 1));
    const r = await F.getBlazeRods(f.agent, f.skills, 2, { cfg: { fightSeconds: 2 } });
    assert.match(r, /^You beat 3 blazes and got 2 blaze rods\.$/);
    assert.ok(f.bot.entities[99], 'the piglin was left alone');
    assert.ok(f.bot.entities[4] && f.bot.entities[5], 'stopped once he had two rods');
});

await t('a fight stops when he gets hurt', async () => {
    const f = fake();
    f.bot.pvp.attack = () => { f.bot.health = 6; };
    mob(f.bot, 1, 'wither_skeleton', new Vec3(2, 64, 0), { dies: false });
    const r = await F.huntWitherSkeletons(f.agent, f.skills, 1, { cfg: { fightSeconds: 2 } });
    assert.match(r, /got hurt, so you backed off/);
    const r2 = await F.fightMobs(f.agent, f.skills, ['blaze'], 3, { waitForSpawn: 0 });
    assert.equal(r2.why, 'hurt');
});

await t('a blaze far away gets arrows when he has a bow', async () => {
    const f = fake({ inv: [{ name: 'bow', count: 1 }, { name: 'arrow', count: 8 }] });
    let shots = 0;
    const b = mob(f.bot, 1, 'blaze', new Vec3(14, 66, 0));
    const r = await F.fightMobs(f.agent, f.skills, ['blaze'], 1, { shoot: async () => { shots++; delete f.bot.entities[b.id]; }, waitForSpawn: 0 });
    assert.equal(shots, 1); assert.equal(r.kills, 1);
    assert.match(await F.getBlazeRods(fake().agent, fake().skills, 1, { waitForSpawn: 0 }), /found no blazes/);
});

await t('no fighting outside the Nether for fortress mobs', async () => {
    const f = fake({ dim: 'minecraft:overworld' });
    assert.match(await F.getBlazeRods(f.agent, f.skills, 1), /Go to the Nether first/);
});

// ---------------------------------------------------------------- nether wart
await t('nether wart: picks the ripe ones, plants back on soul sand, leaves young ones', async () => {
    const f = fake({ blocks: { '2,64,0': 'nether_wart', '2,63,0': 'soul_sand', '3,64,0': 'nether_wart', '3,63,0': 'soul_sand' } });
    f.props.set('2,64,0', { age: 3 }); f.props.set('3,64,0', { age: 1 });
    const r = await F.harvestWart(f.agent, f.skills);
    assert.match(r, /picked 1 ripe nether wart and got 3, and planted 1 back/);
    assert.equal(f.map.get('2,64,0'), 'nether_wart');
    assert.equal(f.map.get('3,64,0'), 'nether_wart', 'the young one is untouched');
    const g = fake({ blocks: { '2,64,0': 'nether_wart' } });
    assert.match(await F.harvestWart(g.agent, g.skills), /still growing/);
    assert.match(await F.harvestWart(fake().agent, fake().skills), /no nether wart near you/);
});

// ---------------------------------------------------------------- netherite
function furnaceAt(f, name = 'furnace') {
    f.map.set('1,64,0', name);
    const state = { input: null, fuel: null, output: null };
    f.bot.openFurnace = async () => ({
        putFuel: async (_id, _m, c) => { f.take('coal', c); state.fuel = c; },
        putInput: async (_id, _m, c) => { f.take('ancient_debris', c); state.input = c; setTimeout(() => { state.output = c; state.input = null; }, 30); },
        inputItem: () => state.input ? { count: state.input } : null,
        outputItem: () => state.output ? { count: state.output } : null,
        takeOutput: async () => { f.add('netherite_scrap', state.output); state.output = null; },
        takeInput: async () => { },
        close() { },
    });
    return state;
}

await t('netherite ingots: smelts debris into scrap, then crafts with gold', async () => {
    const f = fake({ inv: [{ name: 'ancient_debris', count: 4 }, { name: 'gold_ingot', count: 4 }, { name: 'coal', count: 2 }] });
    furnaceAt(f);
    const r = await F.makeNetherite(f.agent, f.skills, 1);
    assert.match(r, /smelted 4 ancient debris into netherite scrap\. You made 1 netherite ingot!/);
    assert.equal(f.bot.inventory.items().find(i => i.name === 'netherite_ingot').count, 1);
    const g = fake({ inv: [{ name: 'netherite_scrap', count: 4 }, { name: 'gold_ingot', count: 1 }] });
    assert.match(await F.makeNetherite(g.agent, g.skills, 1), /need 4 gold ingots/);
    const h = fake({ inv: [{ name: 'ancient_debris', count: 1 }] });
    assert.match(await F.makeNetherite(h.agent, h.skills, 1), /dig for more debris first/);
    const k = fake({ inv: [{ name: 'ancient_debris', count: 4 }, { name: 'gold_ingot', count: 4 }] });
    furnaceAt(k);
    assert.match(await F.makeNetherite(k.agent, k.skills, 1), /You need fuel/);
});

function smithingAt(f) {
    f.map.set('1,64,1', 'smithing_table');
    const slots = new Array(40).fill(null);
    let k = 4;
    for (const it of f.bot.inventory.list) slots[k++] = it;
    const win = { slots, inventoryStart: 4, inventoryEnd: 40, close() { } };
    f.bot.openBlock = async () => win;
    f.bot.transfer = async ({ itemType, count, destStart }) => {
        const src = slots.slice(4).find(i => i && i.type === itemType && i.count > 0);
        src.count -= count;
        slots[destStart] = { name: src.name, count };
        const [tpl, base, add] = slots;
        if (tpl && base && add) {
            if (tpl.name === 'netherite_upgrade_smithing_template' && base.name.startsWith('diamond_') && add.name === 'netherite_ingot') slots[3] = { name: base.name.replace('diamond_', 'netherite_'), count: 1 };
            if (tpl.name.endsWith('_armor_trim_smithing_template')) slots[3] = { name: base.name, count: 1, trimmed: true };
        }
    };
    f.bot.putAway = async s => {
        const it = slots[s]; slots[s] = null;
        if (s === 3) { slots[0] = slots[1] = slots[2] = null; f.add(it.name, 1); return; } // the recipe used them up
        f.add(it.name, it.count);
    };
    return win;
}

await t('smithing: a diamond pickaxe becomes netherite', async () => {
    const f = fake({ inv: ['diamond_pickaxe', 'netherite_upgrade_smithing_template', 'netherite_ingot'].map(n => ({ name: n, count: 1, type: mcData.itemsByName[n].id })) });
    smithingAt(f);
    const r = await F.upgradeToNetherite(f.agent, f.skills, 'diamond pickaxe');
    assert.match(r, /is now a netherite pickaxe/);
    assert.ok(f.bot.inventory.items().some(i => i.name === 'netherite_pickaxe'));
    assert.ok(!f.bot.inventory.items().some(i => i.name === 'netherite_ingot'));
    const g = fake({ inv: [{ name: 'diamond_sword', count: 1 }, { name: 'netherite_ingot', count: 1 }] });
    assert.match(await F.upgradeToNetherite(g.agent, g.skills, 'sword'), /upgrade smithing template.*bastion/);
    assert.match(await F.upgradeToNetherite(g.agent, g.skills, 'boat'), /Say which diamond item/);
    assert.match(await F.upgradeToNetherite(g.agent, g.skills, 'chestplate'), /don't have a diamond chestplate/);
});

await t('armor trims and copying a template', async () => {
    const f = fake({ inv: ['iron_chestplate', 'coast_armor_trim_smithing_template', 'gold_ingot'].map(n => ({ name: n, count: 1, type: mcData.itemsByName[n].id })) });
    smithingAt(f);
    assert.match(await F.trimArmor(f.agent, f.skills, 'chestplate', '', 'gold'), /trimmed your iron chestplate with the coast pattern in gold/);
    const g = fake({ inv: [{ name: 'iron_boots', count: 1 }] });
    assert.match(await F.trimArmor(g.agent, g.skills, 'boots', '', ''), /no armor trim templates/);
    const h = fake({ inv: [{ name: 'netherite_upgrade_smithing_template', count: 1 }, { name: 'diamond', count: 7 }, { name: 'netherrack', count: 1 }] });
    assert.match(await F.copyTemplate(h.agent, h.skills), /Now you have 3/);
});

// ---------------------------------------------------------------- ancient debris mining
await t('pickaxe tiers: iron skips ancient debris without stopping, diamond takes it', async () => {
    const f = fake({ inv: [{ name: 'iron_pickaxe', count: 1 }] });
    assert.equal(Mi.canHarvest(f.bot, 'ancient_debris'), false);
    assert.equal(Mi.canHarvest(f.bot, 'deepslate_diamond_ore'), true);
    assert.equal(Mi.canHarvest(f.bot, 'nether_quartz_ore'), true);
    const g = fake({ inv: [{ name: 'stone_pickaxe', count: 1 }] });
    assert.equal(Mi.canHarvest(g.bot, 'diamond_ore'), false);
    assert.equal(Mi.canHarvest(g.bot, 'iron_ore'), true);
    const h = fake({ inv: [{ name: 'diamond_pickaxe', count: 1 }] });
    assert.equal(Mi.canHarvest(h.bot, 'ancient_debris'), true);
    assert.equal(Mi.oreKind('deepslate_redstone_ore'), 'redstone');
});

await t('debris mining: Nether only, diamond pickaxe, not too deep', async () => {
    const o = fake({ dim: 'minecraft:overworld', inv: [{ name: 'diamond_pickaxe', count: 1 }] });
    assert.match(await Mi.branchMine(o.agent, o.skills, null, { nether: true }), /only in the Nether/);
    const a = fake({ inv: [{ name: 'iron_pickaxe', count: 1 }] });
    assert.match(await Mi.branchMine(a.agent, a.skills, null, { nether: true }), /needs a diamond pickaxe/);
    const b = fake({ inv: [{ name: 'diamond_pickaxe', count: 1 }], at: new Vec3(0, 5, 0) });
    assert.match(await Mi.branchMine(b.agent, b.skills, null, { nether: true }), /below where ancient debris is/);
    const c = fake({ inv: [{ name: 'diamond_pickaxe', count: 1 }] });
    assert.match(await Mi.branchMine(c.agent, c.skills, null, {}), /!mineAncientDebris/);
});

// ---------------------------------------------------------------- trial chambers
function vaultsAt(f, list) {
    for (const [k, ominous] of list) { f.map.set(k, 'vault'); f.props.set(k, { ominous: String(ominous) }); }
    const opened = new Set();
    f.bot.activateBlock = async b => {
        const k = `${b.position.x},${b.position.y},${b.position.z}`;
        if (opened.has(k)) return;
        const key = String(f.props.get(k).ominous) === 'true' ? 'ominous_trial_key' : 'trial_key';
        if (f.take(key)) { opened.add(k); f.add('diamond', 1); f.add('emerald', 2); }
    };
    return opened;
}

await t('vaults: a key opens one each, an ominous vault needs an ominous key, not twice', async () => {
    const f = fake({ dim: 'minecraft:overworld', inv: [{ name: 'trial_key', count: 2 }] });
    vaultsAt(f, [['3,64,0', false], ['5,64,0', true]]);
    const r = await T.openVaults(f.agent, f.skills);
    assert.equal(r, 'You opened 1 vault and got 1 diamond, 2 emerald.');
    assert.match(await T.openVaults(f.agent, f.skills), /won't open for you again/);
    const g = fake({ dim: 'minecraft:overworld' });
    assert.match(await T.openVaults(g.agent, g.skills), /no vaults near you/);
}).catch(e => { throw e; });

await t('raiding a trial chamber: waves at the spawner, then the vaults', async () => {
    const f = fake({ dim: 'minecraft:overworld', inv: [{ name: 'iron_sword', count: 1 }], ground: 'tuff_bricks' });
    killer(f);
    f.map.set('6,64,0', 'trial_spawner');
    vaultsAt(f, [['8,64,2', false]]);
    mob(f.bot, 1, 'breeze', new Vec3(6, 65, 2), { drops: ['breeze_rod'] });
    mob(f.bot, 2, 'zombie', new Vec3(5, 64, 2), { drops: ['trial_key'] });
    mob(f.bot, 3, 'cat', new Vec3(4, 64, 1));
    const r = await T.raidTrialChamber(f.agent, f.skills, {});
    assert.match(r, /^You beat 2 mobs at 1 trial spawner and picked up (1 breeze rod, 1 trial key|1 trial key, 1 breeze rod)\. You opened 1 vault/);
    assert.ok(f.bot.entities[3], 'the cat was left alone');
    const g = fake({ dim: 'minecraft:overworld' });
    assert.match(await T.raidTrialChamber(g.agent, g.skills), /no trial spawner near you/);
    assert.match(await T.goToTrialChamber(g.agent, g.skills, { nearest: () => [] }), /not found a trial chamber yet/);
});

await t('the commands he gets', async () => {
    assert.deepEqual(F.fortressCommands({}).map(c => c.name), ['!findFortress', '!getBlazeRods', '!huntWitherSkeletons', '!harvestNetherWart', '!makeNetherite', '!upgradeToNetherite', '!trimArmor', '!copyTemplate']);
    assert.deepEqual(T.trialCommands({}).map(c => c.name), ['!goToTrialChamber', '!raidTrialChamber', '!openVaults']);
    assert.match(F.FORTRESS_HINT, /!findFortress/);
    assert.match(T.TRIAL_HINT, /!raidTrialChamber/);
});

console.log(`\nALL ${n} FORTRESS AND TRIAL TESTS OK`);
