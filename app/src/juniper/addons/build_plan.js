// How Juniper builds, like a real builder instead of putting blocks down at
// random:
//   1. !planBuild finds a good flat, open spot near home (never in Kai's
//      protected areas or on another build), walks there and keeps it.
//   2. It shows what could go there: a half-built build first (finish that),
//      then schematic files he hasn't built, then his own saved designs, then
//      ideas in his style. He picks one.
//   3. !buildSchematic / !buildBlueprint tells him what to gather; the build
//      goes on the kept spot even if he walked off to gather.
// And two guards: !placeHere only for single useful blocks, and !newAction
// never for buildings.
import path from 'node:path';

const SPOT_HOURS = 3;
const SPOT = { x: 11, z: 11, y: 8 };   // room for a cottage with a garden edge

// Single blocks that are fine to put down by hand.
export const SINGLE_USEFUL = /torch$|lantern$|^crafting_table$|furnace$|^smoker$|^chest$|^trapped_chest$|^barrel$|_bed$|campfire$|^anvil$|^chipped_anvil$|^damaged_anvil$|^enchanting_table$|^brewing_stand$|^cauldron$|^composter$|^jukebox$|^lectern$|_table$|^grindstone$|^stonecutter$|^loom$|^bell$|^flower_pot$|_sapling$|_propagule$|^ladder$|_sign$|^item_frame$|^glow_item_frame$|^beacon$|^respawn_anchor$|^ender_chest$|shulker_box$|^hopper$|^scaffolding$|^water_bucket$|^lava_bucket$|^bucket$|^lodestone$|^target$|^note_block$|^bee_nest$|^beehive$|^dispenser$|^dropper$|^lever$|_button$|_pressure_plate$|^tnt$|^end_crystal$|^decorated_pot$|^candle$|_candle$|^conduit$|^crafter$/;

// What a !newAction is about, when it is really a building.
const BUILDING_WORDS = /\b(house|hut|cottage|cabin|home|wall|walls|tower|roof|castle|lighthouse|structure|building|build (a|an|my|the|some)|decorat\w*|pyramid|statue|monument|fence around|garden|porch|dock|bridge to|temple|church|shop|barn|stable|windmill)\b/i;
const NOT_A_BUILDING = /\b(pillar|scaffold|tunnel|dig|mine|stairs? down|escape|shelter for the night|emergency|farm|crop|plant|torch|light up)\b/i;

export function placeHereAllowed(name) { return SINGLE_USEFUL.test(String(name || '').replace(/^minecraft:/, '')); }
export function codeIsABuilding(prompt) { const p = String(prompt || ''); return BUILDING_WORDS.test(p) && !NOT_A_BUILDING.test(p); }

export const NO_LOOSE_BLOCKS = 'You don\'t put loose blocks down one by one: that makes a mess, not a build. ' +
    'To build, use !planBuild to pick a good spot and something to build there, then !buildSchematic or !buildBlueprint. ' +
    'By hand you only place single useful blocks (torch, chest, crafting table, furnace, bed, lantern...).';

/** The spot he picked, while it is fresh and he is in the same dimension and nearby. */
export function keptSpot(state, bot) {
    const s = state.buildSpot;
    if (!s || Date.now() - s.at > SPOT_HOURS * 3600_000) return null;
    if (bot?.game?.dimension && s.dimension && String(bot.game.dimension) !== s.dimension) return null;
    const p = bot?.entity?.position;
    if (p && Math.hypot(p.x - s.x, p.z - s.z) > 96) return null;   // too far for the world around it to be loaded
    return s;
}

function fakeBlueprint(size) {
    const row = Array(size.x).fill('a');
    return { layers: Array.from({ length: size.y }, () => Array.from({ length: size.z }, () => row)) };
}

/**
 * The !planBuild command. deps: getBuilder(agent) -> Builder, listSchematics() -> [{file}],
 * goTo(bot, x, y, z, dist), Vec3.
 */
export function planBuildCommand(state, deps) {
    return {
        name: '!planBuild',
        description: 'Start a real build the way a builder does: find a good flat, open spot near your home and go there, then see what you could build on it ' +
            '(a half-built build to finish, schematic files, your own saved designs, or a new idea). Use this whenever you feel like building something.',
        perform: async function (agent) {
            const bot = agent.bot;
            const builder = await deps.getBuilder(agent);
            const builds = builder.store.builds();
            const bps = builder.store.list();
            const nameOf = id => bps.find(b => b.id === id)?.name || id;

            // A build that was started comes first: finishing is part of building.
            const half = Object.entries(builds).filter(([, r]) => r.status === 'building');
            if (half.length) {
                const [id, r] = half[0];
                const bp = bps.find(b => b.id === id);
                const cmd = bp?.source?.type === 'schematic' ? `!buildSchematic("${path.basename(bp.source.file, path.extname(bp.source.file))}")` : `!buildBlueprint("${nameOf(id)}")`;
                const where = r.origin ? ` at ${r.origin.x}, ${r.origin.y}, ${r.origin.z}` : '';
                return `You already have a half-built build: "${nameOf(id)}"${where}. A real builder finishes first, so carry on with ${cmd}. It tells you what to gather if you are short.`;
            }

            // 1. Where: close to home if he has one, on flat open ground.
            const home = agent.juniperHome?.home;
            const sameDim = home && (!home.dimension || String(bot.game?.dimension || '') === String(home.dimension));
            if (sameDim && Math.hypot(bot.entity.position.x - home.x, bot.entity.position.z - home.z) > 40) {
                try { await deps.goTo(bot, home.x, home.y, home.z, 12); } catch { }
                if (bot.interrupt_code) return;
            }
            state.buildSpot = null;
            const site = builder.findSite(fakeBlueprint(SPOT));
            if (!site) return 'You looked around for a flat, open spot to build on, but everything near here is too bumpy, wet, wooded or already built on. Walk somewhere more open near your home and use !planBuild again.';
            const cx = site.origin.x + Math.floor(SPOT.x / 2), cz = site.origin.z + Math.floor(SPOT.z / 2);
            try { await deps.goTo(bot, cx, site.origin.y, cz, 2); } catch { }
            if (bot.interrupt_code) return;
            state.buildSpot = { x: cx, y: site.origin.y, z: cz, dimension: String(bot.game?.dimension || 'overworld'), at: Date.now() };
            console.log(`[juniper] picked a building spot at ${cx} ${site.origin.y} ${cz}`);

            // 2. What: his choices, most finished-feeling first.
            const doneIds = new Set(Object.entries(builds).filter(([, r]) => r.status === 'done').map(([id]) => id));
            const schemBuilt = new Set(bps.filter(b => b.source?.type === 'schematic' && doneIds.has(b.id)).map(b => b.source.file));
            const schems = (deps.listSchematics() || []).map(s => s.file).filter(f => !schemBuilt.has(f)).slice(0, 6);
            const designs = bps.filter(b => b.source?.type !== 'schematic' && !doneIds.has(b.id) && !builds[b.id]).map(b => b.name).slice(0, 6);
            const lines = [`You found a good spot to build: flat and open, around ${cx}, ${site.origin.y}, ${cz}${sameDim ? ', near your home' : ''}. You're standing on it, and it's kept for you for a few hours.`,
                'Now pick ONE thing to build here:'];
            if (schems.length) lines.push(`- A schematic you haven't built yet: ${schems.map(f => path.basename(f, path.extname(f))).join(', ')}. Use !buildSchematic("name").`);
            if (designs.length) lines.push(`- One of your own designs you haven't built: ${designs.join(', ')}. Use !buildBlueprint("name").`);
            lines.push('- Or design something new in your style with !buildBlueprint("..."), like a cozy cottage with a lantern by the door, a little lighthouse, a fox garden with a pond, or a workshop next to your home.');
            if (!schems.length && state.schematicDownloads) lines.push('- You can also find a ready-made build with !findSchematicsOnline("what").');
            lines.push('Then gather what it says you need, and keep using the same command until the build is finished. Don\'t start anything else on the way.');
            return lines.join('\n');
        }
    };
}
