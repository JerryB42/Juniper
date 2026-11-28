// Enchanting, anvils, grindstones and brewing, done the way a player does
// them: stand at the block, put the items in its slots, and take the result.
// Nothing here spends anything he did not choose to spend: he picks what to
// enchant, combine, clean or brew, and what XP and lapis it costs is his.

export const DEFAULTS = { enabled: true, maxMinutes: 4, brewMinutes: 6 };

const wait = ms => new Promise(r => setTimeout(r, ms));
const norm = s => String(s || '').toLowerCase().trim().replace(/\s+/g, '_');
const count = (bot, name) => bot.inventory.items().filter(i => i.name === name).reduce((a, i) => a + i.count, 0);
const ANVILS = ['anvil', 'chipped_anvil', 'damaged_anvil'];
const TIERS = ['netherite', 'diamond', 'iron', 'golden', 'stone', 'wooden', 'chainmail', 'leather', 'turtle'];

// Which of his items does "pickaxe" or "iron sword" mean? Exact name first,
// then the best tier of that kind. skip(item) leaves out ones that won't do.
export function pickItem(items, query, skip = () => false) {
    const q = norm(query);
    if (!q) return null;
    const ok = items.filter(i => i && !skip(i));
    const exact = ok.find(i => i.name === q);
    if (exact) return exact;
    const hits = ok.filter(i => i.name.endsWith('_' + q) || i.name.includes(q));
    const rank = n => { const t = TIERS.findIndex(t => n.startsWith(t + '_')); return t < 0 ? TIERS.length : t; };
    return hits.sort((a, b) => rank(a.name) - rank(b.name))[0] || null;
}

// Its enchantments as [{ name, lvl }]. In 1.21 they are item components
// ({ enchantments: [{ id, level }] }); books keep theirs as stored_enchantments.
export const enchantsOf = (item, registry = null) => {
    if (!item) return [];
    const named = id => {
        const r = registry || item.registry;
        const e = r?.enchantments?.[id] || r?.enchantmentsArray?.find?.(x => x.id === id);
        return e?.name || null;
    };
    const fromComponent = c => {
        const list = Array.isArray(c?.data) ? c.data : c?.data?.enchantments;
        return Array.isArray(list) ? list.map(e => ({ name: e.name ?? named(e.id) ?? String(e.id), lvl: e.lvl ?? e.level ?? 1 })) : [];
    };
    const m = item.componentMap;
    if (m?.get) {
        const out = [...fromComponent(m.get('enchantments')), ...fromComponent(m.get('stored_enchantments'))];
        if (out.length || m.size) return out;
    }
    try {
        const e = item.enchants;
        if (Array.isArray(e)) return e;
        if (Array.isArray(e?.enchantments)) return fromComponent({ data: e });
    } catch { }
    return [];
};

// ---------------------------------------------------------------- potions
// Potion ids in the 1.21 potion registry, in order.
export const POTION_IDS = ['water', 'mundane', 'thick', 'awkward', 'night_vision', 'long_night_vision', 'invisibility', 'long_invisibility',
    'leaping', 'long_leaping', 'strong_leaping', 'fire_resistance', 'long_fire_resistance', 'swiftness', 'long_swiftness', 'strong_swiftness',
    'slowness', 'long_slowness', 'strong_slowness', 'turtle_master', 'long_turtle_master', 'strong_turtle_master', 'water_breathing',
    'long_water_breathing', 'healing', 'strong_healing', 'harming', 'strong_harming', 'poison', 'long_poison', 'strong_poison',
    'regeneration', 'long_regeneration', 'strong_regeneration', 'strength', 'long_strength', 'strong_strength', 'weakness', 'long_weakness',
    'luck', 'slow_falling', 'long_slow_falling', 'wind_charged', 'weaving', 'oozing', 'infested'];

export function potionOf(item) {
    if (!item || !['potion', 'splash_potion', 'lingering_potion'].includes(item.name)) return null;
    const c = item.componentMap?.get?.('potion_contents')?.data;
    const id = c?.potionId;
    if (typeof id === 'number') return POTION_IDS[id] || 'unknown';
    return item.componentMap ? 'water' : 'unknown'; // a plain bottle carries no id
}

// How to get each potion: what goes in after the awkward potion, in order.
export const RECIPES = {
    night_vision: ['golden_carrot'], invisibility: ['golden_carrot', 'fermented_spider_eye'],
    swiftness: ['sugar'], slowness: ['sugar', 'fermented_spider_eye'], fire_resistance: ['magma_cream'],
    healing: ['glistering_melon_slice'], harming: ['glistering_melon_slice', 'fermented_spider_eye'], strength: ['blaze_powder'],
    leaping: ['rabbit_foot'], water_breathing: ['pufferfish'], regeneration: ['ghast_tear'], slow_falling: ['phantom_membrane'],
    poison: ['spider_eye'], turtle_master: ['turtle_helmet'],
    weakness: null, // straight from water bottles with a fermented spider eye
};
export const MODIFIERS = { longer: 'redstone', stronger: 'glowstone_dust', splash: 'gunpowder' };
const ALIASES = { fire_res: 'fire_resistance', speed: 'swiftness', jump: 'leaping', heal: 'healing', health: 'healing', regen: 'regeneration', invisible: 'invisibility', breathing: 'water_breathing', night: 'night_vision' };

export function brewSteps(potion, modifier = '') {
    let p = norm(potion).replace(/^potion_of_/, '').replace(/_potion$/, '');
    p = ALIASES[p] || p;
    if (!(p in RECIPES)) return null;
    const steps = p === 'weakness' ? ['fermented_spider_eye'] : ['nether_wart', ...RECIPES[p]];
    const m = MODIFIERS[norm(modifier)];
    if (m) steps.push(m);
    return { potion: p, steps };
}

// ---------------------------------------------------------------- helpers
const near = (bot, names, d = 24) => bot.findBlock({ matching: b => names.includes(b.name), maxDistance: d });
async function goNear(bot, skills, block) {
    const p = block.position;
    if (bot.entity.position.distanceTo(p.offset(0.5, 0.5, 0.5)) > 3.5) await skills.goToPosition(bot, p.x, p.y, p.z, 2);
}
const inWin = (win, name, filter = () => true) => win.slots.slice(win.inventoryStart, win.inventoryEnd).find(i => i && i.name === name && filter(i)) || null;
async function putCount(bot, win, name, slot, n = 1) {
    const it = inWin(win, name);
    if (!it) return false;
    await bot.transfer({ window: win, itemType: it.type, metadata: null, count: Math.min(n, it.count), sourceStart: win.inventoryStart, sourceEnd: win.inventoryEnd, destStart: slot, destEnd: slot + 1 });
    return true;
}
async function takeBack(bot, win, slots) {
    for (const s of slots) if (win.slots[s]) { try { await bot.putAway(s); } catch { } }
}
const withTimeout = (p, ms, msg) => Promise.race([p, wait(ms).then(() => { throw new Error(msg); })]);
const enchantName = (bot, id) => {
    const e = bot.registry?.enchantments?.[id] || bot.registry?.enchantmentsArray?.find?.(x => x.id === id);
    return e ? (e.displayName || e.name).replace(/_/g, ' ') : null;
};
const roman = n => ['', 'I', 'II', 'III', 'IV', 'V'][n] || String(n);

// Of the table's three offers, the best one he can pay for (levels and lapis).
export function bestOffer(offers, xpLevel, lapis) {
    let best = null;
    offers.forEach((o, i) => { if (o.level > 0 && o.level <= xpLevel && lapis >= i + 1) best = { choice: i, ...o }; });
    return best;
}

// ---------------------------------------------------------------- enchanting
export async function enchantItem(agent, skills, query) {
    const bot = agent.bot;
    const table = near(bot, ['enchanting_table']);
    if (!table) return 'There is no enchanting table near you. You can craft one from a book, 2 diamonds and 4 obsidian.';
    const lapis = count(bot, 'lapis_lazuli');
    if (!lapis) return 'You need lapis lazuli to enchant.';
    const xp = bot.experience?.level ?? 0;
    if (xp < 1) return 'You have no experience levels yet. Mining, smelting, breeding and fighting give you XP.';
    const item = pickItem(bot.inventory.items(), query, i => enchantsOf(i, bot.registry).length > 0);
    if (!item) return `You have no unenchanted ${query} to enchant.`;
    await goNear(bot, skills, table);
    const win = await bot.openEnchantmentTable(table);
    try {
        const w = inWin(win, item.name, i => !enchantsOf(i, bot.registry).length);
        if (!w) return `Your ${item.name.replace(/_/g, ' ')} went missing.`;
        const ready = new Promise(r => win.once('ready', r));
        await win.putTargetItem(w);
        await putCount(bot, win, 'lapis_lazuli', 1, 3);
        await Promise.race([ready, wait(4000)]);
        await wait(300);
        const offers = win.enchantments.map(e => ({ level: e.level, hint: e.expected?.enchant, hintLevel: e.expected?.level }));
        const best = bestOffer(offers, xp, lapis);
        if (!best) {
            await takeBack(bot, win, [0, 1]);
            if (offers.every(o => o.level <= 0)) return `The table can't enchant ${item.name.replace(/_/g, ' ')}.`;
            const cheapest = Math.min(...offers.filter(o => o.level > 0).map(o => o.level));
            return `The cheapest enchantment needs level ${cheapest} and you are level ${xp}. Bookshelves around the table make the enchantments stronger but cost more.`;
        }
        const got = await withTimeout(win.enchant(best.choice), 6000, 'The table did not answer.');
        await wait(300);
        await takeBack(bot, win, [0, 1]);
        const list = enchantsOf(got, bot.registry).map(e => `${(e.name || '').replace(/_/g, ' ')} ${roman(e.lvl)}`).filter(s => s.trim()).join(', ');
        const hint = enchantName(bot, best.hint);
        return `You enchanted your ${item.name.replace(/_/g, ' ')} (it cost ${best.choice + 1} levels and ${best.choice + 1} lapis)` +
            (list ? `: ${list}.` : hint ? `. It has ${hint} ${roman(best.hintLevel)} and maybe more.` : '.');
    } finally { try { win.close(); } catch { } }
}

// ---------------------------------------------------------------- anvil
export async function useAnvil(agent, skills, first, second, newName) {
    const bot = agent.bot;
    const anvil = near(bot, ANVILS);
    if (!anvil) return 'There is no anvil near you. You can craft one from 3 iron blocks and 4 iron ingots.';
    const a = pickItem(bot.inventory.items(), first);
    if (!a) return `You don't have ${first}.`;
    const name = String(newName || '').trim().slice(0, 35);
    const b = second && norm(second) !== 'none' ? pickItem(bot.inventory.items().filter(i => i !== a), second) : null;
    if (second && norm(second) !== 'none' && !b) return `You don't have ${second}.`;
    if (!b && !name) return 'Tell the anvil what to do: a second item to combine (like an enchanted book or a matching tool to repair), or a new name.';
    await goNear(bot, skills, anvil);
    const win = await bot.openAnvil(anvil);
    const levelBefore = bot.experience?.level ?? 0;
    try {
        if (b) await withTimeout(win.combine(a, b, name || undefined), 15000, 'The anvil did not answer.');
        else await withTimeout(win.rename(a, name), 15000, 'The anvil did not answer.');
    } catch (e) {
        await takeBack(bot, win, [0, 1, 2]);
        const m = String(e?.message || e);
        if (/xp/i.test(m)) return 'You don\'t have enough XP levels for that on the anvil.';
        if (/anvil-able|valid rename/i.test(m)) return 'The anvil can\'t do that with those items.';
        return `The anvil didn't work: ${m}`;
    } finally { try { win.close(); } catch { } }
    const cost = Math.max(0, levelBefore - (bot.experience?.level ?? 0));
    return (b ? `You combined your ${a.name.replace(/_/g, ' ')} with ${b.name.replace(/_/g, ' ')}` : `You named your ${a.name.replace(/_/g, ' ')} "${name}"`) +
        (b && name ? ` and named it "${name}"` : '') + (cost ? ` (${cost} levels).` : '.');
}

// ---------------------------------------------------------------- grindstone
export async function useGrindstone(agent, skills, query) {
    const bot = agent.bot;
    const stone = near(bot, ['grindstone']);
    if (!stone) return 'There is no grindstone near you. You can craft one from 2 sticks, a stone slab and 2 planks.';
    const item = pickItem(bot.inventory.items(), query, i => !enchantsOf(i, bot.registry).length && i.name !== 'enchanted_book');
    if (!item) return `You have no enchanted ${query}.`;
    await goNear(bot, skills, stone);
    const win = await bot.openBlock(stone);
    try {
        const w = inWin(win, item.name, i => enchantsOf(i, bot.registry).length > 0 || i.name === 'enchanted_book');
        if (!w) return 'That item went missing.';
        await bot.moveSlotItem(w.slot, 0);
        for (let t = 0; t < 12 && !win.slots[2]; t++) await wait(250);
        if (!win.slots[2]) { await takeBack(bot, win, [0]); return 'The grindstone had nothing to take off (curses stay on).'; }
        await bot.putAway(2);
        await wait(200);
        await takeBack(bot, win, [0, 1]);
    } finally { try { win.close(); } catch { } }
    return `The grindstone took the enchantments off your ${item.name.replace(/_/g, ' ')} and gave you a little XP back.`;
}

// ---------------------------------------------------------------- brewing
async function fillBottles(bot, skills, n, interrupted) {
    const water = bot.findBlock({ matching: b => b.name === 'water' && (b.metadata ?? 0) === 0, maxDistance: 24 });
    if (!water) return 0;
    await skills.goToPosition(bot, water.position.x, water.position.y + 1, water.position.z, 3);
    let filled = 0;
    for (let i = 0; i < n && !interrupted(); i++) {
        const bottle = bot.inventory.items().find(x => x.name === 'glass_bottle');
        if (!bottle) break;
        await bot.equip(bottle, 'hand');
        await bot.lookAt(water.position.offset(0.5, 0.9, 0.5), true);
        const before = count(bot, 'potion');
        bot.activateItem();
        for (let t = 0; t < 8 && count(bot, 'potion') === before; t++) await wait(150);
        if (count(bot, 'potion') > before) filled++;
    }
    return filled;
}

export async function brewPotion(agent, skills, potion, modifier, { interrupted = () => false } = {}) {
    const bot = agent.bot;
    const plan = brewSteps(potion, modifier);
    if (!plan) return `You don't know a recipe for ${potion}. You know: ${Object.keys(RECIPES).join(', ').replace(/_/g, ' ')}.`;
    const missing = [...new Set(plan.steps)].filter(s => count(bot, s) < plan.steps.filter(x => x === s).length);
    if (missing.length) return `To brew ${plan.potion.replace(/_/g, ' ')} you still need: ${missing.join(', ').replace(/_/g, ' ')}.`;
    const stand = near(bot, ['brewing_stand']);
    if (!stand) return 'There is no brewing stand near you. You can craft one from a blaze rod and 3 cobblestone.';
    // three water bottles, filled fresh unless he already carries some
    const isWater = i => potionOf(i) === 'water';
    let waterCount = bot.inventory.items().filter(isWater).length;
    if (waterCount < 3 && count(bot, 'glass_bottle')) waterCount += await fillBottles(bot, skills, 3 - waterCount, interrupted);
    if (!waterCount) return 'You need water bottles: fill glass bottles at water (craft 3 bottles from 3 glass).';
    await goNear(bot, skills, stand);
    const win = await bot.openBlock(stand);
    try {
        if (win.slots[0] || win.slots[1] || win.slots[2] || win.slots[3]) return 'Someone left things in that brewing stand, so you left it alone.';
        let placed = 0;
        for (let s = 0; s < 3; s++) {
            const w = inWin(win, 'potion', isWater);
            if (!w) break;
            await bot.moveSlotItem(w.slot, s);
            placed++;
        }
        if (!placed) return 'Your water bottles went missing.';
        if (!win.slots[4] && count(bot, 'blaze_powder')) await putCount(bot, win, 'blaze_powder', 4, 1);
        for (const step of plan.steps) {
            if (interrupted()) break;
            if (!(await putCount(bot, win, step, 3, 1))) return `You ran out of ${step.replace(/_/g, ' ')}.`;
            let done = false;
            for (let t = 0; t < 30 && !interrupted(); t++) {
                await wait(1000);
                if (!win.slots[3]) { done = true; break; }
            }
            if (!done) {
                await takeBack(bot, win, [3]);
                return interrupted() ? 'You stopped brewing.' : `Nothing happened when you added ${step.replace(/_/g, ' ')}. The stand needs blaze powder as fuel, or that does not work on these bottles.`;
            }
            await wait(300);
        }
    } finally {
        await takeBack(bot, win, [0, 1, 2, 3]);
        try { win.close(); } catch { }
    }
    const kind = norm(modifier) === 'splash' ? 'splash potions' : 'potions';
    return `You brewed ${kind} of ${plan.potion.replace(/_/g, ' ')}. Drink one with !consume("potion") when you need it.`;
}

export const MAGIC_HINT = 'Enchanting and potions: !enchantItem at an enchanting table (costs lapis and XP levels; bookshelves around the table give stronger enchantments), !useAnvil to put an enchanted book on a tool, repair two matching tools or name something, !useGrindstone to take enchantments off for a little XP, and !brewPotion at a brewing stand (water bottles, nether wart, blaze powder as fuel). Night vision helps in the dark.';

export function magicPromptLine(bot) {
    const lvl = bot?.experience?.level ?? 0;
    return lvl > 0 ? `You have ${lvl} XP level${lvl === 1 ? '' : 's'}.` : '';
}

export function magicCommands({ getSkills, cfg = DEFAULTS }) {
    const c = { ...DEFAULTS, ...cfg };
    const run = async (agent, label, fn, minutes = c.maxMinutes) => {
        let out = null;
        const r = await agent.actions.runAction(label, async () => { out = await fn(() => !!agent.bot.interrupt_code); }, { timeout: minutes });
        if (r?.interrupted && !r?.timedout) return;
        if (r?.timedout) return 'That took a long time, so you stopped.';
        return out ?? r?.message;
    };
    const str = d => ({ type: 'string', description: d });
    return [{
        name: '!enchantItem',
        description: 'Enchant a tool, weapon, armor piece or book at a nearby enchanting table with lapis and XP levels. You get the best enchantment you can pay for.',
        params: { 'item': str('What to enchant, like "pickaxe", "iron sword", "boots" or "book".') },
        perform: (agent, item) => run(agent, 'action:enchantItem', () => enchantItem(agent, getSkills(), item))
    }, {
        name: '!useAnvil',
        description: 'Use a nearby anvil: combine an item with a second one (an enchanted book, or a matching damaged tool to repair it), and/or give it a name. Costs XP levels.',
        params: { 'item': str('The item to work on.'), 'second': str('The second item, or "none" to only rename.'), 'name': str('A new name, or "" to keep its name.') },
        perform: (agent, item, second, name) => run(agent, 'action:useAnvil', () => useAnvil(agent, getSkills(), item, second, name))
    }, {
        name: '!useGrindstone',
        description: 'Take the enchantments off an item at a nearby grindstone, for a little XP back.',
        params: { 'item': str('The enchanted item.') },
        perform: (agent, item) => run(agent, 'action:useGrindstone', () => useGrindstone(agent, getSkills(), item))
    }, {
        name: '!brewPotion',
        description: 'Brew up to 3 potions at a nearby brewing stand: night vision, invisibility, swiftness, slowness, fire resistance, healing, harming, strength, leaping, water breathing, regeneration, slow falling, poison, turtle master or weakness. You need glass bottles (filled at water), nether wart, the ingredient and blaze powder for fuel.',
        params: { 'potion': str('Which potion, like "night vision".'), 'extra': str('"longer" (redstone), "stronger" (glowstone), "splash" (gunpowder), or "" for none.') },
        perform: (agent, potion, extra) => run(agent, 'action:brewPotion', i => brewPotion(agent, getSkills(), potion, extra, { interrupted: i }), c.brewMinutes)
    }];
}
