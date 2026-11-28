// Unit tests for the late game: the Wither, beacons, totems, tridents,
// armadillos, axolotls and happy ghasts. Run: node tests/addons/late_game_units.mjs
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync } from 'node:fs';
import { fake, Vec3, mcData } from './fake_world.mjs';

process.env.JUNIPER_DATA = mkdtempSync(path.join(os.tmpdir(), 'juniper-late-'));
const L = await import('../../src/juniper/addons/late_game.js');

let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('ok -', name); };
const worn = f => { f.bot.inventory.slots = []; for (const s of [5, 6, 7, 8]) f.bot.inventory.slots[s] = { name: 'diamond_chestplate' }; };
const witherKit = () => [{ name: 'wither_skeleton_skull', count: 3 }, { name: 'soul_sand', count: 4 }, { name: 'diamond_sword', count: 1 }, { name: 'bow', count: 1 }, { name: 'arrow', count: 32 }, { name: 'totem_of_undying', count: 1 }];

await t('the Wither: never in the overworld, near a portal, or near Kai\'s areas', async () => {
    const f = fake({ inv: witherKit() });
    assert.match(L.witherSpotProblem(f.bot), /only summon it in the Nether or the End/);
    const g = fake({ dim: 'minecraft:the_nether', at: new Vec3(10, 64, 10) });
    assert.match(L.witherSpotProblem(g.bot, { portals: [{ x: 0, z: 0 }] }), /only 14 blocks from your portal home/);
    assert.match(L.witherSpotProblem(g.bot, { isProtected: p => p.x > 20 }), /protected area is too close/);
    assert.equal(L.witherSpotProblem(g.bot, { portals: [{ x: 500, z: 0 }] }), null);
    const e = fake({ dim: 'minecraft:the_end', at: new Vec3(50, 64, 0) });
    assert.match(L.witherSpotProblem(e.bot), /too close to the exit portal/);
    const f2 = fake({ dim: 'minecraft:the_nether', inv: witherKit().slice(0, 2) });
    assert.match(await L.summonWither(f2.agent, f2.skills, {}), /not ready.*a sword.*a bow.*full armor/);
});

await t('the Wither: builds the T, runs, fights it, gets the star', async () => {
    const f = fake({ dim: 'minecraft:the_nether', inv: witherKit() });
    worn(f);
    const keys = mcData.entitiesByName.wither.metadataKeys;
    let w = null;
    const place = f.skills.placeBlock;
    f.skills.placeBlock = async (b, name, x, y, z) => {
        const ok = await place(b, name, x, y, z);
        if (ok && name === 'wither_skeleton_skull' && f.count('wither_skeleton_skull') === 0) { w = f.mob(7, 'wither', new Vec3(x, y + 2, z)); w.metadata[keys.indexOf('health')] = 300; }
        return ok;
    };
    let shots = 0;
    const shoot = async (_a, e) => { shots++; e.metadata[keys.indexOf('health')] -= 60; if (e.metadata[keys.indexOf('health')] <= 150) e.position = f.bot.entity.position.offset(1, 1, 0); };
    f.bot.attack = e => { e.metadata[keys.indexOf('health')] -= 50; if (e.metadata[keys.indexOf('health')] <= 0) { delete f.bot.entities[e.id]; f.add('nether_star'); } };
    const r = await L.summonWither(f.agent, f.skills, { shoot, tickMs: 20, cfg: { fightMinutes: 0.2 } });
    assert.match(r, /beat the Wither and got a nether star/);
    assert.equal(shots, 3, 'arrows until it was down to half');
    assert.equal(f.events.find(e => e[2] === 'off-hand')?.[1], 'totem_of_undying');
    assert.equal([...f.map.values()].filter(v => v === 'soul_sand').length, 4);
});

await t('the Wither: he runs when badly hurt and says where it is', async () => {
    const f = fake({ dim: 'minecraft:the_nether' });
    f.mob(7, 'wither', new Vec3(10, 70, 0));
    f.bot.health = 4;
    assert.match(await L.fightWither(f.agent, f.skills, { tickMs: 20, cfg: { fightMinutes: 0.05 } }), /badly hurt and ran.*still out there/);
});

await t('beacon: a 3 by 3 base, the beacon on top, a power', async () => {
    const f = fake({ inv: [{ name: 'beacon', count: 1 }, { name: 'iron_block', count: 9 }, { name: 'iron_ingot', count: 1 }] });
    let sent = null;
    f.bot._client = { write: (name, data) => { sent = [name, data]; } };
    f.bot.openBlock = async () => ({ slots: [null, { name: 'iron_ingot', slot: 30 }], close() { } });
    f.bot.moveSlotItem = async () => { };
    const r = await L.buildBeacon(f.agent, f.skills, 'Haste');
    assert.match(r, /built a beacon at .* beam is shining! You gave it an ingot and picked haste/);
    assert.equal([...f.map.values()].filter(v => v === 'iron_block').length, 9);
    assert.deepEqual(sent, ['set_beacon_effect', { primary_effect: mcData.effectsByName.Haste.id, secondary_effect: undefined }]);
    assert.match(await L.buildBeacon(fake({ inv: [{ name: 'beacon', count: 1 }] }).agent, fake().skills), /0 of 9/);
    assert.match(await L.buildBeacon(fake().agent, fake().skills), /nether star/);
    const g = fake({ inv: [{ name: 'beacon', count: 1 }, { name: 'gold_block', count: 9 }], blocks: { '3,70,0': 'stone', '-3,70,0': 'stone', '0,70,3': 'stone', '0,70,-3': 'stone', '4,70,4': 'stone', '-4,70,-4': 'stone' } });
    assert.match(await L.buildBeacon(g.agent, g.skills), /no flat 3 by 3 spot with open sky/);
});

await t('totem, trident, scutes, wolf armor, axolotl, happy ghast', async () => {
    const f = fake({ inv: [{ name: 'totem_of_undying', count: 1 }] });
    assert.equal(await L.holdTotem(f.bot), true);
    assert.equal(await L.holdTotem(fake().bot), false);

    const d = fake({ inv: [{ name: 'iron_sword', count: 1 }] });
    d.bot.pvp.attack = e => { setTimeout(() => { delete d.bot.entities[e.id]; if (e.id === 2) d.add('trident'); }, 10); };
    d.mob(1, 'drowned', new Vec3(4, 63, 0)); d.mob(2, 'drowned', new Vec3(6, 63, 0));
    assert.match(await L.huntDrowned(d.agent, d.skills, 2), /beat 2 drowned and got 1 trident\. You have a trident!/);

    const a = fake({ inv: [{ name: 'brush', count: 1 }] });
    a.mob(1, 'armadillo', new Vec3(3, 64, 0));
    a.bot.activateEntity = async () => { a.add('armadillo_scute'); };
    assert.match(await L.brushArmadillo(a.agent, a.skills), /brushed 1 scute off the armadillos/);

    const w = fake({ inv: [{ name: 'armadillo_scute', count: 6 }], crafts: { wolf_armor: { uses: { armadillo_scute: 6 } } } });
    w.mob(1, 'wolf', new Vec3(2, 64, 0));
    w.bot.activateEntity = async () => { w.take('wolf_armor'); };
    assert.match(await L.armorWolf(w.agent, w.skills), /put armor on your wolf/);

    const x = fake({ inv: [{ name: 'water_bucket', count: 1 }] });
    x.mob(1, 'axolotl', new Vec3(2, 63, 0));
    x.bot.activateEntity = async () => { x.take('water_bucket'); x.add('axolotl_bucket'); };
    assert.match(await L.catchAxolotl(x.agent, x.skills), /scooped up an axolotl/);

    const g = fake({ inv: [{ name: 'blue_harness', count: 1 }] });
    g.mob(1, 'happy_ghast', new Vec3(3, 66, 0));
    g.bot.activateEntity = async () => { g.take('blue_harness'); };
    assert.match(await L.harnessHappyGhast(g.agent, g.skills), /put the blue harness on the happy ghast/);
    assert.match(await L.harnessHappyGhast(fake().agent, fake().skills), /no grown-up happy ghast/);
});

await t('commands', async () => {
    const cmds = L.lateCommands({ getSkills: () => ({}) });
    assert.equal(cmds.length, 9);
    assert.match(L.LATE_HINT, /only in the Nether or the End far from home/);
});

console.log(`${n} late game tests passed`);
