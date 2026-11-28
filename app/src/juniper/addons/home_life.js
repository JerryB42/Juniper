// Home life, the small things a player does around the house: write a book
// and set it on a lectern, play a music disc, dye sheep, make a map, point a
// compass at a lodestone, brush suspicious sand for pottery sherds, and take
// honey from a hive with a campfire under it so the bees stay calm.
import { wait, nice, norm, count, has, item, blockNamed, blocksNamed, entitiesNamed, prop, goNear, runner, str, craft, freeSpotNear, bag, gained } from './play_util.js';

export const DEFAULTS = { enabled: true, maxMinutes: 4, pageChars: 240, maxPages: 50 };

const DYES = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black'];

// ---------------------------------------------------------------- books
// Split his writing into pages, breaking at spaces.
export function toPages(text, chars = DEFAULTS.pageChars, max = DEFAULTS.maxPages) {
    const words = String(text || '').replace(/\r/g, '').split(/(\s+)/);
    const pages = [];
    let cur = '';
    for (const w of words) {
        if ((cur + w).length > chars) {
            if (cur.trim()) pages.push(cur.trimEnd());
            cur = w.trimStart();
            while (cur.length > chars) { pages.push(cur.slice(0, chars)); cur = cur.slice(chars); }
        } else cur += w;
    }
    if (cur.trim()) pages.push(cur.trimEnd());
    return pages.slice(0, max);
}

export async function writeBook(agent, skills, title, text, { onLectern = true, cfg = DEFAULTS, isProtected = () => false } = {}) {
    const bot = agent.bot;
    const pages = toPages(text, cfg.pageChars, cfg.maxPages);
    if (!pages.length) return 'What do you want to write in it?';
    if (!has(bot, 'writable_book') && !(await craft(bot, skills, 'writable_book'))) return 'You need a book and quill: a book, an ink sac and a feather.';
    const book = item(bot, 'writable_book');
    const name = String(title || 'My Book').slice(0, 32);
    try { await bot.signBook(book.slot, pages, bot.username, name); } catch (e) { return `You couldn't finish the book: ${e.message}`; }
    await wait(500);
    const done = item(bot, 'written_book');
    if (!done) return 'You wrote the book, but it didn\'t sign. Try again.';
    let where = '';
    if (onLectern) {
        let lectern = blockNamed(bot, 'lectern', 12);
        if (lectern && String(prop(lectern, 'has_book')) === 'true') lectern = null;
        if (!lectern && has(bot, 'lectern')) {
            const p = freeSpotNear(bot, { isProtected });
            if (p && await skills.placeBlock(bot, 'lectern', p.x, p.y, p.z)) lectern = bot.blockAt(p);
        }
        if (lectern) {
            await goNear(bot, skills, lectern.position, 3);
            await bot.equip(done, 'hand');
            try { await bot.activateBlock(bot.blockAt(lectern.position)); where = ' and set it open on a lectern for others to read'; } catch { }
        }
    }
    return `You wrote "${name}" (${pages.length} page${pages.length === 1 ? '' : 's'})${where}.`;
}

// ---------------------------------------------------------------- music, dye, maps
export async function playMusic(agent, skills, which = '', { isProtected = () => false } = {}) {
    const bot = agent.bot;
    const discs = bot.inventory.items().filter(i => i.name.startsWith('music_disc_'));
    const w = norm(which);
    const disc = (w && discs.find(d => d.name.includes(w))) || discs[0];
    if (!disc) return 'You have no music discs. Creepers drop them when a skeleton shoots them, and some chests have them.';
    let box = blockNamed(bot, 'jukebox', 16);
    if (!box && (has(bot, 'jukebox') || await craft(bot, skills, 'jukebox'))) {
        const p = freeSpotNear(bot, { isProtected });
        if (p && await skills.placeBlock(bot, 'jukebox', p.x, p.y, p.z)) box = bot.blockAt(p);
    }
    if (!box) return 'You need a jukebox (8 planks around a diamond).';
    await goNear(bot, skills, box.position, 3);
    if (String(prop(box, 'has_record')) === 'true') { await bot.activateBlock(bot.blockAt(box.position)); await wait(500); } // take the old one out
    await bot.equip(disc, 'hand');
    await bot.activateBlock(bot.blockAt(box.position));
    return `You put ${nice(disc.name.replace('music_disc_', ''))} in the jukebox. Music!`;
}

export async function dyeSheep(agent, skills, color, { interrupted = () => false } = {}) {
    const bot = agent.bot;
    const c = norm(color).replace(/_dye$/, '');
    if (!DYES.includes(c)) return `Which color? ${DYES.map(nice).join(', ')}.`;
    const dye = `${c}_dye`;
    if (!has(bot, dye) && !(await craft(bot, skills, dye))) return `You need ${nice(dye)}.`;
    const sheep = entitiesNamed(bot, 'sheep', 16);
    if (!sheep.length) return 'There are no sheep near you.';
    let n = 0;
    for (const s of sheep) {
        if (interrupted() || !has(bot, dye)) break;
        const before = count(bot, dye);
        await goNear(bot, skills, s.position, 2);
        await bot.equip(item(bot, dye), 'hand');
        try { await bot.activateEntity(bot.entities[s.id] || s); } catch { }
        await wait(300);
        if (count(bot, dye) < before) n++;
    }
    return n ? `You dyed ${n} sheep ${nice(c)}. Their wool comes off ${nice(c)} now, and it grows back that color.` : 'The sheep didn\'t take the dye (maybe they are that color already).';
}

export async function makeMap(agent, skills) {
    const bot = agent.bot;
    if (!has(bot, 'map') && !(await craft(bot, skills, 'map'))) return 'An empty map takes 8 paper around a compass.';
    await bot.equip(item(bot, 'map'), 'hand');
    bot.activateItem();
    await wait(1000);
    if (!has(bot, 'filled_map')) return 'You tried the map, but it stayed empty.';
    const p = bot.entity.position;
    return `You made a map of the land around ${Math.round(p.x)}, ${Math.round(p.z)}. It fills in as you walk. Put it in an item frame on a wall to hang it up.`;
}

export async function setLodestone(agent, skills, { isProtected = () => false } = {}) {
    const bot = agent.bot;
    if (!has(bot, 'compass') && !(await craft(bot, skills, 'compass'))) return 'You need a compass (4 iron ingots around redstone).';
    let stone = blockNamed(bot, 'lodestone', 12);
    if (!stone && (has(bot, 'lodestone') || await craft(bot, skills, 'lodestone'))) {
        const p = freeSpotNear(bot, { isProtected });
        if (p && await skills.placeBlock(bot, 'lodestone', p.x, p.y, p.z)) stone = bot.blockAt(p);
    }
    if (!stone) return 'You need a lodestone (chiseled stone bricks around an iron ingot).';
    await goNear(bot, skills, stone.position, 3);
    await bot.equip(item(bot, 'compass'), 'hand');
    await bot.activateBlock(bot.blockAt(stone.position));
    const p = stone.position;
    return `Your compass now points to the lodestone at ${p.x}, ${p.y}, ${p.z}, so you can always find your way back to it.`;
}

// ---------------------------------------------------------------- brushing and honey
export async function brushSuspicious(agent, skills, { interrupted = () => false, brushMs = 6000 } = {}) {
    const bot = agent.bot;
    const blocks = blocksNamed(bot, ['suspicious_sand', 'suspicious_gravel'], 24, 8);
    if (!blocks.length) return 'There is no suspicious sand or gravel near you. It is in desert wells and temples, ocean ruins and trail ruins.';
    if (!has(bot, 'brush') && !(await craft(bot, skills, 'brush'))) return 'You need a brush: a feather, a copper ingot and a stick.';
    const before = bag(bot);
    let done = 0;
    for (const b of blocks) {
        if (interrupted() || !has(bot, 'brush')) break;
        await goNear(bot, skills, b.position, 2);
        await bot.equip(item(bot, 'brush'), 'hand');
        await bot.lookAt(b.position.offset(0.5, 0.5, 0.5), true);
        try { await bot.activateBlock(bot.blockAt(b.position)); } catch { continue; }
        // hold the brush on it while it uncovers what's inside
        const until = Date.now() + brushMs;
        while (Date.now() < until && /^suspicious_/.test(bot.blockAt(b.position)?.name || '')) {
            await bot.lookAt(b.position.offset(0.5, 0.5, 0.5), true);
            await wait(250);
        }
        try { bot.deactivateItem(); } catch { }
        if (!/^suspicious_/.test(bot.blockAt(b.position)?.name || '')) done++;
        await wait(400);
        try { await skills.pickupNearbyItems(bot); } catch { }
    }
    const got = gained(before, bag(bot));
    return done ? `You brushed ${done} block${done === 1 ? '' : 's'} clean${got.length ? ` and found ${got.join(', ')}` : ''}. Four pottery sherds (or bricks) make a decorated pot.` : 'You brushed, but nothing came out. Hold still while brushing; moving breaks the sand.';
}

function campfireUnder(bot, hive) {
    for (let dy = 1; dy <= 5; dy++) {
        const n = bot.blockAt(hive.position.offset(0, -dy, 0))?.name || '';
        if (n === 'campfire' || n === 'soul_campfire') return true;
        if (n !== 'air' && n !== 'cave_air') return false;
    }
    return false;
}

export async function collectHoney(agent, skills) {
    const bot = agent.bot;
    const hives = blocksNamed(bot, ['beehive', 'bee_nest'], 24, 8);
    if (!hives.length) return 'There are no bee hives or nests near you.';
    const full = hives.find(h => Number(prop(h, 'honey_level')) >= 5);
    if (!full) return 'The hives near you aren\'t full of honey yet. They drip when they are ready.';
    if (!campfireUnder(bot, full)) {
        // a campfire under it keeps the bees calm
        let ground = null;
        for (let dy = 1; dy <= 5; dy++) {
            const p = full.position.offset(0, -dy, 0);
            const n = bot.blockAt(p)?.name || '';
            if (n !== 'air' && n !== 'cave_air') break;
            if (!['air', 'cave_air', 'short_grass'].includes(bot.blockAt(p.offset(0, -1, 0))?.name || 'air')) { ground = p; break; }
        }
        if (!ground) return 'There is no spot under the hive for a campfire, and without one the bees would sting you. Leave this one.';
        if (!has(bot, 'campfire') && !(await craft(bot, skills, 'campfire'))) return 'You need a campfire under the hive first, or the bees will sting you (sticks, coal and logs make one).';
        await goNear(bot, skills, ground, 3);
        if (!(await skills.placeBlock(bot, 'campfire', ground.x, ground.y, ground.z))) return 'You couldn\'t put a campfire under the hive, so you left the bees alone.';
    }
    const tool = has(bot, 'glass_bottle') ? 'glass_bottle' : has(bot, 'shears') ? 'shears' : null;
    if (!tool) return 'You need a glass bottle (for honey) or shears (for honeycomb).';
    const before = bag(bot);
    await goNear(bot, skills, full.position, 3);
    await bot.equip(item(bot, tool), 'hand');
    await bot.activateBlock(bot.blockAt(full.position));
    await wait(600);
    try { await skills.pickupNearbyItems(bot); } catch { }
    const got = gained(before, bag(bot));
    return got.length ? `You got ${got.join(', ')} from the hive, and the bees stayed calm thanks to the campfire.` : 'You tried the hive but got nothing.';
}

export const HOME_LIFE_HINT = 'Home life: !writeBook("title", "text") writes a book and sets it on a lectern, !playMusic puts a disc in a jukebox, !dyeSheep("blue"), !makeMap, !setLodestone points your compass at a lodestone, !brushSuspicious brushes suspicious sand or gravel for sherds, !collectHoney takes honey or honeycomb with a campfire under the hive. Banners, bookshelves, flower pots, lanterns and dyes are all !craftRecipe.';

export function homeLifeCommands({ getSkills, isProtectedPos = () => false, cfg = DEFAULTS }) {
    const c = { ...DEFAULTS, ...cfg };
    const run = runner(c.maxMinutes);
    return [{
        name: '!writeBook',
        description: 'Write a book (a diary page, a story, a guide for Kai) and set it on a lectern. Needs a book and quill or what makes one.',
        params: { 'title': str('The title.'), 'text': str('What you write in it.') },
        perform: (agent, title, text) => run(agent, 'action:writeBook', () => writeBook(agent, getSkills(), title, text, { cfg: c, isProtected: isProtectedPos }), 2)
    }, {
        name: '!playMusic',
        description: 'Put a music disc in a jukebox near you (placing your own if there is none).',
        params: { 'disc': str('Which disc, like "cat", or "" for any.') },
        perform: (agent, disc) => run(agent, 'action:playMusic', () => playMusic(agent, getSkills(), disc, { isProtected: isProtectedPos }), 2)
    }, {
        name: '!dyeSheep',
        description: 'Dye the sheep near you a color, so their wool comes off that color.',
        params: { 'color': str('The color, like "blue".') },
        perform: (agent, color) => run(agent, 'action:dyeSheep', i => dyeSheep(agent, getSkills(), color, { interrupted: i }))
    }, {
        name: '!makeMap',
        description: 'Make a map of the land around you (8 paper and a compass).',
        perform: agent => run(agent, 'action:makeMap', () => makeMap(agent, getSkills()), 2)
    }, {
        name: '!setLodestone',
        description: 'Put a lodestone down and point your compass at it, so it always leads you back there.',
        perform: agent => run(agent, 'action:setLodestone', () => setLodestone(agent, getSkills(), { isProtected: isProtectedPos }), 2)
    }, {
        name: '!brushSuspicious',
        description: 'Brush suspicious sand or gravel near you (in ruins and temples) for pottery sherds and old treasures. Needs a brush.',
        perform: agent => run(agent, 'action:brushSuspicious', i => brushSuspicious(agent, getSkills(), { interrupted: i }))
    }, {
        name: '!collectHoney',
        description: 'Take honey (glass bottle) or honeycomb (shears) from a full bee hive, with a campfire under it so the bees stay calm.',
        perform: agent => run(agent, 'action:collectHoney', () => collectHoney(agent, getSkills()), 2)
    }];
}
