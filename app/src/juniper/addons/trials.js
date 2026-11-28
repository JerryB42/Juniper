// Trial chambers, the way a player does them: stand by a trial spawner until
// its wave is beaten, pick up the trial keys it drops, and open the vaults
// with them. A breeze knocks arrows away, so it gets the sword.
import { fightMobs } from './fortress.js';

export const DEFAULTS = { enabled: true, maxMinutes: 10, minHealth: 10 };

const wait = ms => new Promise(r => setTimeout(r, ms));
const normDim = d => String(d || 'overworld').replace(/^minecraft:/, '');
const count = (bot, name) => bot.inventory.items().filter(i => i.name === name).reduce((a, i) => a + i.count, 0);
const nice = s => String(s).replace(/_/g, ' ');

export const TRIAL_MOBS = ['breeze', 'zombie', 'husk', 'skeleton', 'stray', 'bogged', 'spider', 'cave_spider', 'slime', 'silverfish'];
const prop = (b, k) => { try { return b.getProperties?.()[k]; } catch { return undefined; } };
export const isOminous = b => String(prop(b, 'ominous')) === 'true';

function blocksNamed(bot, name, maxDistance = 48, n = 16) {
    try { return bot.findBlocks({ matching: b => !!b && b.name === name, maxDistance, count: n }).map(p => bot.blockAt(p)).filter(Boolean); } catch { return []; }
}
const bag = bot => { const m = {}; for (const i of bot.inventory.items()) m[i.name] = (m[i.name] || 0) + i.count; return m; };
function gained(before, after) {
    const out = [];
    for (const [k, v] of Object.entries(after)) if (v > (before[k] || 0)) out.push(`${v - (before[k] || 0)} ${nice(k)}`);
    return out;
}

export async function goToTrialChamber(agent, skills, map) {
    const bot = agent.bot;
    if (normDim(bot.game?.dimension) !== 'overworld') return 'Trial chambers are in the overworld.';
    if (blocksNamed(bot, 'trial_spawner', 32, 1).length) return 'You are already in a trial chamber.';
    const known = map?.nearest?.(bot.entity.position, 'overworld', 1, q => q.kind === 'trial chamber')?.[0];
    if (!known) return 'You have not found a trial chamber yet. They are deep underground, made of copper and tuff; explore caves or the area around y -20 to -40.';
    const ok = await skills.goToPosition(bot, known.x, known.y, known.z, 4);
    return ok ? `You went to the trial chamber at ${known.x}, ${known.y}, ${known.z}.` : `You could not find a way to the trial chamber at ${known.x}, ${known.y}, ${known.z}. You may have to dig down to it.`;
}

// Beat the waves of the trial spawners near him, then open what vaults he can.
export async function raidTrialChamber(agent, skills, { interrupted = () => false, cfg = DEFAULTS } = {}) {
    const bot = agent.bot;
    const c = { ...DEFAULTS, ...cfg };
    if (normDim(bot.game?.dimension) !== 'overworld') return 'Trial chambers are in the overworld.';
    const spawners = blocksNamed(bot, 'trial_spawner', 32, 8)
        .sort((a, b) => a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position));
    if (!spawners.length) return 'There is no trial spawner near you. Go into a trial chamber first (!goToTrialChamber).';
    const before = bag(bot);
    let kills = 0, why = null, rooms = 0;
    for (const s of spawners.slice(0, 4)) {
        if (interrupted()) { why = 'stopped'; break; }
        if ((bot.health ?? 20) < c.minHealth) { why = 'hurt'; break; }
        // a spawner wakes when a player is close
        await skills.goToPosition(bot, s.position.x, s.position.y, s.position.z, 5).catch(() => { });
        const r = await fightMobs(agent, skills, TRIAL_MOBS, 12, { interrupted, cfg: { minHealth: c.minHealth }, waitForSpawn: 8_000 });
        kills += r.kills; rooms++;
        if (r.why === 'hurt' || r.why === 'stopped') { why = r.why; break; }
        await wait(1500);
        try { await skills.pickupNearbyItems(bot); } catch { }
    }
    const fought = gained(before, bag(bot));
    let vaults = '';
    if (!why && ['trial_key', 'ominous_trial_key'].some(k => count(bot, k))) vaults = ' ' + await openVaults(agent, skills, { interrupted });
    const end = why === 'hurt' ? ' You backed off because you got hurt; rest and eat, then come back.' : why === 'stopped' ? ' You stopped.' : '';
    return `You beat ${kills} mobs at ${rooms} trial spawner${rooms === 1 ? '' : 's'}${fought.length ? ` and picked up ${fought.join(', ')}` : ''}.${vaults}${end}`;
}

export async function openVaults(agent, skills, { interrupted = () => false } = {}) {
    const bot = agent.bot;
    const vaults = blocksNamed(bot, 'vault', 32, 16);
    if (!vaults.length) return 'There are no vaults near you.';
    const before = bag(bot);
    let opened = 0, already = 0;
    for (const v of vaults) {
        if (interrupted()) break;
        const key = isOminous(v) ? 'ominous_trial_key' : 'trial_key';
        const k = bot.inventory.items().find(i => i.name === key);
        if (!k) continue;
        await skills.goToPosition(bot, v.position.x, v.position.y, v.position.z, 2).catch(() => { });
        try { await bot.equip(k, 'hand'); await bot.activateBlock(bot.blockAt(v.position)); } catch { continue; }
        await wait(800);
        if (count(bot, key) < (before[key] || 0) - opened) {
            opened++;
            await wait(4000); // it throws its loot out over a few seconds
            try { await skills.pickupNearbyItems(bot); } catch { }
        } else already++;
    }
    const got = gained(before, bag(bot));
    if (!opened) return already ? 'The vaults here won\'t open for you again; each one opens once for each player.' : 'You have no key for the vaults here (ominous vaults need an ominous trial key).';
    return `You opened ${opened} vault${opened === 1 ? '' : 's'} and got ${got.join(', ') || 'nothing you kept'}.`;
}

export const TRIAL_HINT = 'Trial chambers: !goToTrialChamber goes to one you found; !raidTrialChamber beats the waves at its trial spawners and picks up the trial keys, then opens the vaults with them (!openVaults does just that). Breezes knock arrows away, so use a sword. A heavy core and a breeze rod make a mace (!craftRecipe mace).';

export function trialCommands({ getSkills, getMap, cfg = DEFAULTS }) {
    const c = { ...DEFAULTS, ...cfg };
    const run = async (agent, label, fn, minutes = c.maxMinutes) => {
        let out = null;
        const r = await agent.actions.runAction(label, async () => { out = await fn(() => !!agent.bot.interrupt_code); }, { timeout: minutes });
        if (r?.interrupted && !r?.timedout) return;
        if (r?.timedout) return 'That took a long time, so you stopped.';
        return out ?? r?.message;
    };
    return [{
        name: '!goToTrialChamber',
        description: 'Walk to the trial chamber you found (copper and tuff rooms deep underground).',
        perform: agent => run(agent, 'action:goToTrialChamber', () => goToTrialChamber(agent, getSkills(), getMap()), 8)
    }, {
        name: '!raidTrialChamber',
        description: 'In a trial chamber: beat the waves of mobs at its trial spawners, pick up the trial keys, and open the vaults. Bring armor, a sword, food. Stops when you get hurt.',
        perform: agent => run(agent, 'action:raidTrialChamber', i => raidTrialChamber(agent, getSkills(), { interrupted: i, cfg: c }))
    }, {
        name: '!openVaults',
        description: 'Open the vaults near you with your trial keys (an ominous vault needs an ominous trial key). Each vault opens once for you.',
        perform: agent => run(agent, 'action:openVaults', i => openVaults(agent, getSkills(), { interrupted: i }), 3)
    }];
}
