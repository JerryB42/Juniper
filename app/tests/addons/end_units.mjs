// Unit tests for the End: eyes of ender, the stronghold, the portal, the
// dragon, gateways, end cities and shulker boxes. Run: node tests/addons/end_units.mjs
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync } from 'node:fs';
import { fake, Vec3, mcData } from './fake_world.mjs';

process.env.JUNIPER_DATA = mkdtempSync(path.join(os.tmpdir(), 'juniper-end-'));
const E = await import('../../src/juniper/addons/the_end.js');

let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('ok -', name); };

// An eye of ender: when thrown it flies toward the stronghold, then drops.
function eyes(f, stronghold) {
    let id = 500;
    f.bot.look = async () => { };
    f.bot.activateItem = () => {
        if (f.bot.heldItem?.name !== 'ender_eye') { f.events.push(['use', f.bot.heldItem?.name]); return; }
        f.take('ender_eye');
        const me = f.bot.entity.position;
        const e = { id: ++id, name: 'eye_of_ender', position: me.offset(0, 1.6, 0) };
        f.bot.entities[e.id] = e;
        const dx = stronghold.x - me.x, dz = stronghold.z - me.z, d = Math.hypot(dx, dz);
        let k = 0;
        const step = setInterval(() => {
            k++;
            if (d < 12) e.position = e.position.offset(0, -0.4, 0);
            else e.position = e.position.offset(dx / d * 0.6, 0.1, dz / d * 0.6);
            if (k > 12) { clearInterval(step); delete f.bot.entities[e.id]; f.add('ender_eye'); } // it drops back as an item
        }, 60);
    };
}

await t('two throws cross where the stronghold is', async () => {
    const a = { from: new Vec3(0, 64, 0), dir: { x: 1, z: 0 } };
    const b = { from: new Vec3(100, 64, -100), dir: { x: 0, z: 1 } };
    assert.deepEqual(E.crossing(a, b), { x: 100, z: 0 });
    assert.equal(E.crossing(a, { from: new Vec3(0, 64, 5), dir: { x: 1, z: 0 } }), null, 'the same line');
    assert.equal(E.crossing(a, { from: new Vec3(-100, 64, -100), dir: { x: 0, z: -1 } }), null, 'behind him');
});

await t('a thrown eye shows the way', async () => {
    const f = fake({ inv: [{ name: 'ender_eye', count: 2 }] });
    eyes(f, { x: 0, z: -900 });
    const r = await E.throwEye(f.bot, { watchMs: 800 });
    assert.ok(r.dir && r.dir.z < -0.9 && Math.abs(r.dir.x) < 0.1, JSON.stringify(r.dir));
    const g = fake({ inv: [{ name: 'ender_eye', count: 1 }] });
    eyes(g, { x: 3, z: 2 });
    assert.equal((await E.throwEye(g.bot, { watchMs: 800 })).down, true);
    assert.equal(await E.throwEye(fake().bot), null);
});

await t('finding the stronghold: follows the eyes until one drops into the ground', async () => {
    const f = fake({ inv: [{ name: 'ender_eye', count: 6 }], blocks: { '400,20,0': 'end_portal_frame' } });
    eyes(f, { x: 400, z: 0 });
    const noted = [];
    const map = { nearest: () => [], note: (k, p) => noted.push(k), save() { } };
    const r = await E.findStronghold(f.agent, f.skills, map, { cfg: { hop: 120, maxThrows: 8 } });
    assert.match(r, /found the stronghold|dug down to the stronghold/);
    assert.ok(noted.includes('end portal'));
    assert.equal(f.count('ender_eye'), 6, 'he picked his eyes back up');
    assert.match(await E.findStronghold(fake().agent, fake().skills, null), /need eyes of ender/);
    assert.match(await E.findStronghold(fake({ dim: 'minecraft:the_nether' }).agent, fake().skills, null), /in the overworld/);
});

await t('filling the portal: one eye in each empty frame', async () => {
    const blocks = {};
    for (let i = 0; i < 12; i++) blocks[`${i},64,4`] = 'end_portal_frame';
    const f = fake({ blocks, inv: [{ name: 'ender_eye', count: 3 }] });
    for (let i = 0; i < 9; i++) f.props.set(`${i},64,4`, { eye: 'true' });
    f.bot.activateBlock = async b => { f.take('ender_eye'); f.props.set(`${b.position.x},64,4`, { eye: 'true' }); if (f.count('ender_eye') === 0) f.map.set('5,64,6', 'end_portal'); };
    assert.match(await E.fillEndPortal(f.agent, f.skills), /put 3 eyes in the frames and the end portal opened/);
    const g = fake({ blocks, inv: [{ name: 'ender_eye', count: 1 }] });
    assert.match(await E.fillEndPortal(g.agent, g.skills), /needs 12 more eyes of ender and you have 1/);
    assert.match(await E.fillEndPortal(fake().agent, fake().skills), /no end portal near you/);
});

const gear = () => [
    { name: 'diamond_helmet', count: 1 }, { name: 'diamond_chestplate', count: 1 }, { name: 'diamond_leggings', count: 1 }, { name: 'diamond_boots', count: 1 },
    { name: 'diamond_sword', count: 1 }, { name: 'bow', count: 1 }, { name: 'arrow', count: 64 }, { name: 'cobblestone', count: 64 }, { name: 'cooked_beef', count: 16 }];

await t('entering the End: only with full gear', async () => {
    const f = fake({ blocks: { '2,64,0': 'end_portal' }, inv: gear().filter(i => i.name !== 'bow' && i.name !== 'diamond_boots') });
    const r = await E.enterEnd(f.agent, f.skills);
    assert.match(r, /not ready.*armor \(you have 3 of 4 pieces\).*a bow/);
    const g = fake({ blocks: { '2,64,0': 'end_portal' }, inv: gear() });
    g.skills.goToPosition = async () => { g.bot.game.dimension = 'minecraft:the_end'; return true; };
    assert.match(await E.enterEnd(g.agent, g.skills), /jumped into the End/);
    assert.deepEqual(E.readyForEnd(g.bot), []);
});

await t('the dragon: crystals first, the head while it sits, then home', async () => {
    const f = fake({ dim: 'minecraft:the_end', inv: gear(), blocks: { '41,90,0': 'iron_bars' } });
    f.mob(1, 'end_crystal', new Vec3(40, 90, 0));   // in a cage
    f.mob(2, 'end_crystal', new Vec3(-40, 100, 10));
    f.mob(3, 'end_crystal', new Vec3(0, 95, 45));
    const dragon = f.mob(10, 'ender_dragon', new Vec3(0, 70, 0), { phase: 0 });
    dragon.metadata[mcData.entitiesByName.ender_dragon.metadataKeys.indexOf('phase')] = 0;
    const shotAt = [];
    const shoot = async (_a, e) => { shotAt.push(e.name); if (e.name === 'end_crystal') delete f.bot.entities[e.id]; };
    let swings = 0;
    const phaseKey = mcData.entitiesByName.ender_dragon.metadataKeys.indexOf('phase');
    setTimeout(() => { dragon.metadata[phaseKey] = 6; }, 100); // it lands on the fountain
    f.bot.attack = e => { assert.equal(e.id, 11, 'hits its head'); if (++swings >= 3) { dragon.metadata[phaseKey] = 9; setTimeout(() => { delete f.bot.entities[10]; f.map.set('0,62,0', 'end_portal'); }, 30); } };
    const r = await E.fightDragon(f.agent, f.skills, { shoot, tickMs: 20, cfg: { fightMinutes: 0.2 } });
    assert.match(r, /broke 2 end crystals \(1 are inside iron cages/);
    assert.match(r, /beat the Ender Dragon/);
    assert.equal(swings, 3);
    assert.ok(f.bot.entities[1], 'the caged crystal was left alone');
    f.skills.goToPosition = async () => { f.bot.game.dimension = 'minecraft:overworld'; return true; };
    assert.match(await E.leaveEnd(f.agent, f.skills), /came home/);
});

await t('the dragon: backs off when badly hurt; needs the End and a bow', async () => {
    const f = fake({ dim: 'minecraft:the_end', inv: gear() });
    f.mob(10, 'ender_dragon', new Vec3(0, 80, 0), { phase: 0 });
    f.bot.health = 4;
    const r = await E.fightDragon(f.agent, f.skills, { shoot: async () => { }, tickMs: 20, cfg: { fightMinutes: 0.1 } });
    assert.match(r, /badly hurt and backed off/);
    assert.match(await E.fightDragon(fake().agent, fake().skills, { shoot: async () => { } }), /The dragon is in the End/);
    assert.match(await E.fightDragon(fake({ dim: 'minecraft:the_end' }).agent, fake().skills), /need your bow/);
    assert.match(await E.leaveEnd(fake().agent, fake().skills), /not in the End/);
    const g = fake({ dim: 'minecraft:the_end' }); g.mob(1, 'ender_dragon', new Vec3(0, 80, 0));
    assert.match(await E.leaveEnd(g.agent, g.skills), /only opens when the dragon is beaten/);
});

await t('end gateway: a pearl thrown in takes him far out', async () => {
    const f = fake({ dim: 'minecraft:the_end', inv: [{ name: 'ender_pearl', count: 2 }], blocks: { '96,75,0': 'end_gateway' } });
    f.bot.activateItem = () => { if (f.bot.heldItem?.name === 'ender_pearl') setTimeout(() => { f.bot.entity.position = new Vec3(1200, 60, 30); }, 50); };
    assert.match(await E.useEndGateway(f.agent, f.skills), /came out on the outer islands/);
    assert.match(await E.useEndGateway(fake({ dim: 'minecraft:the_end', blocks: { '96,75,0': 'end_gateway' } }).agent, fake().skills), /need an ender pearl/);
});

await t('end city: finds one on the outer islands and loots it', async () => {
    const f = fake({ dim: 'minecraft:the_end', at: new Vec3(1200, 64, 0), blocks: { '1400,70,40': 'purpur_block', '1402,70,42': 'chest' } });
    const noted = [];
    assert.match(await E.findEndCity(f.agent, f.skills, { nearest: () => [], note: k => noted.push(k), save() { } }, { cfg: { hop: 120 } }), /found an end city/);
    assert.deepEqual(noted, ['end city']);
    assert.match(await E.findEndCity(fake({ dim: 'minecraft:the_end' }).agent, fake().skills, null), /end gateway first/);
    // loot: a shulker, a chest and the elytra in an item frame
    f.bot.entity.position = new Vec3(1401, 71, 41);
    f.bot.pvp.attack = e => { setTimeout(() => { delete f.bot.entities[e.id]; f.add('shulker_shell'); }, 10); };
    f.mob(1, 'shulker', new Vec3(1404, 72, 40));
    const frame = f.mob(2, 'item_frame', new Vec3(1405, 72, 44));
    frame.metadata[mcData.entitiesByName.item_frame.metadataKeys.indexOf('item')] = { itemId: mcData.itemsByName.elytra.id, itemCount: 1 };
    f.bot.attack = e => { if (e.name === 'item_frame') f.add('elytra'); };
    f.bot.openContainer = async () => ({ containerItems: () => [{ type: 1, name: 'diamond', count: 3 }], withdraw: async () => { f.add('diamond', 3); }, close() { } });
    const r = await E.lootEndCity(f.agent, f.skills);
    assert.match(r, /beat 1 shulkers and opened 1 chests, and got .*1 shulker shell.*3 diamond.*1 elytra|got .*elytra/);
    assert.match(r, /You have an elytra/);
});

await t('shulker box: crafts one, packs it, picks it back up', async () => {
    const f = fake({ inv: [{ name: 'shulker_shell', count: 2 }, { name: 'chest', count: 1 }, { name: 'diamond', count: 5 }, { name: 'iron_pickaxe', count: 1 }, { name: 'cobblestone', count: 30 }],
        crafts: { shulker_box: { uses: { shulker_shell: 2, chest: 1 } } } });
    const put = [];
    f.bot.openContainer = async () => ({ deposit: async (type, _m, c) => { const it = f.bot.inventory.list.find(i => i.type === type); put.push(it.name); it.count -= c; }, close() { } });
    f.skills.breakBlockAt = async () => { f.add('shulker_box'); return true; };
    const r = await E.packShulkerBox(f.agent, f.skills, '');
    assert.match(r, /packed 35 items/);
    assert.deepEqual(put.sort(), ['cobblestone', 'diamond']);
    assert.equal(f.count('iron_pickaxe'), 1, 'keeps his tools out');
    assert.match(await E.packShulkerBox(fake().agent, fake().skills), /2 shulker shells and a chest/);
});

await t('commands', async () => {
    const cmds = E.endCommands({ getSkills: () => ({}), getMap: () => null });
    assert.equal(cmds.length, 9);
    assert.match(E.END_HINT, /beds blow up/);
});

console.log(`${n} End tests passed`);
