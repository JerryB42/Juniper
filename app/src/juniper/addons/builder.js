// The blueprint builder: Juniper plans a build first, then places it from the
// plan and checks it.
//
//   1. Design: a saved blueprint with that name, or a new one from Sonnet (one call).
//   2. Materials: count what is needed, craft simple things he has the
//      ingredients for (planks, stairs, slabs, doors...), and tell him what to
//      gather if too much is missing.
//   3. Site: a flat, clear spot near him on natural ground, never on top of
//      another build. The front (door side) turns to face him.
//   4. Build: clear the space, fill small dips under the floor, then place
//      layer by layer from the bottom, each block against a neighbour, with
//      stairs, slabs, logs, doors, torches and lanterns turned the right way.
//      Attached things (torches, doors, lanterns, ladders) go in last.
//   5. Check: compare every block with the plan and fix what is missing or
//      wrong (up to two rounds), take away any dirt pillars he stood on, and
//      pick up what he dropped.
//   6. Look (optional): a picture of the finished build and an honest opinion.
// Progress is saved, so an interrupted build (night, a creeper) carries on
// where it stopped when he asks for it again.
import {
    DIR, OPPOSITE, YAW, PITCH_DOWN, PITCH_UP, INTERACTABLE, REPLACEABLE, isAirName,
    cells, dims, rotate, turnsToFace, materials, missingFrom, describeItems, matches,
    facingRule, itemForBlock, slugify, parseState
} from './blueprint.js';
import { placeGuards } from '../home.js';
import * as spend from '../spend.js';

const FLOOR_ONLY = /carpet$|pressure_plate$|^rail$|_rail$|^redstone_wire$|^snow$|_sapling$|^torch$|^soul_torch$|^redstone_torch$|^copper_torch$|^flower_pot$|^candle$|_candle$|^lily_pad$|^dandelion$|^poppy$|^blue_orchid$|^allium$|^azure_bluet$|_tulip$|^oxeye_daisy$|^cornflower$|^lily_of_the_valley$|^short_grass$|^fern$|_mushroom$|^sweet_berry_bush$|^sugar_cane$|^bamboo$|^cactus$/;
const ATTACHED = /torch$|lantern$|_door$|_trapdoor$|^ladder$|_sign$|_banner$|_button$|^lever$|carpet$|pressure_plate$|_bed$|flower_pot$|_rail$|^rail$|_head$|_skull$|candle$|^tripwire_hook$|^chain$|^lightning_rod$|^end_rod$|_sapling$|^painting$/;
const NATURAL_GROUND = /^(grass_block|dirt|coarse_dirt|podzol|rooted_dirt|mycelium|stone|granite|diorite|andesite|deepslate|tuff|calcite|sand|red_sand|gravel|sandstone|red_sandstone|snow_block|clay|moss_block|mud|packed_mud|terracotta|.*_terracotta|dripstone_block|netherrack|soul_sand|soul_soil|blackstone|basalt|end_stone|ice|packed_ice|blue_ice|mossy_cobblestone)$/;
const TREE = /_log$|_leaves$|_wood$|^mushroom_stem$|_mushroom_block$|^bamboo$|^cactus$/;
const SCAFFOLD_CHOICES = ['dirt', 'cobblestone', 'netherrack', 'cobbled_deepslate', 'andesite', 'diorite', 'granite', 'tuff'];
const FILL_CHOICES = ['dirt', 'cobblestone', 'cobbled_deepslate', 'stone', 'andesite', 'diorite', 'granite', 'tuff', 'netherrack', 'coarse_dirt'];

const dbg = (...a) => { if (process.env.JUNIPER_BUILD_DEBUG) console.log('[build]', ...a); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const key = p => `${p.x},${p.y},${p.z}`;

class Stop extends Error { constructor() { super('stopped'); this.stopped = true; } }

export class Builder {
    constructor({ agent, cfg, designer, store, dayLog, lessons, skills, world, Vec3, pf, makeItem, isCreative, getRecipes, researcher = null }) {
        Object.assign(this, { agent, cfg, designer, store, dayLog, lessons, skills, world, Vec3, pf, makeItem, getRecipes, researcher });
        this.isCreative = isCreative || (() => agent.bot.game?.gameMode === 'creative');
        this.busy = false;
    }

    get bot() { return this.agent.bot; }
    log(msg) { this.skills.log(this.bot, msg); }
    say(msg) { console.log(`[thought] ${msg}`); } // progress stays private; he talks through his own replies
    checkStop() { if (this.bot.interrupt_code) throw new Stop(); }
    // Waits for a slow step (a Claude call, a photo) but gives up at once when he
    // is asked to stop, so a new command never waits on it. Mindcraft kills the
    // whole program if an action ignores a stop for 10 seconds.
    async interruptible(promise) {
        let timer;
        const stopped = new Promise((_, reject) => {
            timer = setInterval(() => { if (this.bot.interrupt_code) reject(new Stop()); }, 200);
        });
        try { return await Promise.race([promise, stopped]); }
        finally { clearInterval(timer); }
    }

    // ------------------------------------------------------------------ list
    listText() {
        const all = this.store.list();
        if (!all.length) return 'You have no saved blueprints yet. Use !buildBlueprint("what you want to build") to design one.';
        const builds = this.store.builds();
        return 'Your blueprints:\n' + all.slice(0, 15).map(b => {
            const r = builds[b.id];
            const d = dims(b);
            const state = r?.status === 'done' ? `built at ${r.origin.x}, ${r.origin.y}, ${r.origin.z}` :
                r?.status === 'building' ? `half built at ${r.origin.x}, ${r.origin.y}, ${r.origin.z}` : 'not built yet';
            return `- "${b.name}" (${d.x}x${d.z}, ${d.y} tall, ${countBlocks(b)} blocks): ${state}`;
        }).join('\n');
    }

    // ------------------------------------------------------------------ main
    // Returns a short report for Juniper, or null when it was interrupted.
    async build(request) {
        if (this.busy) return 'You are already building.';
        this.busy = true;
        const bot = this.bot;
        const pauseTimer = setInterval(() => { try { bot.modes?.pause('unstuck'); } catch { } }, 3000);
        try { bot.modes?.pause('unstuck'); } catch { }
        try {
            return await this._build(String(request || '').trim());
        } catch (err) {
            if (err.stopped) return null;
            console.error('[juniper] blueprint builder error:', err);
            return `The build stopped because of a problem: ${err.message}. Your progress is saved; try !buildBlueprint again.`;
        } finally {
            clearInterval(pauseTimer);
            this.cleanupListeners();
            try { bot.pathfinder?.stop(); } catch { }
            this.busy = false;
        }
    }

    async _build(request) {
        const bot = this.bot;
        if (!request) return 'Say what to build, like !buildBlueprint("a cozy oak cottage with a lantern by the door").';

        // 1. Design
        let bp = this.store.find(request);
        let designedNow = false;
        if (!bp) {
            this.say('Let me plan it out first...');
            let result;
            // A design already under way for the same request (he was interrupted) is reused, not paid for twice.
            if (!this.pendingDesign || this.pendingDesign.request !== request) {
                const inventory = this.world.getInventoryCounts(bot);
                const lessons = (this.lessons?.list() || []).filter(l => /build|block|roof|wall|house|place/i.test(l)).slice(0, 6);
                const promise = (async () => {
                    // Look up real builds for ideas first (capped per day; skipped if it fails).
                    const references = this.researcher ? await this.researcher.ideas(request).catch(() => null) : null;
                    if (references) this.note(`Juniper looked at real builds online for ideas for "${request}".`);
                    return this.designer.design(request, { inventory, lessons, references });
                })();
                promise.catch(() => { });
                this.pendingDesign = { request, promise };
            }
            try {
                result = await this.interruptible(this.pendingDesign.promise);
                this.pendingDesign = null;
            } catch (err) {
                if (err.stopped) throw err;
                this.pendingDesign = null;
                return `You couldn't finish the plan for "${request}": ${err.message}. You can try again, maybe with a simpler idea.`;
            }
            this.checkStop();
            bp = result.blueprint;
            const total = countBlocks(bp);
            if (total === 0) return 'The plan came out empty. Try describing the build differently.';
            if (total > this.cfg.maxBlocks * 1.5)
                return `The plan for "${bp.name}" needs ${total} blocks, which is too big for now. Ask for something smaller.`;
            bp = this.store.save(bp);
            designedNow = true;
            this.note(`Juniper designed a blueprint: ${bp.name} (${dims(bp).x}x${dims(bp).z}, ${dims(bp).y} tall, ${total} blocks). ${bp.description}`);
        }

        // 2. Where: carry on a build in progress, check a finished one nearby, or pick a new site.
        const record = this.store.builds()[bp.id];
        let origin = null, turns = 0, resuming = false;
        if (record?.origin && (record.status === 'building' ||
            (record.status === 'done' && dist(bot.entity.position, record.origin) < 40))) {
            origin = new this.Vec3(record.origin.x, record.origin.y, record.origin.z);
            turns = record.turns || 0;
            resuming = true;
            if (dist(bot.entity.position, origin) > 12) {
                this.log(`Walking back to ${bp.name} at ${origin.x}, ${origin.y}, ${origin.z}.`);
                await this.goNear(origin, 4, 120000).catch(() => { });
                this.checkStop();
            }
        }

        let plan;
        if (origin) plan = this.layout(bp, origin, turns);
        else {
            const site = this.findSite(bp);
            if (!site) return `You have the blueprint "${bp.name}", but there is no flat, clear spot for it near you (it is ${dims(bp).x} by ${dims(bp).z}). Move to a flatter, open place and try again.`;
            origin = site.origin; turns = site.turns;
            plan = this.layout(bp, origin, turns, site);
        }

        // 3. Materials
        dbg('materials', String(origin), turns, resuming);
        const creative = this.isCreative() || bot.modes?.isOn?.('cheat');
        const registry = bot.registry;
        let need = materials(plan.cells.map(c => c.cell), registry, c => this.isDoneCell(c, plan));
        let have = this.world.getInventoryCounts(bot);
        let missing = creative ? {} : missingFrom(need, have);
        if (Object.keys(missing).length) {
            await this.craftMissing(missing, need);
            this.checkStop();
            have = this.world.getInventoryCounts(bot);
            missing = missingFrom(need, have);
        }
        const needTotal = sum(need), missingTotal = sum(missing);
        if (!creative && needTotal > 0 && missingTotal / needTotal > this.cfg.startWhenMissingAtMost) {
            if (!resuming) this.store.saveBuild(bp.id, { status: 'planned', name: bp.name });
            return `${designedNow ? `You planned "${bp.name}": ${bp.description} ` : ''}To build "${bp.name}" you still need ${describeItems(missing)}. ` +
                `You have ${needTotal - missingTotal} of the ${needTotal} blocks. Gather the rest, then use !buildBlueprint("${bp.name}") again.`;
        }

        // 4. Build
        dbg('building', String(origin), turns, resuming);
        this.store.saveBuild(bp.id, { status: 'building', name: bp.name, origin: v(origin), turns, size: plan.size });
        try { this.agent.memory_bank?.rememberPlace(slugify(bp.name), origin.x, origin.y, origin.z); } catch { }
        if (!resuming || designedNow) this.say(`Building ${bp.name}!`);
        this.prepareMovement(plan, need);
        const stats = { placed: 0, broken: 0, missing: {}, failed: 0 };
        const saveEvery = () => {
            if (stats.placed % 15 === 0)
                this.store.saveBuild(bp.id, { status: 'building', origin: v(origin), turns, placed: (this.store.builds()[bp.id]?.placed || 0) + 15 });
        };

        if (bot.modes?.isOn?.('cheat')) await this.buildWithCommands(plan, stats);
        else {
            await this.clearSpace(plan, stats);
            await this.fillDips(plan, stats);
            const solids = plan.cells.filter(c => c.cell.kind === 'block' && !c.cell.auto && !ATTACHED.test(c.cell.name));
            const attached = plan.cells.filter(c => c.cell.kind === 'block' && !c.cell.auto && ATTACHED.test(c.cell.name));
            for (let y = 0; y < plan.size.y; y++)
                await this.placeAll(solids.filter(c => c.cell.y === y), stats, saveEvery);
            await this.placeAll(attached, stats, saveEvery);
        }

        // 5. Check and fix
        dbg('checking', String(origin), turns, resuming);
        let wrong = this.diff(plan);
        for (let round = 0; round < 2 && wrong.length; round++) {
            this.log(`Checking the build: ${wrong.length} blocks are missing or wrong, fixing them.`);
            for (const c of wrong.filter(c => c.cell.kind === 'air')) { this.checkStop(); if (await this.breakAt(c.pos)) stats.broken++; }
            const fix = wrong.filter(c => c.cell.kind === 'block');
            if (bot.modes?.isOn?.('cheat')) await this.buildWithCommands({ ...plan, cells: fix }, stats);
            else {
                for (const c of fix) {
                    const b = bot.blockAt(c.pos);
                    if (b && b.name === c.cell.name) { await this.breakAt(c.pos); } // right block, wrong way round
                }
                for (let y = 0; y < plan.size.y; y++) await this.placeAll(fix.filter(c => c.cell.y === y && !ATTACHED.test(c.cell.name)), stats);
                await this.placeAll(fix.filter(c => ATTACHED.test(c.cell.name)), stats);
            }
            wrong = this.diff(plan);
        }
        await this.removeScaffolding(stats);
        try { await this.skills.pickupNearbyItems(bot); } catch { }
        await this.stepOutside(plan).catch(err => { if (err.stopped) throw err; });

        // 6. Record and report
        dbg('reporting', String(origin), turns, resuming);
        const missingLeft = creative ? {} : missingFrom(materials(plan.cells.map(c => c.cell), registry, c => this.isDoneCell(c, plan)), this.world.getInventoryCounts(bot));
        const wrongBlocks = wrong.filter(c => c.cell.kind === 'block').length;
        const wrongAir = wrong.length - wrongBlocks;
        const done = wrong.length === 0;
        const prev = this.store.builds()[bp.id] || {};
        const rec = this.store.saveBuild(bp.id, {
            status: done || wrongBlocks <= Math.max(2, plan.blockCount * 0.03) ? 'done' : 'building',
            origin: v(origin), turns, placed: (prev.placed || 0) + stats.placed, wrong: wrong.length,
            finished: done ? new Date().toISOString() : prev.finished
        });
        if (rec.status === 'done') this.store.noteFinished(bp, { ...rec, placed: stats.placed });

        let report;
        if (done) report = `You finished "${bp.name}" at ${origin.x}, ${origin.y}, ${origin.z}! Every block matches the blueprint (${stats.placed} placed this time).`;
        else if (Object.keys(missingLeft).length)
            report = `You built most of "${bp.name}" at ${origin.x}, ${origin.y}, ${origin.z} (${stats.placed} blocks placed). ${wrongBlocks} blocks are still missing because you ran out of ${describeItems(missingLeft, 6)}. Gather those and use !buildBlueprint("${bp.name}") again to finish it.`;
        else report = `You built "${bp.name}" at ${origin.x}, ${origin.y}, ${origin.z} (${stats.placed} blocks placed), but ${wrongBlocks + wrongAir} blocks are not quite right yet. Use !buildBlueprint("${bp.name}") again to have another go at them.`;
        report += ` The place is remembered as "${slugify(bp.name)}".`;
        this.note(`Juniper ${done ? 'finished building' : 'worked on'} ${bp.name} at ${origin.x}, ${origin.y}, ${origin.z}: placed ${stats.placed} blocks${stats.failed ? `, ${stats.failed} placements failed` : ''}${wrong.length ? `, ${wrong.length} blocks still wrong` : ''}.`);

        if (done && this.cfg.lookWhenDone) {
            const look = await this.lookAtBuild(bp, plan).catch(err => { console.warn('[juniper] could not look at the build:', err.message); return null; });
            const opinion = typeof look === 'string' ? look : look?.opinion;
            if (opinion) {
                report += ` You stepped back and looked at it: ${opinion}`;
                this.note(`Juniper looked at ${bp.name}: ${opinion}`);
            }
            // Something looks off: change the plan a little and fix it in place (once per build).
            if (look && typeof look === 'object' && !look.looksGood && look.change) {
                const fixed = await this.fixFromReview(bp, look.change).catch(err => { if (err.stopped) throw err; console.warn('[juniper] build review fix failed:', err.message); return null; });
                if (fixed) report += ` ${fixed}`;
            }
        }
        return report;
    }

    note(text) { try { this.dayLog?.record('system', text, this.agent.name); } catch { } }

    // ------------------------------------------------------------------ layout
    // World positions for every cell, after turning the blueprint.
    layout(bp, origin, turns, site = null) {
        const turned = rotate(bp, turns);
        const size = dims(turned);
        const list = cells(turned).map(cell => ({ cell, pos: origin.offset(cell.x, cell.y, cell.z) }));
        const box = { x0: origin.x, y0: origin.y, z0: origin.z, x1: origin.x + size.x - 1, y1: origin.y + size.y - 1, z1: origin.z + size.z - 1 };
        return { bp: turned, size, cells: list, box, origin, turns, site, blockCount: list.filter(c => c.cell.kind === 'block' && !c.cell.auto).length,
            byKey: new Map(list.map(c => [key(c.pos), c])) };
    }

    inBox(p, box, pad = 0) {
        if (!p || !box) return false;   // a block type with no place (findBlocks' quick check)
        return p.x >= box.x0 - pad && p.x <= box.x1 + pad && p.y >= box.y0 - pad && p.y <= box.y1 + pad && p.z >= box.z0 - pad && p.z <= box.z1 + pad;
    }

    isDoneCell(cell, plan) {
        const c = plan.cells.find(pc => pc.cell === cell);
        return c ? matches(cell, this.bot.blockAt(c.pos)) : false;
    }

    diff(plan) {
        return plan.cells.filter(c => !c.cell.auto && !matches(c.cell, this.bot.blockAt(c.pos)));
    }

    // ------------------------------------------------------------------ site
    findSite(bp) {
        const bot = this.bot;
        const { x: W0, z: D0, y: H } = dims(bp);
        // the spot he picked with !planBuild, if any, so a build goes there even after he walked off to gather
        const hint = this.spotHint?.();
        const me = hint ? new this.Vec3(Math.floor(hint.x), Math.floor(hint.y), Math.floor(hint.z)) : bot.entity.position.floored();
        const R = this.cfg.siteSearchRadius;
        const others = Object.values(this.store.builds()).filter(r => r.origin && r.size && r.status !== 'planned');
        const span = R + Math.max(W0, D0) + 2;
        const cols = new Map();
        const column = (x, z) => {
            const k = x + ',' + z;
            if (cols.has(k)) return cols.get(k);
            let info = null;
            for (let y = me.y + 10; y >= me.y - 12; y--) {
                const b = bot.blockAt(new this.Vec3(x, y, z));
                if (!b) { info = { bad: true }; break; }
                if (REPLACEABLE.has(b.name) || isAirName(b.name)) {
                    if (b.name === 'water' || b.name === 'lava') { info = { bad: true }; break; }
                    continue;
                }
                if (b.name === 'lava' || b.name === 'water') { info = { bad: true }; break; }
                if (placeGuards.some(g => g(b.position))) { info = { bad: true }; break; } // Kai's protected areas
                if (TREE.test(b.name)) { info = { y, tree: true }; break; }
                info = NATURAL_GROUND.test(b.name) ? { y } : { y, manMade: true };
                break;
            }
            cols.set(k, info || { bad: true });
            return cols.get(k);
        };
        let best = null;
        for (const [W, D, parity] of [[W0, D0, 0], [D0, W0, 1]]) {
            if (parity === 1 && W0 === D0) break;
            for (let dx = -R; dx <= R; dx++) for (let dz = -R; dz <= R; dz++) {
                const x0 = me.x + dx - Math.floor(W / 2), z0 = me.z + dz - Math.floor(D / 2);
                const hs = []; let trees = 0, ok = true;
                for (let x = x0 - 1; x <= x0 + W && ok; x++) for (let z = z0 - 1; z <= z0 + D; z++) {
                    const c = column(x, z);
                    const edge = x < x0 || x >= x0 + W || z < z0 || z >= z0 + D;
                    if (c.bad || c.manMade) { if (!edge || c.manMade) { ok = false; break; } continue; }
                    if (edge) continue;
                    if (c.tree) trees++;
                    hs.push(c.y);
                }
                if (!ok || !hs.length) continue;
                const ground = mode(hs);
                const lo = Math.min(...hs), hi = Math.max(...hs);
                if (ground - lo > 2 || hi - ground > 3) continue;
                const box = { x0, z0, x1: x0 + W - 1, z1: z0 + D - 1, y0: ground + 1, y1: ground + H };
                if (others.some(r => overlaps(box, r, 3))) continue;
                const rough = hs.reduce((a, h) => a + Math.abs(h - ground), 0);
                const score = rough * 2 + trees * 6 + Math.hypot(dx, dz) * 0.6 + Math.abs(ground + 1 - me.y) * 1.5;
                if (!best || score < best.score) best = { score, x0, z0, ground, W, D, parity };
            }
            if (cols.size > 40000) break;
        }
        if (!best) return null;
        // Face the front toward Juniper.
        const cx = best.x0 + best.W / 2, cz = best.z0 + best.D / 2;
        const ddx = me.x + 0.5 - cx, ddz = me.z + 0.5 - cz;
        let face = Math.abs(ddx) > Math.abs(ddz) ? (ddx > 0 ? 'east' : 'west') : (ddz > 0 ? 'south' : 'north');
        let turns = turnsToFace(face);
        if (turns % 2 !== best.parity) {
            face = best.parity === 0 ? (ddz > 0 ? 'south' : 'north') : (ddx > 0 ? 'east' : 'west');
            turns = turnsToFace(face);
        }
        return { origin: new this.Vec3(best.x0, best.ground + 1, best.z0), turns, ground: best.ground };
    }

    // ------------------------------------------------------------------ movement
    prepareMovement(plan, need) {
        const bot = this.bot;
        const m = new this.pf.Movements(bot);
        m.allowParkour = false;
        m.allowSprinting = true;
        m.allow1by1towers = true;
        m.canOpenDoors = true;
        m.digCost = 4;
        m.placeCost = 3;
        // Never dig through this build or his other builds while walking around.
        const boxes = [plan.box, ...Object.values(this.store.builds())
            .filter(r => r.origin && r.size && r.status !== 'planned')
            .map(r => ({ x0: r.origin.x, y0: r.origin.y, z0: r.origin.z, x1: r.origin.x + r.size.x - 1, y1: r.origin.y + r.size.y - 1, z1: r.origin.z + r.size.z - 1 }))];
        m.exclusionAreasBreak = [b => (boxes.some(box => this.inBox(b.position, box)) ? 1000 : 0)];
        m.exclusionAreasPlace = [b => (this.inBox(b.position, plan.box, 0) ? 1000 : 0)];
        const scaffold = SCAFFOLD_CHOICES.filter(n => !need[n]).map(n => bot.registry.itemsByName[n]?.id).filter(id => id != null);
        m.scafoldingBlocks = scaffold;
        this.movements = m;
        this.plan = plan;
        this.scaffoldIds = new Set(SCAFFOLD_CHOICES.filter(n => !need[n]).map(n => bot.registry.blocksByName[n]?.id).filter(id => id != null));
        this.scaffold = new Map();
        this.moving = false;
        this.onBlockUpdate = (oldB, newB) => {
            if (!this.moving || !newB || !this.scaffoldIds.has(newB.type)) return;
            if (oldB && !REPLACEABLE.has(oldB.name) && !isAirName(oldB.name)) return;
            if (this.inBox(newB.position, plan.box)) return;
            this.scaffold.set(key(newB.position), newB.position.clone());
        };
        bot.on('blockUpdate', this.onBlockUpdate);
    }

    cleanupListeners() {
        if (this.onBlockUpdate) { this.bot.removeListener('blockUpdate', this.onBlockUpdate); this.onBlockUpdate = null; }
    }

    async goto(goal, ms = 25000) {
        const bot = this.bot;
        this.checkStop();
        dbg('goto', goal.constructor?.name, goal.x, goal.y, goal.z, 'from', String(bot.entity.position.floored()));
        bot.pathfinder.setMovements(this.movements || new this.pf.Movements(bot));
        this.moving = true;
        let timer;
        try {
            await Promise.race([
                bot.pathfinder.goto(goal),
                new Promise((_, rej) => { timer = setTimeout(() => { bot.pathfinder.stop(); rej(new Error('took too long to get there')); }, ms); })
            ]);
        } finally { clearTimeout(timer); this.moving = false; }
        this.checkStop();
    }

    async goNear(pos, range, ms) { return this.goto(new this.pf.goals.GoalNear(pos.x, pos.y, pos.z, range), ms); }

    eye() { const p = this.bot.entity.position; return p.offset(0, this.bot.entity.eyeHeight ?? 1.62, 0); }

    blocksBody(target, at = this.bot.entity.position) {
        return at.x + 0.3 > target.x && at.x - 0.3 < target.x + 1 && at.z + 0.3 > target.z && at.z - 0.3 < target.z + 1 &&
            at.y + 1.8 > target.y && at.y < target.y + 1;
    }

    // Get to where `point` (a spot on a block face) is within reach, without
    // standing in `target` when the block there is solid.
    async reach(point, target, solid = true) {
        const bot = this.bot;
        const reachOk = () => this.eye().distanceTo(point) <= this.cfg.reach && !(solid && this.blocksBody(target));
        if (reachOk()) return true;
        // Candidate standing spots near the target, closest to Juniper first.
        const spots = [];
        const t = target;
        for (let dx = -4; dx <= 4; dx++) for (let dz = -4; dz <= 4; dz++) for (let dy = -4; dy <= 2; dy++) {
            const p = new this.Vec3(t.x + dx, t.y + dy, t.z + dz);
            const eye = p.offset(0.5, 1.62, 0.5);
            if (eye.distanceTo(point) > this.cfg.reach - 0.3) continue;
            if (solid && this.blocksBody(target, p.offset(0.5, 0, 0.5))) continue;
            const feet = bot.blockAt(p), head = bot.blockAt(p.offset(0, 1, 0)), below = bot.blockAt(p.offset(0, -1, 0));
            if (!feet || !head || !below) continue;
            if (!passable(feet) || !passable(head) || below.boundingBox !== 'block') continue;
            if (below.name === 'water' || below.name === 'lava') continue;
            spots.push({ p, d: p.distanceTo(bot.entity.position) });
        }
        spots.sort((a, b) => a.d - b.d);
        for (const s of spots.slice(0, 3)) {
            try { await this.goto(new this.pf.goals.GoalBlock(s.p.x, s.p.y, s.p.z), 10000); }
            catch (err) { if (err.stopped) throw err; continue; }
            if (reachOk()) return true;
        }
        // Nowhere to stand: let the pathfinder climb (it may stack dirt next to the build).
        try { await this.goto(new this.pf.goals.GoalNear(t.x, t.y, t.z, 3), 30000); } catch (err) { if (err.stopped) throw err; }
        if (solid && this.blocksBody(target)) {
            try { await this.goto(new this.pf.goals.GoalInvert(new this.pf.goals.GoalNear(t.x, t.y, t.z, 1.5)), 8000); } catch (err) { if (err.stopped) throw err; }
        }
        return reachOk();
    }

    // ------------------------------------------------------------------ breaking
    async breakAt(pos) {
        const bot = this.bot;
        this.checkStop();
        let block = bot.blockAt(pos);
        if (!block || REPLACEABLE.has(block.name) || isAirName(block.name)) return true;
        if (block.name === 'bedrock' || block.hardness == null || block.hardness < 0) return false;
        if (!(await this.reach(pos.offset(0.5, 0.5, 0.5), pos, false))) return false;
        block = bot.blockAt(pos);
        if (!block || REPLACEABLE.has(block.name) || isAirName(block.name)) return true;
        try {
            if (!this.isCreative()) {
                if (bot.tool?.equipForBlock) await bot.tool.equipForBlock(block, {});
                if (typeof bot.digTime === 'function' && bot.digTime(block) > 12000) return false;
            }
            await bot.dig(block, true);
        } catch (err) {
            if (this.bot.interrupt_code) throw new Stop();
            return false;
        }
        const after = bot.blockAt(pos);
        return !after || REPLACEABLE.has(after.name) || isAirName(after.name);
    }

    async clearSpace(plan, stats) {
        const bot = this.bot;
        const todo = plan.cells.filter(c => {
            const b = bot.blockAt(c.pos);
            if (c.cell.auto || !b || REPLACEABLE.has(b.name) || isAirName(b.name)) return false;
            if (c.cell.kind === 'air') return true;
            return !matches(c.cell, b); // wrong block where a block goes
        }).sort((a, b) => b.pos.y - a.pos.y || a.pos.distanceTo(bot.entity.position) - b.pos.distanceTo(bot.entity.position));
        if (todo.length) this.log(`Clearing ${todo.length} blocks out of the way.`);
        for (const c of todo) { if (await this.breakAt(c.pos)) stats.broken++; }
    }

    // Fill small dips under the floor so the build doesn't float.
    async fillDips(plan, stats) {
        const bot = this.bot;
        const holes = [];
        for (const c of plan.cells) {
            if (c.cell.y !== 0 || c.cell.kind !== 'block' || ATTACHED.test(c.cell.name)) continue;
            for (let d = 1; d <= 3; d++) {
                const p = c.pos.offset(0, -d, 0);
                const b = bot.blockAt(p);
                if (!b || !(REPLACEABLE.has(b.name) || isAirName(b.name))) break;
                holes.push(p);
            }
        }
        if (!holes.length) return;
        const inv = this.world.getInventoryCounts(bot);
        const filler = FILL_CHOICES.find(n => (inv[n] || 0) >= 1) || (this.isCreative() ? 'dirt' : null);
        if (!filler) { this.log('There are dips under the floor, but you have no dirt or cobblestone to fill them.'); return; }
        holes.sort((a, b) => a.y - b.y);
        const cellsToFill = holes.map(p => ({ pos: p, cell: { kind: 'block', name: filler, props: {}, x: 0, y: -1, z: 0 } }));
        await this.placeAll(cellsToFill, stats);
    }

    // ------------------------------------------------------------------ placing
    // Place a set of cells, always picking the closest one that has something
    // to be placed against. Cells that fail get a few more tries later.
    async placeAll(list, stats, onPlaced = () => { }) {
        const bot = this.bot;
        let pending = list.filter(c => !matches(c.cell, bot.blockAt(c.pos)));
        const tries = new Map();
        while (pending.length) {
            this.checkStop();
            const here = bot.entity.position;
            let pick = null, pickD = Infinity;
            for (const c of pending) {
                const d = c.pos.distanceTo(here) + (tries.get(c) || 0) * 6;
                if (d < pickD && this.plansFor(c).length) { pick = c; pickD = d; }
            }
            if (!pick) break; // nothing left has a neighbour to build on
            const result = await this.placeOne(pick);
            if (result === 'ok' || result === 'present') {
                pending = pending.filter(c => c !== pick);
                if (result === 'ok') { stats.placed++; onPlaced(); }
            } else if (result === 'missing') {
                const item = itemForBlock(pick.cell.name, bot.registry);
                stats.missing[item] = (stats.missing[item] || 0) + 1;
                // Nothing to place: drop every other cell needing the same item.
                const same = pending.filter(c => itemForBlock(c.cell.name, bot.registry) === item);
                pending = pending.filter(c => !same.includes(c));
            } else {
                const n = (tries.get(pick) || 0) + 1;
                tries.set(pick, n);
                if (n >= 3) { pending = pending.filter(c => c !== pick); stats.failed++; }
            }
        }
    }

    // Ways to place this cell, best first: which neighbour to click, which face,
    // where on the face, and which way to look.
    plansFor(c) {
        const bot = this.bot;
        const { name, props } = c.cell;
        const pos = c.pos;
        const V = this.Vec3;
        const rule = facingRule(name);
        const facing = props.facing;
        const item = itemForBlock(name, bot.registry);
        const plans = [];
        const add = (faceName, opt = {}) => {
            // faceName: the face of the reference block we click, which points toward pos.
            const f = DIR[faceName];
            const refPos = pos.offset(-f.x, -f.y, -f.z);
            const ref = bot.blockAt(refPos);
            if (!ref || ref.boundingBox !== 'block' || REPLACEABLE.has(ref.name) || INTERACTABLE.test(ref.name)) return;
            if (/_slab$/.test(ref.name) && ref.name === item && faceName === 'up') return; // would make a double slab
            const delta = { x: 0.5 + f.x * 0.5, y: 0.5 + f.y * 0.5, z: 0.5 + f.z * 0.5 };
            if (f.y === 0 && opt.dy != null) delta.y = opt.dy;
            plans.push({ refPos, face: new V(f.x, f.y, f.z), faceName, delta, yaw: opt.yaw, pitch: opt.pitch, second: opt.second });
        };
        const sides = ['north', 'south', 'east', 'west'];
        let yaw;
        if (rule === 'look' && YAW[facing] != null) yaw = YAW[facing];
        if (rule === 'opposite' && YAW[OPPOSITE[facing]] != null) yaw = YAW[OPPOSITE[facing]];

        const half = props.half === 'top' || props.type === 'top' ? 'top' : 'bottom';
        if (rule === 'wall' && DIR[facing] && !DIR[facing].y) {
            // Hangs on the block behind it; look toward that block.
            const dy = /_trapdoor$/.test(name) ? (half === 'top' ? 0.8 : 0.2) : 0.5;
            add(facing, { dy, yaw: YAW[OPPOSITE[facing]], pitch: 0 });
            if (/_trapdoor$/.test(name)) add(half === 'top' ? 'down' : 'up', { yaw: YAW[OPPOSITE[facing]] });
            return plans;
        }
        if (rule === 'face' && props.face) {
            if (props.face === 'floor') add('up', { yaw: YAW[facing], pitch: PITCH_DOWN });
            else if (props.face === 'ceiling') add('down', { yaw: YAW[facing], pitch: PITCH_UP });
            else if (DIR[facing]) add(facing, { yaw: YAW[OPPOSITE[facing]], pitch: 0 });
            return plans;
        }
        if (/lantern$/.test(name)) {
            if (props.hanging === 'true') add('down', { pitch: PITCH_UP });
            else add('up', { pitch: PITCH_DOWN });
            return plans;
        }
        if (FLOOR_ONLY.test(name) || /_door$|_bed$/.test(name)) {
            add('up', { yaw, pitch: /_door$|_bed$/.test(name) ? undefined : PITCH_DOWN });
            return plans;
        }
        if (props.axis) {
            const order = props.axis === 'y' ? ['up', 'down'] : props.axis === 'x' ? ['east', 'west'] : ['south', 'north'];
            for (const f of order) add(f);
            if (plans.length) return plans;
        }
        if (/_stairs$|_slab$/.test(name)) {
            if (half === 'top') { add('down', { yaw }); for (const s of sides) add(s, { yaw, dy: 0.8 }); }
            else { add('up', { yaw }); for (const s of sides) add(s, { yaw, dy: 0.2 }); }
            if (props.type === 'double') for (const p of plans) p.second = true;
            return plans;
        }
        add('up', { yaw });
        for (const s of sides) add(s, { yaw });
        add('down', { yaw });
        return plans;
    }

    async placeOne(c) {
        const bot = this.bot;
        this.checkStop();
        const cur = bot.blockAt(c.pos);
        if (!cur) return 'fail';
        if (matches(c.cell, cur)) return 'present';
        if (!REPLACEABLE.has(cur.name) && !isAirName(cur.name)) {
            if (!(await this.breakAt(c.pos))) return 'fail';
        }
        const itemName = itemForBlock(c.cell.name, bot.registry);
        if (!itemName) return 'fail';
        let item = bot.inventory.items().find(i => i.name === itemName);
        if (!item && this.isCreative() && this.makeItem) {
            await bot.creative.setInventorySlot(36, this.makeItem(itemName, 64));
            item = bot.inventory.items().find(i => i.name === itemName);
        }
        if (!item) return 'missing';
        const solid = !ATTACHED.test(c.cell.name) || /_door$|_trapdoor$/.test(c.cell.name);
        for (const plan of this.plansFor(c).slice(0, 3)) {
            this.checkStop();
            const point = plan.refPos.offset(plan.delta.x, plan.delta.y, plan.delta.z);
            if (!(await this.reach(point, c.pos, solid))) { if (process.env.JUNIPER_BUILD_DEBUG) console.log('[build] could not reach', c.cell.name, String(c.pos), String(this.bot.entity.position)); continue; }
            const ref = bot.blockAt(plan.refPos);
            if (!ref || ref.boundingBox !== 'block') continue;
            try {
                item = bot.inventory.items().find(i => i.name === itemName);
                if (!item) return 'missing';
                if (bot.heldItem?.name !== itemName) await bot.equip(item, 'hand');
                await this.lookFor(plan, point);
                await bot._placeBlockWithOptions(ref, plan.face, { delta: plan.delta, forceLook: 'ignore', swingArm: 'right' });
            } catch (err) {
                if (bot.interrupt_code) throw new Stop();
                if (process.env.JUNIPER_BUILD_DEBUG) console.log('[build] place failed', c.cell.name, String(c.pos), err.message);
                await sleep(150);
                if (matches(c.cell, bot.blockAt(c.pos))) return 'ok';
                continue;
            }
            if (plan.second) {
                // Double slab: click the top of the bottom slab with another slab.
                const placed = bot.blockAt(c.pos);
                if (placed?.name === c.cell.name) {
                    try {
                        await this.lookFor({ ...plan, pitch: PITCH_DOWN }, c.pos.offset(0.5, 0.5, 0.5));
                        await bot._genericPlace(placed, new this.Vec3(0, 1, 0), { delta: { x: 0.5, y: 0.5, z: 0.5 }, forceLook: 'ignore', swingArm: 'right' });
                        await this.waitForChange(c.pos, 1500);
                    } catch { }
                }
            }
            await sleep(this.cfg.placeDelayMs);
            if (matches(c.cell, bot.blockAt(c.pos))) return 'ok';
            const now = bot.blockAt(c.pos);
            if (now && now.name === c.cell.name) return 'ok'; // there, maybe turned wrong; the check pass fixes it
        }
        return 'fail';
    }

    // Turn to look the way the block needs, and make sure the server heard it
    // before the click (the game reads the player's facing for stairs, doors...).
    async lookFor(plan, point) {
        const bot = this.bot;
        const eye = this.eye();
        const d = point.minus(eye);
        let yaw = Math.atan2(-d.x, -d.z);
        let pitch = Math.atan2(d.y, Math.sqrt(d.x * d.x + d.z * d.z));
        if (plan.yaw != null) yaw = plan.yaw;
        if (plan.pitch != null) pitch = plan.pitch;
        await bot.look(yaw, pitch, true);
        await waitTicks(bot, 2);
    }

    waitForChange(pos, ms) {
        return new Promise(resolve => {
            const ev = `blockUpdate:${pos}`;
            const done = () => { clearTimeout(t); this.bot.removeListener(ev, done); resolve(); };
            const t = setTimeout(done, ms);
            this.bot.on(ev, done);
        });
    }

    // Servers where Juniper may use commands: /setblock everything exactly.
    async buildWithCommands(plan, stats) {
        const bot = this.bot;
        for (const c of [...plan.cells].sort((a, b) => a.pos.y - b.pos.y)) {
            this.checkStop();
            if (c.cell.auto || matches(c.cell, bot.blockAt(c.pos))) continue;
            const props = { ...(c.cell.props || {}) };
            const state = c.cell.kind === 'air' ? 'air' : `${c.cell.name}${Object.keys(props).length ? `[${Object.entries(props).map(([k, val]) => `${k}=${val}`).join(',')}]` : ''}`;
            bot.chat(`/setblock ${c.pos.x} ${c.pos.y} ${c.pos.z} ${state}`);
            stats.placed++;
            await sleep(60);
        }
        await sleep(500);
    }

    // ------------------------------------------------------------------ tidy
    async removeScaffolding(stats) {
        if (!this.scaffold?.size) return;
        const list = [...this.scaffold.values()].sort((a, b) => b.y - a.y);
        this.log(`Taking away ${list.length} blocks you stood on while building.`);
        for (const p of list) {
            const b = this.bot.blockAt(p);
            if (!b || !this.scaffoldIds.has(b.type)) continue;
            try { if (await this.breakAt(p)) stats.broken++; } catch (err) { if (err.stopped) throw err; }
        }
        this.scaffold.clear();
    }

    // Walk out the front, so he isn't left on the roof or shut inside.
    frontSpot(plan, extra = 2) {
        const { size, origin } = plan;
        const f = DIR[['south', 'west', 'north', 'east'][plan.turns % 4]];
        const half = (f.x ? size.x : size.z) / 2;
        const center = origin.offset(size.x / 2, 0, size.z / 2);
        return { center, spot: center.offset(f.x * (half + extra), 0, f.z * (half + extra)).floored() };
    }

    async stepOutside(plan) {
        const p = this.bot.entity.position;
        if (!this.inBox(p.floored(), plan.box, 1)) return;
        const { spot } = this.frontSpot(plan, 2);
        await this.goto(new this.pf.goals.GoalNear(spot.x, plan.origin.y, spot.z, 1), 20000);
    }

    // Step back, take a picture and ask what it looks like.
    async lookAtBuild(bp, plan) {
        const camera = this.agent.vision_interpreter?.camera;
        if (!camera || !this.agent.vision_interpreter?.allow_vision) return null;
        const { size, origin } = plan;
        const { spot, center: c0 } = this.frontSpot(plan, 5);
        const center = c0.offset(0, size.y / 2, 0);
        try { await this.goto(new this.pf.goals.GoalNear(spot.x, origin.y, spot.z, 2), 20000); } catch (err) { if (err.stopped) throw err; }
        await this.bot.lookAt(center, true);
        await waitTicks(this.bot, 3);
        const filename = await this.interruptible(camera.capture());
        const { readFileSync } = await import('node:fs');
        const buf = readFileSync(`${this.agent.vision_interpreter.fp}/${filename}.jpg`);
        if (typeof this.designer.review === 'function') return await this.interruptible(this.designer.review(bp, buf));
        return await this.interruptible(this.designer.judge(bp, buf));
    }

    // ------------------------------------------------------------------ review
    // One small redesign from what he saw, same size, then build the
    // difference at the same spot. Not for schematics (they are exact copies),
    // at most cfg.reviewFixesPerDay a day, and never over the daily budget.
    async fixFromReview(bp, change) {
        if (this.reviewing || bp.source?.type === 'schematic' || this.cfg.reviewFixes === false) return null;
        if (!this.reviewBudget()) return null;
        this.reviewing = true;
        try {
            this.log(`Fixing ${bp.name}: ${change}`);
            const result = await this.interruptible(this.designer.design(`Fix this in the build: ${change}. Keep the same size and footprint.`, { existing: bp }));
            this.checkStop();
            const nb = result.blueprint;
            const a = dims(bp), b = dims(nb);
            if (a.x !== b.x || a.y !== b.y || a.z !== b.z) return 'You thought about a fix, but it would change the size, so you left it as it is.';
            nb.id = bp.id; nb.name = bp.name; nb.created = bp.created; nb.replaces = true;
            nb.revised = new Date().toISOString();
            this.store.save(nb); delete nb.replaces;
            this.store.saveBuild(bp.id, { status: 'building' });
            this.note(`Juniper decided to improve ${bp.name}: ${change}`);
            const again = await this._build(bp.id);
            return again ? `You improved it: ${change}. ${again}` : null;
        } finally { this.reviewing = false; }
    }

    reviewBudget() {
        const max = this.cfg.reviewFixesPerDay ?? 3;
        const d = new Date().toISOString().slice(0, 10);
        this.reviewDay = this.reviewDay?.day === d ? this.reviewDay : { day: d, n: 0 };
        if (this.reviewDay.n >= max) return false;
        if (spend.overBudget()) return false;
        this.reviewDay.n++;
        return true;
    }

    // ------------------------------------------------------------------ crafting
    // Craft missing blocks from what he carries (logs -> planks, planks ->
    // stairs, slabs, doors, fences...) without using up anything the build
    // itself needs.
    async craftMissing(missing, need) {
        const bot = this.bot;
        let tries = 0;
        // Planks first, other recipes often use them.
        const order = Object.keys(missing).sort((a, b) => (/_planks$/.test(b) ? 1 : 0) - (/_planks$/.test(a) ? 1 : 0));
        for (const item of order) {
            if (tries++ >= 8) break;
            this.checkStop();
            const recipes = this.mcRecipes(item);
            if (!recipes.length) continue;
            const have = this.world.getInventoryCounts(bot);
            const short = (need[item] || 0) - (have[item] || 0);
            if (short <= 0) continue;
            for (const [ingredients, meta] of recipes.slice(0, 3)) {
                const per = meta?.craftedCount || 1;
                let crafts = Math.ceil(short / per);
                for (const [ing, n] of Object.entries(ingredients)) {
                    const spare = (have[ing] || 0) - (need[ing] || 0);
                    crafts = Math.min(crafts, Math.floor(spare / n));
                }
                if (crafts <= 0) continue;
                try {
                    if (await this.skills.craftRecipe(bot, item, crafts)) break;
                } catch (err) { if (bot.interrupt_code) throw new Stop(); }
            }
        }
    }

    mcRecipes(item) {
        try { return this.getRecipes ? (this.getRecipes(item) || []) : []; } catch { return []; }
    }
}

function passable(b) {
    return b.boundingBox === 'empty' || REPLACEABLE.has(b.name) || isAirName(b.name);
}
function countBlocks(bp) { return cells(bp).filter(c => c.kind === 'block' && !c.auto).length; }
function sum(o) { return Object.values(o).reduce((a, b) => a + b, 0); }
function v(p) { return { x: p.x, y: p.y, z: p.z }; }
function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z); }
function mode(arr) {
    const m = new Map(); let best = arr[0], n = 0;
    for (const a of arr) { const c = (m.get(a) || 0) + 1; m.set(a, c); if (c > n || (c === n && a < best)) { n = c; best = a; } }
    return best;
}
function overlaps(box, rec, pad) {
    const o = rec.origin, s = rec.size;
    return box.x0 - pad <= o.x + s.x - 1 && box.x1 + pad >= o.x && box.z0 - pad <= o.z + s.z - 1 && box.z1 + pad >= o.z &&
        box.y0 - pad <= o.y + s.y - 1 && box.y1 + pad >= o.y;
}
async function waitTicks(bot, n) {
    if (typeof bot.waitForTicks === 'function') return bot.waitForTicks(n);
    return sleep(n * 50);
}
export { parseState };
