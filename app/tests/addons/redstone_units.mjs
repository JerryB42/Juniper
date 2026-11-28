// Unit tests for redstone and travel: lamps, door plates, sugar cane, rails,
// minecarts, the Nether shortcut and XP. Run: node tests/addons/redstone_units.mjs
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync } from 'node:fs';
import { fake, Vec3, mcData } from './fake_world.mjs';

process.env.JUNIPER_DATA = mkdtempSync(path.join(os.tmpdir(), 'juniper-red-'));
const R = await import('../../src/juniper/addons/redstone_travel.js');

let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('ok -', name); };

await t('a lamp with a lever, switched on', async () => {
    const f = fake({ inv: [{ name: 'redstone_lamp', count: 1 }, { name: 'lever', count: 1 }] });
    assert.match(await R.buildLamp(f.agent, f.skills), /built a redstone lamp with a lever .* switched it on/);
    const placed = [...f.map.values()];
    assert.ok(placed.includes('redstone_lamp') && placed.includes('lever'));
    assert.deepEqual(f.events.filter(e => e[0] === 'click'), [['click', 'lever']]);
    assert.match(await R.buildLamp(fake().agent, fake().skills), /4 redstone around a glowstone/);
});

await t('door plate: goes on the inside, never in Kai\'s areas', async () => {
    const f = fake({ inv: [{ name: 'stone_pressure_plate', count: 1 }], blocks: { '5,64,0': 'oak_door', '5,65,0': 'oak_door' } });
    f.props.set('5,64,0', { half: 'lower' }); f.props.set('5,65,0', { half: 'upper' });
    const r = await R.addDoorPlate(f.agent, f.skills, { home: { x: 0, z: 0 } });
    assert.match(r, /stone pressure plate inside your door/);
    assert.equal(f.map.get('4,64,0'), 'stone_pressure_plate', 'on the home side');
    const g = fake({ inv: [{ name: 'stone_pressure_plate', count: 1 }], blocks: { '5,64,0': 'oak_door' } });
    assert.match(await R.addDoorPlate(g.agent, g.skills, { home: { x: 0, z: 0 }, isProtected: () => true }), /no floor right inside/);
    assert.match(await R.addDoorPlate(g.agent, g.skills, {}), /need a home first/);
    assert.match(await R.addDoorPlate(fake().agent, fake().skills, { home: { x: 0, z: 0 } }), /no wooden door/);
});

await t('sugar cane: planted next to water, cut above the bottom', async () => {
    const f = fake({ inv: [{ name: 'sugar_cane', count: 4 }], blocks: { '3,63,0': 'water', '2,63,0': 'sand', '4,63,0': 'sand', '3,63,1': 'stone' } });
    const r = await R.plantSugarCane(f.agent, f.skills);
    assert.match(r, /planted 3 sugar cane by the water/);
    assert.equal(f.map.get('2,64,0'), 'sugar_cane'); assert.equal(f.map.get('4,64,0'), 'sugar_cane');
    assert.equal(f.map.get('3,64,1'), undefined, 'not on stone');
    f.map.set('2,65,0', 'sugar_cane'); f.map.set('2,66,0', 'sugar_cane');
    const h = await R.harvestSugarCane(f.agent, f.skills);
    assert.match(h, /cut 1 sugar cane stalks above the bottom/);
    assert.equal(f.map.get('2,64,0'), 'sugar_cane', 'the bottom piece stays');
    assert.match(await R.plantSugarCane(fake({ inv: [{ name: 'sugar_cane', count: 1 }] }).agent, fake().skills), /no water near you/);
});

await t('rails: a straight line, powered every so often, stops where the ground changes', async () => {
    const blocks = {};
    for (let z = -1; z >= -12; z--) blocks[`0,63,${z}`] = 'stone';
    blocks['0,64,-10'] = 'stone'; // a hill
    const f = fake({ inv: [{ name: 'rail', count: 20 }, { name: 'powered_rail', count: 2 }, { name: 'redstone_torch', count: 2 }], blocks });
    const r = await R.layRails(f.agent, f.skills, 20, 'north', { cfg: { poweredEvery: 4 } });
    assert.match(r, /laid 9 rails going north, with 2 powered rails lit by redstone torches\. The ground changed height/);
    assert.equal(f.map.get('0,64,-4'), 'powered_rail');
    assert.equal(R.facing({ entity: { yaw: Math.PI / 2 } }), 'west');
    assert.match(await R.layRails(fake().agent, fake().skills, 5), /no rails/);
});

await t('minecart: rides until it stops', async () => {
    const f = fake();
    f.mob(1, 'minecart', new Vec3(1, 64, 0));
    f.bot.mount = async () => { let k = 0; const i = setInterval(() => { if (++k > 6) return clearInterval(i); f.bot.entity.position = f.bot.entity.position.offset(0, 0, -5); }, 100); };
    f.bot.dismount = () => { };
    assert.match(await R.rideMinecart(f.agent, f.skills), /rode the minecart 30 blocks/);
    assert.match(await R.rideMinecart(fake().agent, fake().skills), /no minecart near you/);
});

await t('the Nether shortcut: x/8, and out through a portal he already has', async () => {
    assert.deepEqual(R.toNether(800, -1601), { x: 100, z: -201 });
    const f = fake({ dim: 'minecraft:the_nether', at: new Vec3(0, 64, 0), blocks: { '120,64,40': 'nether_portal' } });
    const log = { data: { links: [{ overworld: { x: 960, y: 70, z: 330 }, nether: { x: 120, y: 64, z: 40 } }] }, wayHome: () => null, link() { } };
    // stepping into a portal takes him across
    f.skills.goToPosition = async (_b, x, y, z) => { f.bot.entity.position = new Vec3(x, y, z); if (f.map.get(`${Math.floor(x)},${Math.floor(y)},${Math.floor(z)}`) === 'nether_portal') { f.bot.game.dimension = 'minecraft:overworld'; setTimeout(() => f.bot.emit?.('spawn'), 0); } return true; };
    f.bot.once = (_e, cb) => setTimeout(cb, 10);
    f.bot.inventory.slots = [];
    const r = await R.travelByNether(f.agent, f.skills, log, 960, 330);
    assert.match(r, /walked \d+ blocks through the Nether .* came out near 960, 330/);
    assert.match(await R.travelByNether(fake().agent, fake().skills, log, 30, 40), /just walk/);
    const g = fake({ dim: 'minecraft:the_nether' });
    assert.match(await R.travelByNether(g.agent, g.skills, { data: { links: [] } }, 800, 0), /walked \d+ blocks through the Nether to 100, 0.*10 obsidian/);
});

await t('XP: mines the ores his pickaxe can take', async () => {
    const f = fake({ inv: [{ name: 'stone_pickaxe', count: 1 }], blocks: { '2,63,0': 'coal_ore', '3,63,0': 'redstone_ore', '4,63,0': 'lapis_ore' } });
    f.skills.breakBlockAt = async (_b, x, y, z) => { f.map.set(`${x},${y},${z}`, 'air'); f.bot.experience.level += 1; return true; };
    const r = await R.gatherXP(f.agent, f.skills, { levels: 5 });
    assert.match(r, /mined 2 ores and went up 2 levels, to level 2/, 'redstone needs iron');
    assert.match(await R.gatherXP(fake().agent, fake().skills), /no ores that give XP/);
});

await t('commands', async () => {
    const cmds = R.redstoneCommands({ getSkills: () => ({}) });
    assert.equal(cmds.length, 8);
    for (const b of ['redstone_lamp', 'lever', 'stone_pressure_plate', 'rail', 'powered_rail', 'minecart']) assert.ok(mcData.itemsByName[b], b);
});

console.log(`${n} redstone and travel tests passed`);
