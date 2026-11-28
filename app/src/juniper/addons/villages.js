// Villages, the way a player looks after one: give jobless villagers work
// stations, find a librarian with the book he wants, build iron golems,
// fight off raids, and cure zombie villagers. He never hits a villager or
// a golem, and he never starts a raid himself.
import { enchantsOf, potionOf } from './magic.js';
import { fightMobs } from './fortress.js';
import { wait, nice, norm, count, has, item, blockNamed, entitiesNamed, entityNamed, goNear, runner, str, craft } from './play_util.js';

export const DEFAULTS = { enabled: true, maxMinutes: 6, rerollTries: 12 };

// minecraft:villager_profession, in registry order
export const PROFESSIONS = ['none', 'armorer', 'butcher', 'cartographer', 'cleric', 'farmer', 'fisherman', 'fletcher',
    'leatherworker', 'librarian', 'mason', 'nitwit', 'shepherd', 'toolsmith', 'weaponsmith'];
export const JOBS = {
    armorer: 'blast_furnace', butcher: 'smoker', cartographer: 'cartography_table', cleric: 'brewing_stand',
    farmer: 'composter', fisherman: 'barrel', fletcher: 'fletching_table', leatherworker: 'cauldron',
    librarian: 'lectern', mason: 'stonecutter', shepherd: 'loom', toolsmith: 'smithing_table', weaponsmith: 'grindstone',
};
export const RAID_MOBS = ['pillager', 'vindicator', 'evoker', 'ravager', 'witch', 'vex', 'illusioner'];

// What job a villager has, from its villager_data.
export function professionOf(bot, e) {
    if (!e) return null;
    const keys = bot.registry?.entitiesByName?.[e.name]?.metadataKeys || [];
    const d = e.metadata?.[keys.indexOf('villager_data')];
    let p = d?.villagerProfession ?? d?.profession ?? d?.professionId;
    if (p && typeof p === 'object') p = p.id ?? p.name;
    if (typeof p === 'number') return PROFESSIONS[p] || 'unknown';
    if (typeof p === 'string') return p.replace(/^minecraft:/, '');
    return null;
}
export const levelOf = (bot, e) => {
    const keys = bot.registry?.entitiesByName?.[e.name]?.metadataKeys || [];
    return Number(e.metadata?.[keys.indexOf('villager_data')]?.level ?? 1);
};
const isBaby = (bot, e) => {
    const keys = bot.registry?.entitiesByName?.[e.name]?.metadataKeys || [];
    return e.metadata?.[keys.indexOf('baby')] === true;
};

function spotNextTo(bot, pos, isProtected) {
    const airy = n => ['air', 'cave_air', 'short_grass', 'tall_grass'].includes(n);
    const base = pos.floored();
    for (const [dx, dz] of [[2, 0], [-2, 0], [0, 2], [0, -2], [2, 1], [1, 2], [-2, -1], [-1, -2], [3, 0], [0, 3]]) {
        const p = base.offset(dx, 0, dz);
        const below = bot.blockAt(p.offset(0, -1, 0))?.name || 'air';
        if (airy(below) || below.includes('water') || below.includes('lava')) continue;
        if (airy(bot.blockAt(p)?.name || 'unknown') && !isProtected(p)) return p;
    }
    return null;
}

export async function giveVillagerJob(agent, skills, job, { isProtected = () => false, waitMs = 15_000 } = {}) {
    const bot = agent.bot;
    const want = norm(job).replace(/s$/, '');
    const ws = JOBS[want];
    if (!ws) return `Which job? ${Object.keys(JOBS).join(', ')}.`;
    const all = entitiesNamed(bot, 'villager', 20).filter(e => !isBaby(bot, e));
    if (!all.length) return 'There is no grown-up villager near you.';
    const v = all.find(e => professionOf(bot, e) === 'none') || null;
    if (!v) return all.some(e => professionOf(bot, e) === null) ? 'You can\'t tell which villagers near you have no job.' : 'Every villager near you already has a job (nitwits in green coats never take one).';
    if (!has(bot, ws) && !(await craft(bot, skills, ws))) return `You need a ${nice(ws)} to make a ${want}, and you couldn't craft one.`;
    const p = spotNextTo(bot, v.position, isProtected);
    if (!p) return 'There is no free spot on the ground next to that villager.';
    await goNear(bot, skills, p, 3);
    if (!(await skills.placeBlock(bot, ws, p.x, p.y, p.z))) return `You couldn't put the ${nice(ws)} down.`;
    const until = Date.now() + waitMs;
    while (Date.now() < until) {
        if (professionOf(bot, bot.entities[v.id] || v) === want) return `You put a ${nice(ws)} down next to a villager, and now it is a ${want}!`;
        await wait(500);
    }
    return `You put a ${nice(ws)} down at ${p.x}, ${p.y}, ${p.z}. A villager without a job should take it soon (they look for work stations during the day).`;
}

// A librarian's book trades, as [{ book, price }].
export async function bookTrades(bot, villager) {
    const win = await bot.openVillager(villager);
    try {
        for (let i = 0; i < 20 && !win.trades; i++) await wait(100);
        return (win.trades || []).filter(t => t.outputItem?.name === 'enchanted_book').map(t => ({
            book: enchantsOf(t.outputItem, bot.registry).map(e => `${nice(e.name)} ${e.lvl}`).join(', ') || 'a book',
            price: t.inputItem1?.count || 0,
            used: (t.nbTradeUses ?? t.uses ?? 0) > 0,
        }));
    } finally { try { win.close(); } catch { } }
}

export async function findLibrarianBook(agent, skills, wanted, { tries = DEFAULTS.rerollTries, interrupted = () => false } = {}) {
    const bot = agent.bot;
    const lib = entitiesNamed(bot, 'villager', 20).find(e => professionOf(bot, e) === 'librarian');
    if (!lib) return 'There is no librarian near you. Put a lectern next to a villager without a job (!giveVillagerJob librarian).';
    const w = norm(wanted).replace(/_/g, ' ');
    const match = list => list.find(t => t.book.toLowerCase().includes(w)) || null;
    let list = await bookTrades(bot, lib);
    let hit = w ? match(list) : list[0];
    if (hit || !w) return hit ? `The librarian sells ${hit.book} for ${hit.price} emeralds.` : 'This librarian sells no enchanted books right now.';
    const lectern = blockNamed(bot, 'lectern', 24);
    if (levelOf(bot, lib) > 1 || list.some(t => t.used) || !lectern || lectern.position.distanceTo(lib.position) > 6) {
        return `The librarian sells ${list.map(t => t.book).join(' and ') || 'no books'}, not ${w}.${levelOf(bot, lib) > 1 || list.some(t => t.used) ? ' Someone already traded with it, so its trades are locked in.' : ''}`;
    }
    // swap the lectern until it offers the book: it only works while nobody has traded with it
    for (let i = 1; i <= tries; i++) {
        if (interrupted()) return;
        const p = lectern.position;
        await goNear(bot, skills, p, 3);
        await skills.breakBlockAt(bot, p.x, p.y, p.z);
        await wait(1500);
        try { await skills.pickupNearbyItems(bot); } catch { }
        if (!has(bot, 'lectern') || !(await skills.placeBlock(bot, 'lectern', p.x, p.y, p.z))) return 'You lost the lectern while swapping it, so you stopped.';
        let back = false;
        for (let t = 0; t < 30 && !back; t++) { await wait(500); back = professionOf(bot, bot.entities[lib.id] || lib) === 'librarian'; }
        if (!back) return 'The villager did not take the lectern back, so you stopped swapping.';
        list = await bookTrades(bot, bot.entities[lib.id] || lib);
        hit = match(list);
        if (hit) return `After ${i} lectern swap${i > 1 ? 's' : ''}, the librarian sells ${hit.book} for ${hit.price} emeralds! Trade with it once to lock that in.`;
    }
    return `You swapped the lectern ${tries} times and it never offered ${w}. It sells ${list.map(t => t.book).join(' and ') || 'no books'} now.`;
}

export async function buildIronGolem(agent, skills, { isProtected = () => false } = {}) {
    const bot = agent.bot;
    if (count(bot, 'iron_block') < 4) return `An iron golem takes 4 iron blocks (36 iron ingots) and a carved pumpkin; you have ${count(bot, 'iron_block')} iron blocks.`;
    if (!has(bot, 'carved_pumpkin')) return 'You need a carved pumpkin: use shears on a pumpkin.';
    const airy = n => ['air', 'cave_air', 'short_grass', 'tall_grass'].includes(n);
    const at = bot.entity.position.floored();
    let base = null;
    for (const [dx, dz] of [[3, 0], [-3, 0], [0, 3], [0, -3], [4, 1], [1, 4]]) {
        const p = at.offset(dx, 0, dz);
        const ground = bot.blockAt(p.offset(0, -1, 0))?.name || 'air';
        if (airy(ground) || ground.includes('water')) continue;
        const cells = [p, p.offset(0, 1, 0), p.offset(1, 1, 0), p.offset(-1, 1, 0), p.offset(0, 2, 0), p.offset(1, 0, 0), p.offset(-1, 0, 0)];
        if (cells.every(c => airy(bot.blockAt(c)?.name || 'unknown') && !isProtected(c))) { base = p; break; }
    }
    if (!base) return 'There is no clear 3 by 3 space next to you for a golem.';
    const parts = [[base, 'iron_block'], [base.offset(0, 1, 0), 'iron_block'], [base.offset(1, 1, 0), 'iron_block'], [base.offset(-1, 1, 0), 'iron_block'], [base.offset(0, 2, 0), 'carved_pumpkin']];
    for (const [p, b] of parts) {
        if (!(await skills.placeBlock(bot, b, p.x, p.y, p.z))) return `You couldn't place the ${nice(b)}, so the golem isn't finished at ${base.x}, ${base.y}, ${base.z}.`;
    }
    await wait(1000);
    return entityNamed(bot, 'iron_golem', 8) ? 'You built an iron golem! It will guard the village.' : 'You placed the golem\'s blocks; if it didn\'t wake up, the arms or head are in the wrong spot.';
}

export async function defendVillage(agent, skills, { interrupted = () => false } = {}) {
    const bot = agent.bot;
    const raiders = entitiesNamed(bot, RAID_MOBS, 48);
    if (!raiders.length) return 'There are no raiders around. A raid starts when someone with Bad Omen walks into a village; you never start one.';
    const r = await fightMobs(agent, skills, RAID_MOBS, 30, { interrupted, cfg: { minHealth: 10 }, waitForSpawn: 20_000 });
    const left = entitiesNamed(bot, RAID_MOBS, 48).length;
    const why = r.why === 'hurt' ? ' You backed off because you got hurt.' : '';
    return `You beat ${r.kills} raiders${left ? `; ${left} are still around` : ' and the village is safe for now'}.${why}`;
}

export async function cureZombieVillager(agent, skills) {
    const bot = agent.bot;
    const z = entityNamed(bot, 'zombie_villager', 16);
    if (!z) return 'There is no zombie villager near you.';
    const potion = bot.inventory.items().find(i => i.name === 'splash_potion' && /weakness/.test(potionOf(i) || ''));
    if (!potion) return 'You need a splash potion of weakness (a fermented spider eye in a water potion, then gunpowder) and a golden apple.';
    if (!has(bot, 'golden_apple')) return 'You need a golden apple too (8 gold ingots around an apple).';
    await goNear(bot, skills, z.position, 3);
    await bot.equip(potion, 'hand');
    await bot.lookAt(z.position.offset(0, 1, 0), true);
    bot.activateItem();
    await wait(1200);
    await bot.equip(item(bot, 'golden_apple'), 'hand');
    const target = bot.entities[z.id] || z;
    await bot.lookAt(target.position.offset(0, 1, 0), true);
    const before = count(bot, 'golden_apple');
    try { await bot.activateEntity(target); } catch { }
    await wait(800);
    agent.juniperCuring = { id: z.id, until: Date.now() + 6 * 60_000 }; // leave it alone while it shakes
    (globalThis.juniperSpared ??= new Map()).set(z.id, agent.juniperCuring.until);
    if (count(bot, 'golden_apple') < before) return 'You fed it the golden apple and it started shaking! In 2 to 5 minutes it turns back into a villager. Keep it out of the sun and don\'t hit it.';
    return 'You threw the potion, but it didn\'t take the golden apple. It has to have Weakness first; try again with another potion.';
}

export const VILLAGE_HINT = 'Villages: !giveVillagerJob puts a work station by a villager without a job (lectern for a librarian, composter for a farmer...), !findLibrarianBook looks for an enchanted book and swaps the lectern until the librarian sells it, !buildIronGolem (4 iron blocks and a carved pumpkin), !defendVillage fights raiders, !cureZombieVillager (splash potion of weakness, then a golden apple). Never hit villagers or golems.';

export function villageCommands({ getSkills, isProtectedPos = () => false, cfg = DEFAULTS }) {
    const c = { ...DEFAULTS, ...cfg };
    const run = runner(c.maxMinutes);
    return [{
        name: '!giveVillagerJob',
        description: 'Give a villager without a job its work station so it takes that job: librarian, farmer, armorer, toolsmith, weaponsmith, cleric, fletcher, cartographer, fisherman, butcher, mason, shepherd or leatherworker.',
        params: { 'job': str('Which job, like "librarian".') },
        perform: (agent, job) => run(agent, 'action:giveVillagerJob', () => giveVillagerJob(agent, getSkills(), job, { isProtected: isProtectedPos }), 3)
    }, {
        name: '!findLibrarianBook',
        description: 'Look at a librarian\'s enchanted books, and if it doesn\'t sell the one you want yet (and nobody traded with it), swap its lectern until it does.',
        params: { 'enchantment': str('The book you want, like "mending" or "efficiency", or "" to just look.') },
        perform: (agent, e) => run(agent, 'action:findLibrarianBook', i => findLibrarianBook(agent, getSkills(), e, { tries: c.rerollTries, interrupted: i }))
    }, {
        name: '!buildIronGolem',
        description: 'Build an iron golem: 4 iron blocks in a T and a carved pumpkin on top. It guards villages and drops iron.',
        perform: agent => run(agent, 'action:buildIronGolem', () => buildIronGolem(agent, getSkills(), { isProtected: isProtectedPos }), 2)
    }, {
        name: '!defendVillage',
        description: 'Fight the raiders (pillagers, vindicators, evokers, ravagers, witches) attacking a village. Stops when you get hurt.',
        perform: agent => run(agent, 'action:defendVillage', i => defendVillage(agent, getSkills(), { interrupted: i }), 10)
    }, {
        name: '!cureZombieVillager',
        description: 'Cure a zombie villager: throw a splash potion of weakness at it, then feed it a golden apple.',
        perform: agent => run(agent, 'action:cureZombieVillager', () => cureZombieVillager(agent, getSkills()), 2)
    }];
}
