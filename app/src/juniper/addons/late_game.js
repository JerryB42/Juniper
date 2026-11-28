// Late game, the big things a player works up to: summoning and beating the
// Wither (only far from home, in the Nether or the End), building a beacon,
// a totem of undying in his off hand for big fights, a trident from the
// drowned, armadillo scutes for his wolf's armor, an axolotl in a bucket,
// and a harness on a happy ghast.
import { bestWeapon, fightMobs } from './fortress.js';
import { wait, normDim, nice, norm, count, has, item, entitiesNamed, entityNamed, bag, gained, goNear, goXZ, runner, str, int, craft } from './play_util.js';

export const DEFAULTS = { enabled: true, maxMinutes: 5, fightMinutes: 10, minHealth: 10, homeDistance: 300, portalDistance: 64 };

const OFF_HAND = 45;
const AIRY = ['air', 'cave_air', 'short_grass', 'tall_grass', 'fern', 'void_air'];
const airy = n => AIRY.includes(n);
const healthOf = (bot, e) => {
    const keys = bot.registry?.entitiesByName?.[e?.name]?.metadataKeys || [];
    const h = e?.metadata?.[keys.indexOf('health')];
    return typeof h === 'number' ? h : (e?.health ?? null);
};

export async function holdTotem(bot) {
    const t = item(bot, 'totem_of_undying');
    if (!t) return false;
    if (bot.inventory.slots?.[OFF_HAND]?.name === 'totem_of_undying') return true;
    try { await bot.equip(t, 'off-hand'); return true; } catch { return false; }
}

// ---------------------------------------------------------------- the Wither
// Where it is safe to summon one: the Nether or the End, far from home,
// his portals and anything Kai protects.
export function witherSpotProblem(bot, { home = null, portals = [], isProtected = () => false, cfg = DEFAULTS } = {}) {
    const dim = normDim(bot.game?.dimension);
    const p = bot.entity.position;
    if (dim === 'overworld') return 'The Wither breaks everything around it, so you only summon it in the Nether or the End, far from home.';
    if (dim === 'the_end' && Math.hypot(p.x, p.z) < cfg.homeDistance) return `You are too close to the exit portal. Go at least ${cfg.homeDistance} blocks out from the middle of the End first.`;
    const near = portals.find(q => Math.hypot(q.x - p.x, q.z - p.z) < cfg.portalDistance);
    if (near) return `You are only ${Math.round(Math.hypot(near.x - p.x, near.z - p.z))} blocks from your portal home, and the Wither would break it. Walk at least ${cfg.portalDistance} blocks away first.`;
    for (let dx = -16; dx <= 16; dx += 8) for (let dz = -16; dz <= 16; dz += 8) if (isProtected(p.offset(dx, 0, dz))) return 'Kai\'s protected area is too close. Go somewhere else.';
    return null;
}

function witherReady(bot) {
    const missing = [];
    if (count(bot, 'wither_skeleton_skull') < 3) missing.push(`3 wither skeleton skulls (you have ${count(bot, 'wither_skeleton_skull')})`);
    if (count(bot, 'soul_sand') + count(bot, 'soul_soil') < 4) missing.push('4 soul sand');
    if (!bestWeapon(bot)) missing.push('a sword');
    if (!['bow', 'crossbow'].some(n => has(bot, n)) || count(bot, 'arrow') < 16) missing.push('a bow and 16 arrows');
    const worn = [5, 6, 7, 8].filter(s => bot.inventory.slots?.[s]).length;
    if (worn < 4) missing.push(`full armor (you are wearing ${worn} of 4 pieces)`);
    return missing;
}

export async function summonWither(agent, skills, { home = null, portals = [], isProtected = () => false, shoot = null, interrupted = () => false, cfg = DEFAULTS, tickMs = 600 } = {}) {
    const bot = agent.bot;
    const c = { ...DEFAULTS, ...cfg };
    const bad = witherSpotProblem(bot, { home, portals, isProtected, cfg: c });
    if (bad) return bad;
    const missing = witherReady(bot);
    if (missing.length) return `You're not ready for the Wither. You still need ${missing.join(', ')}. A milk bucket takes its withering off.`;
    // a T of soul sand two blocks in front of him, the skulls on top
    const at = bot.entity.position.floored();
    const base = at.offset(0, 0, -3);
    const cells = [base, base.offset(0, 1, 0), base.offset(-1, 1, 0), base.offset(1, 1, 0)];
    const heads = [base.offset(-1, 2, 0), base.offset(1, 2, 0), base.offset(0, 2, 0)];
    if (![...cells, ...heads].every(p => airy(bot.blockAt(p)?.name || 'unknown')) || airy(bot.blockAt(base.offset(0, -1, 0))?.name || 'air')) return 'There is no clear spot in front of you to build the Wither. Stand facing open, flat ground.';
    await holdTotem(bot);
    const sand = () => has(bot, 'soul_sand') ? 'soul_sand' : 'soul_soil';
    for (const p of cells) if (!(await skills.placeBlock(bot, sand(), p.x, p.y, p.z))) return 'You couldn\'t place the soul sand, so you stopped before adding the skulls.';
    for (const p of heads) if (!(await skills.placeBlock(bot, 'wither_skeleton_skull', p.x, p.y, p.z))) return 'You couldn\'t place a skull, so the Wither didn\'t wake. Take your blocks back.';
    // it blows up when it wakes: run
    await goXZ(bot, at.x, at.z + 18, 2, 8000);
    await wait(1500);
    return fightWither(agent, skills, { shoot, interrupted, cfg: c, tickMs });
}

export async function fightWither(agent, skills, { shoot = null, interrupted = () => false, cfg = DEFAULTS, tickMs = 600 } = {}) {
    const bot = agent.bot;
    const c = { ...DEFAULTS, ...cfg };
    const sword = bestWeapon(bot);
    let hits = 0, arrows = 0, seen = false, goneFor = 0;
    const until = Date.now() + c.fightMinutes * 60_000;
    await holdTotem(bot);
    while (Date.now() < until) {
        if (interrupted()) return;
        const w = entityNamed(bot, 'wither', 96);
        if (!w) {
            if (seen && ++goneFor > 4) break;
            await wait(tickMs); continue;
        }
        seen = true; goneFor = 0;
        if ((bot.health ?? 20) < c.minHealth) {
            if (has(bot, 'milk_bucket')) { await bot.equip(item(bot, 'milk_bucket'), 'hand').catch(() => { }); bot.activateItem(); await wait(1700); bot.deactivateItem?.(); }
            await goXZ(bot, bot.entity.position.x + (bot.entity.position.x - w.position.x), bot.entity.position.z + (bot.entity.position.z - w.position.z), 3, 5000);
            if ((bot.health ?? 20) < c.minHealth - 4) return `You hit the Wither ${hits} times and shot ${arrows} arrows, then got badly hurt and ran. It is still out there at ${Math.round(w.position.x)}, ${Math.round(w.position.z)}; stay away from it until you are healed.`;
            await wait(tickMs); continue;
        }
        const hp = healthOf(bot, w), armored = hp != null && hp <= 150; // under half, arrows bounce off
        const d = w.position.distanceTo(bot.entity.position);
        if (d <= 4) {
            if (sword) await bot.equip(sword, 'hand').catch(() => { });
            try { bot.attack(w); hits++; } catch { }
            await wait(tickMs);
        } else if (!armored && shoot && count(bot, 'arrow') > 0) {
            await shoot(agent, w, 1, { interrupted, height: 2 });
            arrows++;
        } else {
            await goXZ(bot, w.position.x, w.position.z, 2, 3000);
            await wait(tickMs / 2);
        }
    }
    await wait(1500);
    try { await skills.pickupNearbyItems(bot); } catch { }
    if (seen && !entityNamed(bot, 'wither', 96)) return `You beat the Wither${has(bot, 'nether_star') ? ' and got a nether star! It makes a beacon (with 5 glass and 3 obsidian)' : ''}.`;
    if (!seen) return 'The Wither never showed up.';
    return `You hit the Wither ${hits} times and shot ${arrows} arrows, and it is still flying. Rest, then fight it again (!fightWither).`;
}

// ---------------------------------------------------------------- beacon
export const BEACON_BLOCKS = ['iron_block', 'gold_block', 'emerald_block', 'diamond_block', 'netherite_block'];
export const BEACON_POWERS = ['speed', 'haste', 'resistance', 'jump_boost', 'strength'];
const PAYMENT = ['iron_ingot', 'gold_ingot', 'emerald', 'diamond', 'netherite_ingot'];

export async function buildBeacon(agent, skills, power = 'haste', { isProtected = () => false } = {}) {
    const bot = agent.bot;
    if (!has(bot, 'beacon') && !(await craft(bot, skills, 'beacon'))) return 'You need a beacon: a nether star, 5 glass and 3 obsidian. The nether star comes from the Wither.';
    const blocks = BEACON_BLOCKS.reduce((a, n) => a + count(bot, n), 0);
    if (blocks < 9) return `A beacon needs a 3 by 3 base of iron, gold, emerald or diamond blocks, and you have ${blocks} of 9.`;
    // a flat 3 by 3 next to him with open sky over the middle
    const at = bot.entity.position.floored();
    let mid = null;
    for (const [dx, dz] of [[3, 0], [-3, 0], [0, 3], [0, -3], [4, 4], [-4, -4]]) {
        const m = at.offset(dx, 0, dz);
        let ok = true;
        for (let x = -1; x <= 1 && ok; x++) for (let z = -1; z <= 1 && ok; z++) {
            const p = m.offset(x, 0, z);
            if (!airy(bot.blockAt(p)?.name || 'unknown') || airy(bot.blockAt(p.offset(0, -1, 0))?.name || 'air') || isProtected(p)) ok = false;
        }
        for (let y = 1; y <= 24 && ok; y++) if (!airy(bot.blockAt(m.offset(0, y, 0))?.name || 'air') && !/glass/.test(bot.blockAt(m.offset(0, y, 0))?.name || '')) ok = false;
        if (ok) { mid = m; break; }
    }
    if (!mid) return 'There is no flat 3 by 3 spot with open sky next to you for a beacon.';
    for (let x = -1; x <= 1; x++) for (let z = -1; z <= 1; z++) {
        const b = BEACON_BLOCKS.find(n => has(bot, n));
        const p = mid.offset(x, 0, z);
        if (!(await skills.placeBlock(bot, b, p.x, p.y, p.z))) return `You couldn't place the beacon's base at ${p.x}, ${p.y}, ${p.z}.`;
    }
    const top = mid.offset(0, 1, 0);
    if (!(await skills.placeBlock(bot, 'beacon', top.x, top.y, top.z))) return 'You built the base but couldn\'t put the beacon on top.';
    const p = norm(power) || 'haste';
    const fx = BEACON_POWERS.includes(p) ? p : 'haste';
    const set = await chooseBeaconPower(bot, top, fx).catch(() => false);
    return `You built a beacon at ${top.x}, ${top.y}, ${top.z} and its beam is shining!${set ? ` You gave it an ingot and picked ${nice(fx)}.` : ' Give it an iron ingot, gold, emerald or diamond to pick its power.'}${['resistance', 'jump_boost', 'strength'].includes(fx) && !set ? ' A bigger pyramid unlocks resistance, jump boost and strength.' : ''}`;
}

async function chooseBeaconPower(bot, pos, power) {
    const pay = PAYMENT.find(n => has(bot, n));
    if (!pay) return false;
    const win = await bot.openBlock(bot.blockAt(pos));
    try {
        const src = win.slots.find((s, i) => s && i > 0 && s.name === pay);
        if (!src) return false;
        await bot.moveSlotItem(src.slot, 0);
        const id = bot.registry.effectsByName[power.split('_').map(w => w[0].toUpperCase() + w.slice(1)).join('')]?.id;
        if (id == null) return false;
        bot._client.write('set_beacon_effect', { primary_effect: id, secondary_effect: undefined });
        await wait(300);
        return true;
    } finally { try { win.close(); } catch { } }
}

// ---------------------------------------------------------------- critters and treasure
export async function huntDrowned(agent, skills, n = 4, { interrupted = () => false, cfg = DEFAULTS } = {}) {
    const bot = agent.bot;
    if (!entityNamed(bot, 'drowned', 32)) return 'There are no drowned near you. They live in rivers and oceans, and come out at night; the ones holding a trident sometimes drop it.';
    const before = bag(bot);
    const r = await fightMobs(agent, skills, ['drowned'], Math.max(1, Math.min(10, Number(n) || 4)), { interrupted, cfg: { minHealth: cfg.minHealth }, waitForSpawn: 0 });
    try { await skills.pickupNearbyItems(bot); } catch { }
    const got = gained(before, bag(bot));
    const hurt = r.why === 'hurt' ? ' You backed off because you got hurt.' : '';
    return `You beat ${r.kills} drowned${got.length ? ` and got ${got.join(', ')}` : ''}.${has(bot, 'trident') ? ' You have a trident! Throw it with your attack key held, or put Loyalty on it so it comes back.' : ''}${hurt}`;
}

export async function brushArmadillo(agent, skills, { interrupted = () => false } = {}) {
    const bot = agent.bot;
    const list = entitiesNamed(bot, 'armadillo', 16);
    if (!list.length) return 'There are no armadillos near you. They live in savannas and badlands.';
    if (!has(bot, 'brush') && !(await craft(bot, skills, 'brush'))) return 'You need a brush: a feather, a copper ingot and a stick.';
    const before = count(bot, 'armadillo_scute');
    for (const a of list) {
        if (interrupted() || !has(bot, 'brush')) break;
        await goNear(bot, skills, a.position, 2);
        await bot.equip(item(bot, 'brush'), 'hand');
        try { await bot.activateEntity(bot.entities[a.id] || a); } catch { }
        await wait(500);
    }
    await wait(400);
    try { await skills.pickupNearbyItems(bot); } catch { }
    const got = count(bot, 'armadillo_scute') - before;
    return got ? `You brushed ${got} scute${got === 1 ? '' : 's'} off the armadillos, gently. Six make armor for your wolf (!armorWolf).` : 'The armadillos curled up and you got no scutes. Walk slowly near them.';
}

export async function armorWolf(agent, skills) {
    const bot = agent.bot;
    const keys = bot.registry?.entitiesByName?.wolf?.metadataKeys || [];
    const mine = entitiesNamed(bot, 'wolf', 16).filter(w => { const o = w.metadata?.[keys.indexOf('owneruuid')]; return !o || !bot.player?.uuid || String(o) === String(bot.player.uuid); });
    if (!mine.length) return 'Your wolf isn\'t near you (wolf armor only fits a wolf you tamed).';
    if (!has(bot, 'wolf_armor') && !(await craft(bot, skills, 'wolf_armor'))) return `Wolf armor takes 6 armadillo scutes and you have ${count(bot, 'armadillo_scute')}.`;
    const w = mine[0];
    await goNear(bot, skills, w.position, 2);
    await bot.equip(item(bot, 'wolf_armor'), 'hand');
    const before = count(bot, 'wolf_armor');
    try { await bot.activateEntity(bot.entities[w.id] || w); } catch { }
    await wait(400);
    return count(bot, 'wolf_armor') < before ? 'You put armor on your wolf. It will be much safer in fights now.' : 'Your wolf didn\'t take the armor (maybe it already has some).';
}

export async function catchAxolotl(agent, skills) {
    const bot = agent.bot;
    const a = entityNamed(bot, 'axolotl', 16);
    if (!a) return 'There are no axolotls near you. They live in lush caves, in the water under the azalea trees.';
    if (!has(bot, 'water_bucket')) return 'You need a water bucket to scoop up an axolotl.';
    await goNear(bot, skills, a.position, 2);
    await bot.equip(item(bot, 'water_bucket'), 'hand');
    try { await bot.activateEntity(bot.entities[a.id] || a); } catch { }
    await wait(500);
    return has(bot, 'axolotl_bucket') ? 'You scooped up an axolotl in your bucket! Pour it into water near home and it will help you fight in water.' : 'The axolotl swam away. Try again when it is still.';
}

export async function harnessHappyGhast(agent, skills) {
    const bot = agent.bot;
    const g = entityNamed(bot, 'happy_ghast', 16);
    if (!g) return 'There is no grown-up happy ghast near you. A dried ghast block left in water wakes into a ghastling, and it grows up if you give it snowballs.';
    const h = bot.inventory.items().find(i => i.name.endsWith('_harness'));
    if (!h) return 'You need a harness: 3 leather, 2 glass and a wool.';
    await goNear(bot, skills, g.position, 3);
    const before = count(bot, h.name);
    await bot.equip(h, 'hand');
    try { await bot.activateEntity(bot.entities[g.id] || g); } catch { }
    await wait(400);
    return count(bot, h.name) >= before ? 'The happy ghast didn\'t take the harness.' : `You put the ${nice(h.name)} on the happy ghast. It can carry four players, though you can't steer it yourself yet.`;
}

export const LATE_HINT = 'Late game: !summonWither (3 wither skeleton skulls and 4 soul sand, only in the Nether or the End far from home and portals; bring full armor, a sword, a bow and milk) and !fightWither, !buildBeacon("haste") with a nether star and 9 iron blocks, !holdTotem keeps a totem of undying in your off hand, !huntDrowned for a trident, !brushArmadillo and !armorWolf, !catchAxolotl with a water bucket, !harnessHappyGhast. A conduit (heart of the sea and nautilus shells) needs prismarine around it underwater.';

export function lateCommands({ getSkills, getHome = () => null, getPortals = () => [], isProtectedPos = () => false, shoot = null, cfg = DEFAULTS }) {
    const c = { ...DEFAULTS, ...cfg };
    const run = runner(c.maxMinutes);
    return [{
        name: '!summonWither',
        description: 'Build and fight the Wither: only in the Nether or the End, far from home, your portals and Kai\'s areas, with full armor, a sword and a bow.',
        perform: agent => run(agent, 'action:summonWither', i => summonWither(agent, getSkills(), { home: getHome(agent), portals: getPortals(), isProtected: isProtectedPos, shoot, interrupted: i, cfg: c }), c.fightMinutes + 3)
    }, {
        name: '!fightWither',
        description: 'Fight a Wither that is near you: arrows while it is above half health, the sword when it comes close.',
        perform: agent => run(agent, 'action:fightWither', i => fightWither(agent, getSkills(), { shoot, interrupted: i, cfg: c }), c.fightMinutes + 1)
    }, {
        name: '!buildBeacon',
        description: 'Build a beacon on a 3 by 3 base of iron, gold, emerald or diamond blocks and give it a power.',
        params: { 'power': str('"haste" or "speed" (a bigger pyramid also allows "resistance", "jump_boost", "strength").') },
        perform: (agent, power) => run(agent, 'action:buildBeacon', () => buildBeacon(agent, getSkills(), power, { isProtected: isProtectedPos }), 3)
    }, {
        name: '!holdTotem',
        description: 'Hold a totem of undying in your off hand: it saves you once from dying.',
        perform: async agent => (await holdTotem(agent.bot)) ? 'You are holding a totem of undying in your off hand.' : 'You have no totem of undying. Evokers in woodland mansions and raids drop them.'
    }, {
        name: '!huntDrowned',
        description: 'Fight drowned near water for a chance at a trident (and copper, nautilus shells).',
        params: { 'count': int('How many to fight.', 1, 10) },
        perform: (agent, n) => run(agent, 'action:huntDrowned', i => huntDrowned(agent, getSkills(), n, { interrupted: i, cfg: c }))
    }, {
        name: '!brushArmadillo',
        description: 'Brush the armadillos near you for scutes (they don\'t get hurt).',
        perform: agent => run(agent, 'action:brushArmadillo', i => brushArmadillo(agent, getSkills(), { interrupted: i }), 3)
    }, {
        name: '!armorWolf',
        description: 'Put wolf armor (6 armadillo scutes) on your tamed wolf.',
        perform: agent => run(agent, 'action:armorWolf', () => armorWolf(agent, getSkills()), 2)
    }, {
        name: '!catchAxolotl',
        description: 'Scoop up an axolotl with a water bucket.',
        perform: agent => run(agent, 'action:catchAxolotl', () => catchAxolotl(agent, getSkills()), 2)
    }, {
        name: '!harnessHappyGhast',
        description: 'Put a harness on a grown-up happy ghast.',
        perform: agent => run(agent, 'action:harnessHappyGhast', () => harnessHappyGhast(agent, getSkills()), 2)
    }];
}
