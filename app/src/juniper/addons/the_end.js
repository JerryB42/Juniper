// The End, the way a player gets there and back: throw eyes of ender to find
// the stronghold, fill its portal, shoot the end crystals, hit the dragon's
// head while it rests on the fountain, then go home through the exit portal.
// After that: end gateways, end cities, shulkers, the elytra and shulker
// boxes. He checks his gear before he goes in, because there is no running
// home from the End.
import { bestWeapon } from './fortress.js';
import { fightMobs } from './fortress.js';
import { holdTotem } from './late_game.js';
import { wait, normDim, nice, count, has, item, blocksNamed, blockNamed, entitiesNamed, entityNamed, bag, gained, prop, goNear, goXZ,
    runner, str, craft, freeSpotNear, emptyContainer } from './play_util.js';

export const DEFAULTS = { enabled: true, maxMinutes: 10, fightMinutes: 15, hop: 120, maxThrows: 14, minHealth: 10, minArrows: 24, minBlocks: 32 };

// ---------------------------------------------------------------- eyes of ender
// Throw one eye and watch where it flies. dir is the way to the stronghold;
// down means it dropped straight down, so the stronghold is under him.
export async function throwEye(bot, { watchMs = 2500 } = {}) {
    const eye = item(bot, 'ender_eye');
    if (!eye) return null;
    await bot.equip(eye, 'hand');
    const from = bot.entity.position.clone();
    try { await bot.look(bot.entity.yaw ?? 0, 0, true); } catch { }
    const before = new Set(Object.keys(bot.entities));
    bot.activateItem();
    let e = null, start = null, last = null;
    const until = Date.now() + watchMs;
    while (Date.now() < until) {
        await wait(100);
        if (!e) e = Object.values(bot.entities).find(x => x?.name === 'eye_of_ender' && !before.has(String(x.id)) && x.position.distanceTo(from) < 8) || null;
        if (e && bot.entities[e.id]) { if (!start) start = e.position.clone(); last = e.position.clone(); } else if (e) break;
    }
    if (!start || !last) return { from, dir: null, down: false, lost: true };
    const dx = last.x - start.x, dz = last.z - start.z, len = Math.hypot(dx, dz);
    return { from, dir: len > 0.3 ? { x: dx / len, z: dz / len } : null, down: len <= 0.3 && last.y < start.y - 0.2, lost: false };
}

// Where two throws' lines cross, if they aren't nearly the same line.
export function crossing(a, b) {
    if (!a?.dir || !b?.dir) return null;
    const det = a.dir.x * b.dir.z - a.dir.z * b.dir.x;
    if (Math.abs(det) < 0.05) return null;
    const ex = b.from.x - a.from.x, ez = b.from.z - a.from.z;
    const t = (ex * b.dir.z - ez * b.dir.x) / det;
    if (t < 0) return null;
    return { x: a.from.x + a.dir.x * t, z: a.from.z + a.dir.z * t };
}

export async function findStronghold(agent, skills, map, { interrupted = () => false, cfg = DEFAULTS } = {}) {
    const bot = agent.bot;
    const c = { ...DEFAULTS, ...cfg };
    if (normDim(bot.game?.dimension) !== 'overworld') return 'Strongholds are in the overworld.';
    const frameNear = () => blockNamed(bot, 'end_portal_frame', 48);
    const arrive = async (b, how) => {
        await skills.goToPosition(bot, b.position.x, b.position.y + 1, b.position.z, 3).catch(() => { });
        try { map?.note?.('end portal', b.position, 'overworld', { merge: 24 }); map?.save?.(); } catch { }
        return `${how} You are at the end portal at ${b.position.x}, ${b.position.y}, ${b.position.z}. Fill it with !fillEndPortal.`;
    };
    if (frameNear()) return arrive(frameNear(), 'You found the stronghold!');
    const known = map?.nearest?.(bot.entity.position, 'overworld', 1, q => q.kind === 'end portal' || q.kind === 'stronghold')?.[0];
    if (known) {
        await skills.goToPosition(bot, known.x, known.y, known.z, 3).catch(() => { });
        return frameNear() ? arrive(frameNear(), 'You went back to the stronghold you remember.') : `You went toward the stronghold you remember at ${known.x}, ${known.y}, ${known.z}.`;
    }
    if (!has(bot, 'ender_eye')) return 'You need eyes of ender (blaze powder and an ender pearl each). Bring at least 12 to fill the portal, plus a few to throw.';
    const start = bot.entity.position.clone();
    let prev = null, throws = 0, lost = 0, step = c.hop;
    while (throws < c.maxThrows) {
        if (interrupted()) return;
        if ((bot.health ?? 20) < c.minHealth) return `You got hurt on the way, so you stopped ${Math.round(start.distanceTo(bot.entity.position))} blocks from where you started.`;
        if (!has(bot, 'ender_eye')) return `You ran out of eyes of ender after ${throws} throws (${lost} broke). Make more and keep going${prev?.dir ? ` toward ${dirName(prev.dir)}` : ''}.`;
        const had = count(bot, 'ender_eye');
        const r = await throwEye(bot);
        throws++;
        await wait(3500); // it drops back down as an item, or breaks
        try { await skills.pickupNearbyItems(bot); } catch { }
        if (count(bot, 'ender_eye') < had) lost++;
        if (!r || r.lost) continue;
        // it turned back: he walked past it, so go back half as far
        if (!r.down && prev?.dir && r.dir && prev.dir.x * r.dir.x + prev.dir.z * r.dir.z < -0.3) step = Math.max(8, step / 2);
        if (r.down || step <= 8) {
            // it fell into the ground: the stronghold is under here
            const at = bot.entity.position.floored();
            try { map?.note?.('stronghold', at, 'overworld', { merge: 64 }); map?.save?.(); } catch { }
            await skills.goToPosition(bot, at.x, Math.max(-40, at.y - 40), at.z, 4).catch(() => { });
            const f = frameNear();
            if (f) return arrive(f, `The eye dropped into the ground after ${throws} throws, and you dug down to the stronghold!`);
            return `The eye dropped into the ground at ${at.x}, ${at.z}: the stronghold is right under you. Dig down in a staircase (never straight down) and look for stone brick halls.`;
        }
        const cross = crossing(prev, r);
        prev = r;
        let to = r.dir ? { x: bot.entity.position.x + r.dir.x * step, z: bot.entity.position.z + r.dir.z * step } : null;
        if (cross && Math.hypot(cross.x - bot.entity.position.x, cross.z - bot.entity.position.z) < step * 3) to = cross;
        if (!to) continue;
        if (!(await goXZ(bot, to.x, to.z, 6, 90_000))) await goXZ(bot, bot.entity.position.x + (r.dir?.x || 0) * 30, bot.entity.position.z + (r.dir?.z || 0) * 30, 4);
        if (frameNear()) return arrive(frameNear(), `You followed the eyes ${Math.round(start.distanceTo(bot.entity.position))} blocks and found the stronghold!`);
    }
    return `You threw ${throws} eyes (${lost} broke) and walked ${Math.round(start.distanceTo(bot.entity.position))} blocks. Keep following them${prev?.dir ? ` ${dirName(prev.dir)}` : ''}.`;
}
const dirName = d => (Math.abs(d.x) > Math.abs(d.z) ? (d.x > 0 ? 'east' : 'west') : (d.z > 0 ? 'south' : 'north'));

export async function fillEndPortal(agent, skills) {
    const bot = agent.bot;
    const frames = blocksNamed(bot, 'end_portal_frame', 16, 12);
    if (!frames.length) return 'There is no end portal near you. Find the stronghold first (!findStronghold).';
    if (blockNamed(bot, 'end_portal', 16)) return 'The end portal is already open. Step in with !enterEnd when you are ready.';
    const empty = frames.filter(b => String(prop(b, 'eye')) !== 'true');
    if (count(bot, 'ender_eye') < empty.length) return `The portal needs ${empty.length} more eyes of ender and you have ${count(bot, 'ender_eye')}.`;
    let put = 0;
    for (const b of empty) {
        await goNear(bot, skills, b.position, 3);
        const eye = item(bot, 'ender_eye');
        if (!eye) break;
        await bot.equip(eye, 'hand');
        try { await bot.activateBlock(bot.blockAt(b.position)); put++; } catch { }
        await wait(250);
    }
    await wait(800);
    if (blockNamed(bot, 'end_portal', 16)) return `You put ${put} eyes in the frames and the end portal opened! Get ready before you jump in: once you are in the End, the only way home is beating the dragon.`;
    return `You put ${put} eyes in the frames, but the portal didn't open yet. Check that every frame around it has an eye.`;
}

// ---------------------------------------------------------------- ready for the dragon?
const ARMOR = ['helmet', 'chestplate', 'leggings', 'boots'];
const BLOCKS = ['cobblestone', 'cobbled_deepslate', 'dirt', 'netherrack', 'stone', 'end_stone', 'oak_planks', 'spruce_planks', 'birch_planks'];
export function readyForEnd(bot, c = DEFAULTS) {
    const worn = slot => bot.inventory.slots?.[slot]?.name || '';
    const armor = ARMOR.filter(p => [5, 6, 7, 8].some(s => worn(s).endsWith(p)) || bot.inventory.items().some(i => i.name.endsWith('_' + p)));
    const missing = [];
    if (armor.length < 4) missing.push(`armor (you have ${armor.length} of 4 pieces)`);
    if (!bestWeapon(bot)) missing.push('a sword');
    if (!['bow', 'crossbow'].some(n => has(bot, n))) missing.push('a bow');
    const arrows = ['arrow', 'spectral_arrow', 'tipped_arrow'].reduce((a, n) => a + count(bot, n), 0);
    if (arrows < c.minArrows) missing.push(`arrows (${arrows} of ${c.minArrows})`);
    const blocks = BLOCKS.reduce((a, n) => a + count(bot, n), 0);
    if (blocks < c.minBlocks) missing.push(`blocks to build with (${blocks} of ${c.minBlocks})`);
    const food = bot.inventory.items().filter(i => bot.registry?.foodsByName?.[i.name]).reduce((a, i) => a + i.count, 0);
    if (food < 8) missing.push(`food (${food} of 8)`);
    return missing;
}

export async function enterEnd(agent, skills, { cfg = DEFAULTS } = {}) {
    const bot = agent.bot;
    if (normDim(bot.game?.dimension) === 'the_end') return 'You are already in the End.';
    const portal = blockNamed(bot, 'end_portal', 16);
    if (!portal) return 'There is no open end portal near you. Fill one with !fillEndPortal.';
    const missing = readyForEnd(bot, { ...DEFAULTS, ...cfg });
    if (missing.length) return `You're not ready for the End yet. You still need ${missing.join(', ')}. Don't bring a bed to sleep in: beds blow up there.`;
    await skills.goToPosition(bot, portal.position.x, portal.position.y, portal.position.z, 0).catch(() => { });
    for (let i = 0; i < 30; i++) { if (normDim(bot.game?.dimension) === 'the_end') break; await wait(500); }
    if (normDim(bot.game?.dimension) !== 'the_end') return 'You walked onto the portal but didn\'t go through. Try stepping into the middle of it.';
    return 'You jumped into the End! You are on a little obsidian platform. Don\'t look endermen in the eyes. When you are ready, !fightDragon.';
}

// ---------------------------------------------------------------- the dragon
// 5, 6 and 7: sitting on the fountain (flaming, looking, attacking); 3 landing.
export const PERCHED = new Set([3, 5, 6, 7]);
export const DYING = 9;
export function dragonPhase(bot, d) {
    const keys = bot.registry?.entitiesByName?.ender_dragon?.metadataKeys || [];
    const p = d?.metadata?.[keys.indexOf('phase')];
    return typeof p === 'number' ? p : null;
}
function caged(bot, crystal) {
    const c = crystal.position.floored();
    for (let dx = -2; dx <= 2; dx++) for (let dy = -1; dy <= 2; dy++) for (let dz = -2; dz <= 2; dz++)
        if (bot.blockAt(c.offset(dx, dy, dz))?.name === 'iron_bars') return true;
    return false;
}

export async function destroyCrystals(agent, skills, { interrupted = () => false, shoot, cfg = DEFAULTS } = {}) {
    const bot = agent.bot;
    let broke = 0, cages = 0;
    const tried = new Set();
    for (let round = 0; round < 14; round++) {
        if (interrupted() || (bot.health ?? 20) < cfg.minHealth) break;
        const crystals = entitiesNamed(bot, 'end_crystal', 160).filter(e => !tried.has(e.id));
        if (!crystals.length) break;
        const cr = crystals[0];
        tried.add(cr.id);
        if (caged(bot, cr)) { cages++; continue; }
        // stand about 24 blocks out from its pillar, toward the middle of the island
        const len = Math.hypot(cr.position.x, cr.position.z) || 1;
        const out = Math.max(0, len - 24);
        await goXZ(bot, cr.position.x / len * out, cr.position.z / len * out, 3, 30_000);
        await shoot(agent, cr, 4, { interrupted, height: 1 });
        await wait(300);
        if (!bot.entities[cr.id]) broke++;
    }
    return { broke, cages, left: entitiesNamed(bot, 'end_crystal', 160).length };
}

export async function fightDragon(agent, skills, { interrupted = () => false, shoot = null, cfg = DEFAULTS, tickMs = 600 } = {}) {
    const bot = agent.bot;
    const c = { ...DEFAULTS, ...cfg };
    if (normDim(bot.game?.dimension) !== 'the_end') return 'The dragon is in the End. Find a stronghold and its portal first.';
    if (!shoot) return 'You need your bow for the end crystals (combat has to be on).';
    const victory = () => !!blockNamed(bot, 'end_portal', 200) || !!blockNamed(bot, 'dragon_egg', 200);
    if (!entityNamed(bot, 'ender_dragon', 300) && victory()) return 'The dragon is already beaten. !leaveEnd takes you home through the exit portal.';
    await holdTotem(bot);
    const cr = await destroyCrystals(agent, skills, { interrupted, shoot, cfg: c });
    if (interrupted()) return;
    const crystalNote = `You broke ${cr.broke} end crystal${cr.broke === 1 ? '' : 's'}${cr.cages ? ` (${cr.cages} are inside iron cages, so they will keep healing the dragon)` : ''}.`;
    let hits = 0, arrows = 0, seenDying = false;
    const sword = bestWeapon(bot);
    const until = Date.now() + c.fightMinutes * 60_000;
    while (Date.now() < until) {
        if (interrupted()) return;
        const d = entityNamed(bot, 'ender_dragon', 300);
        if (!d) { if (seenDying || victory()) break; await wait(tickMs); continue; }
        const phase = dragonPhase(bot, d);
        if (phase === DYING) { seenDying = true; await wait(tickMs); continue; }
        if ((bot.health ?? 20) < c.minHealth) {
            // back away from the fountain and eat; the auto-eat mode does the eating
            await goXZ(bot, (bot.entity.position.x >= 0 ? 1 : -1) * 30, 0, 4, 8000);
            await wait(3000);
            if ((bot.health ?? 20) < c.minHealth - 4) return `${crystalNote} You hit the dragon ${hits} times and shot ${arrows} arrows, then you got badly hurt and backed off. Eat, then !fightDragon again.`;
            continue;
        }
        if (PERCHED.has(phase)) {
            // it rests its head low by the fountain: walk up and hit the head
            await goXZ(bot, d.position.x, d.position.z, 3, 6000);
            if (sword) await bot.equip(sword, 'hand').catch(() => { });
            try { bot.attack({ id: d.id + 1, position: d.position, name: 'ender_dragon' }); hits++; } catch { } // its head is its first part
            await wait(tickMs);
        } else if (d.position.distanceTo(bot.entity.position) < 48 && ['arrow', 'spectral_arrow', 'tipped_arrow'].some(n => has(bot, n))) {
            await shoot(agent, d, 1, { interrupted, height: 2 });
            arrows++;
        } else await wait(tickMs);
    }
    if (!entityNamed(bot, 'ender_dragon', 300) && (seenDying || victory())) {
        await wait(2000);
        return `${crystalNote} You beat the Ender Dragon! The exit portal in the middle is open now (!leaveEnd), and an end gateway appeared out over the void (!useEndGateway, with an ender pearl). The dragon egg sits on top of the portal; it teleports away if you hit it.`;
    }
    return `${crystalNote} You hit the dragon ${hits} times and shot ${arrows} arrows, and it is still flying. Rest, eat, then !fightDragon again.`;
}

export async function leaveEnd(agent, skills) {
    const bot = agent.bot;
    if (normDim(bot.game?.dimension) !== 'the_end') return 'You are not in the End.';
    const exit = blockNamed(bot, 'end_portal', 200);
    if (!exit) return entityNamed(bot, 'ender_dragon', 300) ? 'The exit portal only opens when the dragon is beaten.' : 'You can\'t see the exit portal from here; it is in the middle of the main island, at 0, 0.';
    await skills.goToPosition(bot, exit.position.x, exit.position.y, exit.position.z, 0).catch(() => { });
    for (let i = 0; i < 30; i++) { if (normDim(bot.game?.dimension) !== 'the_end') break; await wait(500); }
    return normDim(bot.game?.dimension) !== 'the_end' ? 'You jumped into the exit portal and came home!' : 'You walked to the exit portal but didn\'t go through. Try stepping into the middle of it.';
}

// ---------------------------------------------------------------- after the dragon
export async function useEndGateway(agent, skills) {
    const bot = agent.bot;
    if (normDim(bot.game?.dimension) !== 'the_end') return 'End gateways are in the End.';
    const g = blockNamed(bot, 'end_gateway', 160);
    if (!g) return 'You can\'t see an end gateway. One appears out at the edge of the main island each time the dragon is beaten.';
    const pearl = item(bot, 'ender_pearl');
    if (!pearl) return 'You need an ender pearl to throw into the gateway.';
    await goNear(bot, skills, g.position, 6);
    const from = bot.entity.position.clone();
    await bot.equip(pearl, 'hand');
    await bot.lookAt(g.position.offset(0.5, 0.5, 0.5), true);
    bot.activateItem();
    for (let i = 0; i < 20; i++) { await wait(300); if (bot.entity.position.distanceTo(from) > 200) break; }
    const far = bot.entity.position.distanceTo(from) > 200;
    return far ? `You threw a pearl into the gateway and came out on the outer islands, at ${Math.round(bot.entity.position.x)}, ${Math.round(bot.entity.position.z)}. End cities are out here (!findEndCity).`
        : 'You threw a pearl but missed the gateway. Get a little closer and try again.';
}

export async function findEndCity(agent, skills, map, { interrupted = () => false, cfg = DEFAULTS } = {}) {
    const bot = agent.bot;
    const c = { ...DEFAULTS, ...cfg };
    if (normDim(bot.game?.dimension) !== 'the_end') return 'End cities are in the End, on the outer islands.';
    const seen = () => blockNamed(bot, ['purpur_block', 'purpur_pillar', 'end_rod'], 96);
    const known = map?.nearest?.(bot.entity.position, 'the_end', 1, q => q.kind === 'end city')?.[0];
    if (!seen() && known) await goXZ(bot, known.x, known.z, 6, 90_000);
    if (Math.hypot(bot.entity.position.x, bot.entity.position.z) < 600 && !seen()) return 'End cities are far out on the outer islands. Go through an end gateway first (!useEndGateway).';
    const start = bot.entity.position.clone();
    for (let hop = 0; hop < 8 && !seen(); hop++) {
        if (interrupted()) return;
        if ((bot.health ?? 20) < c.minHealth) break;
        // keep heading away from the middle, turning a bit each hop
        const a = Math.atan2(bot.entity.position.z, bot.entity.position.x) + (hop % 2 ? 0.4 : -0.4);
        const ok = await goXZ(bot, bot.entity.position.x + Math.cos(a) * c.hop, bot.entity.position.z + Math.sin(a) * c.hop, 6, 60_000);
        if (!ok) break;
    }
    const s = seen();
    if (!s) return `You walked ${Math.round(start.distanceTo(bot.entity.position))} blocks and saw no end city. The islands have gaps over the void; build a bridge across with blocks and look again.`;
    try { map?.note?.('end city', s.position, 'the_end', { merge: 64 }); map?.save?.(); } catch { }
    await goXZ(bot, s.position.x, s.position.z, 8, 60_000);
    return `You found an end city at ${s.position.x}, ${s.position.y}, ${s.position.z}! Shulkers hide in its walls. !lootEndCity fights them and opens its chests; an end ship nearby holds an elytra.`;
}

export async function lootEndCity(agent, skills, { interrupted = () => false, cfg = DEFAULTS } = {}) {
    const bot = agent.bot;
    const c = { ...DEFAULTS, ...cfg };
    if (!blockNamed(bot, ['purpur_block', 'purpur_pillar'], 48)) return 'You are not at an end city.';
    const before = bag(bot);
    const r = await fightMobs(agent, skills, ['shulker'], 10, { interrupted, cfg: { minHealth: c.minHealth }, waitForSpawn: 0 });
    if (r.why === 'hurt') return `You beat ${r.kills} shulkers, then you got hurt and backed off. Their bullets make you float; eat and come back.`;
    let chests = 0;
    for (const ch of blocksNamed(bot, 'chest', 40, 8)) {
        if (interrupted()) return;
        await goNear(bot, skills, ch.position, 3);
        try { if (await emptyContainer(bot, bot.blockAt(ch.position))) chests++; } catch { }
    }
    // the elytra hangs in an item frame on the end ship
    const ITEM_KEY = (bot.registry?.entitiesByName?.item_frame?.metadataKeys || []).indexOf('item');
    for (const f of entitiesNamed(bot, ['item_frame'], 40)) {
        const held = f.metadata?.[ITEM_KEY];
        const id = held?.itemId ?? held?.id ?? held?.blockId;
        const name = held?.name || bot.registry?.items?.[id]?.name;
        if (name !== 'elytra') continue;
        await goNear(bot, skills, f.position, 2);
        try { bot.attack(f); } catch { }
        await wait(800);
        try { await skills.pickupNearbyItems(bot); } catch { }
    }
    const got = gained(before, bag(bot));
    return `You beat ${r.kills} shulkers and opened ${chests} chests${got.length ? `, and got ${got.join(', ')}` : ''}.${has(bot, 'elytra') ? ' You have an elytra! You can wear it, though you can\'t steer one in the air yet.' : ''}`;
}

export async function packShulkerBox(agent, skills, what = '', { isProtected = () => false } = {}) {
    const bot = agent.bot;
    const boxName = () => bot.inventory.items().find(i => i.name.endsWith('shulker_box'))?.name;
    if (!boxName()) {
        if (count(bot, 'shulker_shell') < 2 || !has(bot, 'chest')) return 'A shulker box takes 2 shulker shells and a chest.';
        if (!(await craft(bot, skills, 'shulker_box'))) return 'You couldn\'t craft a shulker box.';
    }
    const want = String(what || '').toLowerCase().trim().replace(/\s+/g, '_');
    const keep = i => /(_sword|_pickaxe|_axe|_shovel|_hoe|bow|crossbow|shield|_helmet|_chestplate|_leggings|_boots|elytra|trident|totem_of_undying)$/.test(i.name) || i.name.endsWith('shulker_box') || !!bot.registry?.foodsByName?.[i.name];
    const items = bot.inventory.items().filter(i => want ? i.name.includes(want) : !keep(i));
    if (!items.length) return want ? `You have no ${nice(want)} to pack.` : 'You have nothing to pack besides your gear and food.';
    const spot = freeSpotNear(bot, { isProtected });
    if (!spot) return 'There is no free spot next to you to put the box down.';
    const name = boxName();
    if (!(await skills.placeBlock(bot, name, spot.x, spot.y, spot.z))) return 'You couldn\'t put the shulker box down.';
    let packed = 0;
    const win = await bot.openContainer(bot.blockAt(spot));
    try {
        for (const it of items.slice(0, 27)) { const n = it.count; try { await win.deposit(it.type, null, n); packed += n; } catch { } }
    } finally { try { win.close(); } catch { } }
    await skills.breakBlockAt(bot, spot.x, spot.y, spot.z);
    await wait(600);
    try { await skills.pickupNearbyItems(bot); } catch { }
    return `You packed ${packed} items into a shulker box and picked it back up. Everything stays inside it.`;
}

export const END_HINT = 'The End: !findStronghold throws eyes of ender and follows them, !fillEndPortal puts eyes in the frames, !enterEnd jumps in once you have full armor, a sword, a bow with lots of arrows, blocks and food. There, !fightDragon shoots the end crystals and hits the dragon\'s head while it sits on the fountain; !leaveEnd goes home through the exit portal. After the dragon: !useEndGateway (an ender pearl), !findEndCity, !lootEndCity (shulkers, chests, the elytra), and !packShulkerBox. Never sleep in the End: beds blow up. Fireworks are paper and gunpowder.';

export function endCommands({ getSkills, getMap, shoot = null, isProtectedPos = () => false, cfg = DEFAULTS }) {
    const c = { ...DEFAULTS, ...cfg };
    const run = runner(c.maxMinutes);
    return [{
        name: '!findStronghold',
        description: 'Throw eyes of ender and follow them to the stronghold and its end portal. Needs eyes of ender.',
        perform: agent => run(agent, 'action:findStronghold', i => findStronghold(agent, getSkills(), getMap(), { interrupted: i, cfg: c }), 25)
    }, {
        name: '!fillEndPortal',
        description: 'Put eyes of ender into the empty end portal frames so the portal opens.',
        perform: agent => run(agent, 'action:fillEndPortal', () => fillEndPortal(agent, getSkills()), 3)
    }, {
        name: '!enterEnd',
        description: 'Jump into the open end portal, but only once you have full armor, a sword, a bow and arrows, blocks and food.',
        perform: agent => run(agent, 'action:enterEnd', () => enterEnd(agent, getSkills(), { cfg: c }), 2)
    }, {
        name: '!fightDragon',
        description: 'In the End: shoot the end crystals on the pillars, then fight the Ender Dragon (arrows while it flies, sword on its head while it sits on the fountain). Backs off when badly hurt.',
        perform: agent => run(agent, 'action:fightDragon', i => fightDragon(agent, getSkills(), { interrupted: i, shoot, cfg: c }), c.fightMinutes + 5)
    }, {
        name: '!leaveEnd',
        description: 'Go home from the End through the exit portal (it opens when the dragon is beaten).',
        perform: agent => run(agent, 'action:leaveEnd', () => leaveEnd(agent, getSkills()), 3)
    }, {
        name: '!useEndGateway',
        description: 'Throw an ender pearl into an end gateway to get to the outer End islands.',
        perform: agent => run(agent, 'action:useEndGateway', () => useEndGateway(agent, getSkills()), 3)
    }, {
        name: '!findEndCity',
        description: 'On the outer End islands: walk until you see an end city (purple purpur towers).',
        perform: agent => run(agent, 'action:findEndCity', i => findEndCity(agent, getSkills(), getMap(), { interrupted: i, cfg: c }), 12)
    }, {
        name: '!lootEndCity',
        description: 'At an end city: fight the shulkers, open the chests, and take the elytra from the end ship\'s item frame.',
        perform: agent => run(agent, 'action:lootEndCity', i => lootEndCity(agent, getSkills(), { interrupted: i, cfg: c }))
    }, {
        name: '!packShulkerBox',
        description: 'Put items into a shulker box (crafting one from 2 shulker shells and a chest if needed) and pick it back up full.',
        params: { 'what': str('What to pack, like "diamond", or "" for everything but your gear and food.') },
        perform: (agent, what) => run(agent, 'action:packShulkerBox', () => packShulkerBox(agent, getSkills(), what, { isProtected: isProtectedPos }), 3)
    }];
}
