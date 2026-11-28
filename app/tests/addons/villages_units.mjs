// Unit tests for villages: jobs, librarian books, iron golems, raids, curing.
// Run: node tests/addons/villages_units.mjs
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync } from 'node:fs';
import { fake, Vec3, mcData } from './fake_world.mjs';

process.env.JUNIPER_DATA = mkdtempSync(path.join(os.tmpdir(), 'juniper-vil-'));
const V = await import('../../src/juniper/addons/villages.js');
const M = await import('../../src/juniper/addons/magic.js');

let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('ok -', name); };
const job = p => ({ villagerType: 0, villagerProfession: V.PROFESSIONS.indexOf(p), level: 1 });

await t('reads a villager\'s job from its data, as a number or a name', async () => {
    const f = fake();
    assert.equal(V.professionOf(f.bot, f.mob(1, 'villager', new Vec3(2, 64, 0), { villager_data: job('librarian') })), 'librarian');
    assert.equal(V.professionOf(f.bot, f.mob(2, 'villager', new Vec3(2, 64, 0), { villager_data: { villagerProfession: 'minecraft:farmer', level: 2 } })), 'farmer');
    assert.equal(V.professionOf(f.bot, f.mob(3, 'villager', new Vec3(2, 64, 0))), null);
    assert.equal(V.levelOf(f.bot, f.bot.entities[2]), 2);
    assert.equal(V.PROFESSIONS.length, 15);
    for (const ws of Object.values(V.JOBS)) assert.ok(mcData.blocksByName[ws], ws);
});

await t('giving a job: places the work station next to a villager without one', async () => {
    const f = fake({ crafts: { lectern: { uses: { oak_slab: 4, bookshelf: 1 } } }, inv: [{ name: 'oak_slab', count: 4 }, { name: 'bookshelf', count: 1 }] });
    const v = f.mob(1, 'villager', new Vec3(5, 64, 5), { villager_data: job('none') });
    f.mob(2, 'villager', new Vec3(4, 64, 4), { villager_data: job('farmer') });
    f.mob(3, 'villager', new Vec3(6, 64, 6), { villager_data: job('none'), baby: true });
    // he places the lectern; the villager takes it a moment later
    const place = f.skills.placeBlock;
    f.skills.placeBlock = async (...a) => { const ok = await place(...a); setTimeout(() => { v.metadata[18] = job('librarian'); }, 50); return ok; };
    const r = await V.giveVillagerJob(f.agent, f.skills, 'librarians', { waitMs: 2000 });
    assert.match(r, /now it is a librarian/);
    assert.ok([...f.map.values()].includes('lectern'));
    assert.match(await V.giveVillagerJob(f.agent, f.skills, 'wizard'), /Which job\?/);
});

await t('giving a job: says why not', async () => {
    const f = fake();
    assert.match(await V.giveVillagerJob(f.agent, f.skills, 'farmer'), /no grown-up villager/);
    f.mob(1, 'villager', new Vec3(3, 64, 0), { villager_data: job('mason') });
    assert.match(await V.giveVillagerJob(f.agent, f.skills, 'farmer'), /already has a job/);
    f.mob(2, 'villager', new Vec3(3, 64, 3), { villager_data: job('none') });
    assert.match(await V.giveVillagerJob(f.agent, f.skills, 'farmer'), /need a composter/);
    f.add('composter');
    const r = await V.giveVillagerJob(f.agent, f.skills, 'farmer', { waitMs: 100 });
    assert.match(r, /put a composter down at .* should take it soon/);
    const g = fake({ inv: [{ name: 'composter', count: 1 }] });
    g.mob(1, 'villager', new Vec3(3, 64, 3), { villager_data: job('none') });
    assert.match(await V.giveVillagerJob(g.agent, g.skills, 'farmer', { isProtected: () => true }), /no free spot/);
});

// librarian trades
const book = (name, lvl) => {
    const id = mcData.enchantmentsByName[name].id;
    return { name: 'enchanted_book', componentMap: new Map([['stored_enchantments', { data: { enchantments: [{ id, level: lvl }] } }]]) };
};
function librarian(f, offers, { level = 1 } = {}) {
    const lib = f.mob(1, 'villager', new Vec3(3, 64, 0), { villager_data: { villagerProfession: 9, level } });
    let turn = 0;
    f.bot.openVillager = async () => ({ trades: (offers[Math.min(turn, offers.length - 1)] || []).map(([b, l, price, used]) => ({ inputItem1: { name: 'emerald', count: price }, outputItem: book(b, l), nbTradeUses: used ? 1 : 0 })), close() { } });
    const brk = f.skills.breakBlockAt;
    f.skills.breakBlockAt = async (...a) => { turn++; return brk(...a); };
    return lib;
}

await t('librarian: reads its books', async () => {
    const f = fake({ blocks: { '4,64,0': 'lectern' } });
    librarian(f, [[['mending', 1, 17]]]);
    assert.equal(await V.findLibrarianBook(f.agent, f.skills, ''), 'The librarian sells mending 1 for 17 emeralds.');
    assert.match(await V.findLibrarianBook(f.agent, f.skills, 'mending'), /sells mending 1 for 17/);
    assert.deepEqual(M.enchantsOf(book('fire_protection', 3), mcData), [{ name: 'fire_protection', lvl: 3 }]);
});

await t('librarian: swaps the lectern until it sells the book he wants', async () => {
    const f = fake({ blocks: { '4,64,0': 'lectern' } });
    librarian(f, [[['unbreaking', 1, 9]], [['power', 2, 12]], [['fire_protection', 4, 30]]]);
    const r = await V.findLibrarianBook(f.agent, f.skills, 'fire protection', { tries: 5 });
    assert.match(r, /After 2 lectern swaps, the librarian sells fire protection 4 for 30 emeralds/);
    assert.equal(f.map.get('4,64,0'), 'lectern');
});

await t('librarian: never swaps one somebody already traded with, and gives up after his tries', async () => {
    const f = fake({ blocks: { '4,64,0': 'lectern' } });
    librarian(f, [[['unbreaking', 1, 9, true]]]);
    assert.match(await V.findLibrarianBook(f.agent, f.skills, 'mending'), /already traded with it/);
    const g = fake({ blocks: { '4,64,0': 'lectern' } });
    librarian(g, [[['unbreaking', 1, 9]]], { level: 2 });
    assert.match(await V.findLibrarianBook(g.agent, g.skills, 'mending'), /trades are locked in/);
    const h = fake({ blocks: { '4,64,0': 'lectern' } });
    librarian(h, [[['unbreaking', 1, 9]]]);
    assert.match(await V.findLibrarianBook(h.agent, h.skills, 'mending', { tries: 3 }), /swapped the lectern 3 times and it never offered mending/);
    assert.match(await V.findLibrarianBook(fake().agent, fake().skills, 'mending'), /no librarian near you/);
});

await t('iron golem: four iron blocks in a T and a pumpkin on top', async () => {
    const f = fake({ inv: [{ name: 'iron_block', count: 4 }, { name: 'carved_pumpkin', count: 1 }] });
    const place = f.skills.placeBlock;
    f.skills.placeBlock = async (b, name, x, y, z) => { const ok = await place(b, name, x, y, z); if (name === 'carved_pumpkin') f.mob(9, 'iron_golem', new Vec3(x, y - 2, z)); return ok; };
    assert.match(await V.buildIronGolem(f.agent, f.skills), /built an iron golem/);
    const placed = [...f.map.entries()].filter(([, v]) => v !== 'air');
    assert.equal(placed.filter(([, v]) => v === 'iron_block').length, 4);
    assert.equal(placed.filter(([, v]) => v === 'carved_pumpkin').length, 1);
    assert.match(await V.buildIronGolem(fake().agent, fake().skills), /4 iron blocks/);
    assert.match(await V.buildIronGolem(fake({ inv: [{ name: 'iron_block', count: 4 }] }).agent, fake().skills), /carved pumpkin/);
});

await t('raids: fights raiders, never villagers or golems', async () => {
    const f = fake({ inv: [{ name: 'iron_sword', count: 1 }] });
    f.bot.pvp.attack = e => { setTimeout(() => { delete f.bot.entities[e.id]; }, 10); };
    f.mob(1, 'pillager', new Vec3(5, 64, 0)); f.mob(2, 'vindicator', new Vec3(7, 64, 0));
    f.mob(3, 'villager', new Vec3(1, 64, 0)); f.mob(4, 'iron_golem', new Vec3(2, 64, 0));
    const r = await V.defendVillage(f.agent, f.skills);
    assert.match(r, /beat 2 raiders and the village is safe/);
    assert.ok(f.bot.entities[3] && f.bot.entities[4]);
    assert.match(await V.defendVillage(fake().agent, fake().skills), /no raiders around.*never start one/);
});

await t('curing: splash potion of weakness, then a golden apple', async () => {
    const weak = { name: 'splash_potion', count: 1, componentMap: new Map([['potion_contents', { data: { potionId: M.POTION_IDS.indexOf('weakness') } }]]) };
    const f = fake({ inv: [weak, { name: 'golden_apple', count: 1 }] });
    f.mob(1, 'zombie_villager', new Vec3(4, 64, 0));
    f.bot.activateEntity = async e => { f.events.push(['entity', e.name]); f.take('golden_apple'); };
    const r = await V.cureZombieVillager(f.agent, f.skills);
    assert.match(r, /started shaking/);
    assert.deepEqual(f.events.filter(e => e[0] === 'use' || e[0] === 'entity'), [['use', 'splash_potion'], ['entity', 'zombie_villager']]);
    assert.ok(f.agent.juniperCuring?.id === 1);
    const mc = await import('../../src/utils/mcdata.js');
    assert.equal(mc.isHostile(f.bot.entities[1]), false, 'he leaves it alone while it shakes');
    assert.equal(mc.isHostile({ id: 77, name: 'zombie', type: 'hostile' }), true);
    const g = fake({ inv: [{ name: 'golden_apple', count: 1 }] });
    g.mob(1, 'zombie_villager', new Vec3(4, 64, 0));
    assert.match(await V.cureZombieVillager(g.agent, g.skills), /splash potion of weakness/);
    assert.match(await V.cureZombieVillager(fake().agent, fake().skills), /no zombie villager/);
});

await t('commands', async () => {
    const cmds = V.villageCommands({ getSkills: () => ({}) });
    assert.deepEqual(cmds.map(c => c.name), ['!giveVillagerJob', '!findLibrarianBook', '!buildIronGolem', '!defendVillage', '!cureZombieVillager']);
    assert.match(V.VILLAGE_HINT, /Never hit villagers/);
});

console.log(`${n} village tests passed`);
