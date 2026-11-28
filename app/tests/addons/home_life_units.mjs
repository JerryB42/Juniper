// Unit tests for home life: books, music, dye, maps, lodestones, brushing,
// honey. Run: node tests/addons/home_life_units.mjs
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync } from 'node:fs';
import { fake, Vec3, mcData } from './fake_world.mjs';

process.env.JUNIPER_DATA = mkdtempSync(path.join(os.tmpdir(), 'juniper-home-'));
const H = await import('../../src/juniper/addons/home_life.js');

let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('ok -', name); };

await t('pages break at spaces and stay short', async () => {
    const text = 'Today I built a lantern by the river. '.repeat(30);
    const pages = H.toPages(text, 100);
    assert.ok(pages.length >= 10);
    assert.ok(pages.every(p => p.length <= 100 && !p.startsWith(' ')));
    assert.equal(pages.join(' ').replace(/\s+/g, ' '), text.trim().replace(/\s+/g, ' '));
    assert.deepEqual(H.toPages('x'.repeat(250), 100).map(p => p.length), [100, 100, 50]);
    assert.equal(H.toPages('a b c', 100, 2).length, 1);
    assert.deepEqual(H.toPages('   '), []);
    for (const name of ['writable_book', 'map', 'brush', 'lodestone', 'campfire', 'jukebox', 'written_book', 'filled_map']) assert.ok(mcData.itemsByName[name], name);
});

await t('writing a book: crafts the quill, signs it, sets it on a lectern', async () => {
    const f = fake({ inv: [{ name: 'book', count: 1 }, { name: 'ink_sac', count: 1 }, { name: 'feather', count: 1 }, { name: 'lectern', count: 1 }],
        crafts: { writable_book: { uses: { book: 1, ink_sac: 1, feather: 1 } } } });
    let signed = null;
    f.bot.signBook = async (_slot, pages, author, title) => { signed = { pages, title }; f.take('writable_book'); f.add('written_book'); };
    f.bot.username = 'Junie_Lantern';
    const r = await H.writeBook(f.agent, f.skills, 'My Lighthouse Dream', 'One day I will build a lighthouse by the sea, with a gold lantern on top.');
    assert.match(r, /wrote "My Lighthouse Dream" \(1 page\) and set it open on a lectern/);
    assert.equal(signed.pages.length, 1);
    assert.ok([...f.map.values()].includes('lectern'));
    assert.deepEqual(f.events.find(e => e[0] === 'click'), ['click', 'lectern']);
    assert.match(await H.writeBook(fake().agent, fake().skills, 'x', 'hello'), /book and quill/);
    assert.match(await H.writeBook(fake().agent, fake().skills, 'x', ''), /What do you want to write/);
});

await t('music: a disc in the jukebox', async () => {
    const f = fake({ inv: [{ name: 'music_disc_cat', count: 1 }, { name: 'music_disc_13', count: 1 }], blocks: { '2,64,0': 'jukebox' } });
    assert.match(await H.playMusic(f.agent, f.skills, 'cat'), /put cat in the jukebox/);
    assert.equal(f.bot.heldItem.name, 'music_disc_cat');
    assert.match(await H.playMusic(fake().agent, fake().skills), /no music discs/);
    assert.match(await H.playMusic(fake({ inv: [{ name: 'music_disc_cat', count: 1 }] }).agent, fake().skills), /need a jukebox/);
});

await t('dyeing sheep', async () => {
    const f = fake({ inv: [{ name: 'blue_dye', count: 2 }] });
    f.mob(1, 'sheep', new Vec3(3, 64, 0)); f.mob(2, 'sheep', new Vec3(4, 64, 1)); f.mob(3, 'cow', new Vec3(2, 64, 1));
    f.bot.activateEntity = async e => { f.events.push(['entity', e.name]); f.take('blue_dye'); };
    assert.match(await H.dyeSheep(f.agent, f.skills, 'Blue'), /dyed 2 sheep blue/);
    assert.ok(!f.events.some(e => e[1] === 'cow'));
    assert.match(await H.dyeSheep(f.agent, f.skills, 'plaid'), /Which color/);
});

await t('a map and a lodestone compass', async () => {
    const f = fake({ inv: [{ name: 'map', count: 1 }] });
    f.bot.activateItem = () => { if (f.bot.heldItem?.name === 'map') { f.take('map'); f.add('filled_map'); } };
    assert.match(await H.makeMap(f.agent, f.skills), /made a map of the land around 0, 0/);
    assert.match(await H.makeMap(fake().agent, fake().skills), /8 paper around a compass/);
    const g = fake({ inv: [{ name: 'compass', count: 1 }, { name: 'lodestone', count: 1 }] });
    assert.match(await H.setLodestone(g.agent, g.skills), /compass now points to the lodestone at/);
    assert.deepEqual(g.events.filter(e => e[0] === 'click'), [['click', 'lodestone']]);
    assert.match(await H.setLodestone(fake({ inv: [{ name: 'compass', count: 1 }] }).agent, fake().skills), /need a lodestone/);
});

await t('brushing: holds the brush on suspicious sand until it gives up its treasure', async () => {
    const f = fake({ inv: [{ name: 'brush', count: 1 }], blocks: { '3,63,0': 'suspicious_sand', '5,63,2': 'suspicious_gravel' } });
    f.bot.activateBlock = async b => { const p = b.position; setTimeout(() => { f.map.set(`${p.x},${p.y},${p.z}`, b.name.replace('suspicious_', '')); f.add(b.name === 'suspicious_sand' ? 'archer_pottery_sherd' : 'emerald'); }, 120); };
    const r = await H.brushSuspicious(f.agent, f.skills, { brushMs: 2000 });
    assert.match(r, /brushed 2 blocks clean and found .*archer pottery sherd.*emerald|found .*emerald.*archer pottery sherd/);
    assert.match(await H.brushSuspicious(fake().agent, fake().skills), /no suspicious sand/);
});

await t('honey: puts a campfire under the hive first, then bottles the honey', async () => {
    const f = fake({ inv: [{ name: 'campfire', count: 1 }, { name: 'glass_bottle', count: 2 }], blocks: { '3,66,0': 'beehive' } });
    f.props.set('3,66,0', { honey_level: 5 });
    f.bot.activateBlock = async b => { if (b.name === 'beehive' && f.bot.heldItem?.name === 'glass_bottle') { f.take('glass_bottle'); f.add('honey_bottle'); } };
    const r = await H.collectHoney(f.agent, f.skills);
    assert.equal(f.map.get('3,64,0'), 'campfire', 'campfire on the ground under the hive');
    assert.match(r, /got 1 honey bottle from the hive/);
    const g = fake({ inv: [{ name: 'glass_bottle', count: 1 }], blocks: { '3,66,0': 'beehive' } });
    g.props.set('3,66,0', { honey_level: 5 });
    assert.match(await H.collectHoney(g.agent, g.skills), /need a campfire under the hive first/);
    assert.equal(g.count('glass_bottle'), 1, 'he left the angry bees alone');
    const h = fake({ blocks: { '3,66,0': 'bee_nest' } });
    h.props.set('3,66,0', { honey_level: 2 });
    assert.match(await H.collectHoney(h.agent, h.skills), /aren't full of honey yet/);
});

await t('commands', async () => {
    const cmds = H.homeLifeCommands({ getSkills: () => ({}) });
    assert.deepEqual(cmds.map(c => c.name), ['!writeBook', '!playMusic', '!dyeSheep', '!makeMap', '!setLodestone', '!brushSuspicious', '!collectHoney']);
});

console.log(`${n} home life tests passed`);
