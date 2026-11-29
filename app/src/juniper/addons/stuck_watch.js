// Gets Juniper unstuck while he walks somewhere, the way a player would.
//
// Kai: "he gets stuck a lot". Mindcraft only noticed after 20 seconds without
// moving, and then just walked 5 blocks away. Now, while he is walking toward
// a place and isn't getting any closer (and isn't just digging his way there):
//   after 4 s: jump and step forward
//   after 8 s: dig the block in his way (feet and head), or, in a hole, put a
//              block under himself and climb out
//   after 12 s: find another way there
//   after 17 s: give up on that trip, and tell him to do something else
// Kai's protected areas and the ground around home are never dug (bot.dig
// already refuses those), and nothing is dug while he builds.
import { Vec3 } from 'vec3';

export const STAGES = [4, 8, 12, 17];   // seconds without progress
const KEEP = /chest|barrel|shulker|_bed$|door|furnace|smoker|table|anvil|beacon|spawner|portal|bedrock|glass|lantern|torch|sign|frame|crafter|hopper|dispenser|dropper|lectern|bookshelf|bell|cauldron|brewing|enchanting|campfire|respawn_anchor|end_portal_frame|reinforced_deepslate|obsidian/;
const PILLAR = /^(dirt|cobblestone|cobbled_deepslate|netherrack|stone|andesite|diorite|granite|deepslate|tuff|blackstone|sandstone|oak_planks|spruce_planks|birch_planks)$/;

/** Where a pathfinder goal is going, or null for goals that move or flee. */
export function goalTarget(goal) {
    if (!goal || goal.entity || goal.goal || goal.goals) return null;   // follow, flee, composite
    if (goal.pos && Number.isFinite(goal.pos.x)) return { x: goal.pos.x, y: goal.pos.y, z: goal.pos.z };
    if (Number.isFinite(goal.x) && Number.isFinite(goal.z)) return { x: goal.x, y: Number.isFinite(goal.y) ? goal.y : null, z: goal.z };
    return null;
}

export class StuckWatch {
    /**
     * opts: canDig() (false while building), paused() (true while practicing
     * or Kai paused him), onGiveUp({ target, seconds }), log
     */
    constructor(bot, { canDig = () => true, paused = () => false, onGiveUp = () => { }, log = console.log, wait = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
        this.bot = bot;
        this.canDig = canDig;
        this.paused = paused;
        this.onGiveUp = onGiveUp;
        this.log = log;
        this.wait = wait;
        this.reset();
        this.busy = false;
    }

    reset() { this.goal = null; this.best = Infinity; this.bestAt = 0; this.stage = 0; this.trail = []; }

    dist(t) {
        const p = this.bot.entity.position;
        return t.y == null ? Math.hypot(p.x - t.x, p.z - t.z) : Math.hypot(p.x - t.x, p.y - t.y, p.z - t.z);
    }

    /** Call about once a second. Returns what it did, for the log and tests. */
    async tick(now = Date.now()) {
        const bot = this.bot, pf = bot.pathfinder;
        if (this.busy || !bot.entity || !pf) return null;
        const goal = pf.goal;
        const target = goalTarget(goal);
        if (!target || this.paused()) { this.reset(); return null; }
        if (goal !== this.goal) { this.reset(); this.goal = goal; this.best = this.dist(target); this.bestAt = now; }
        const p = bot.entity.position;
        this.trail.push({ t: now, x: p.x, y: p.y, z: p.z });
        while (this.trail.length && now - this.trail[0].t > 8000) this.trail.shift();
        const d = this.dist(target);
        // progress: closer by a block, digging/placing on the way, or walking a real detour
        const old = this.trail[0];
        const moved = old ? Math.hypot(p.x - old.x, p.y - old.y, p.z - old.z) : 0;
        const working = !!bot.targetDigBlock || pf.isMining?.() || pf.isBuilding?.();
        if (d < this.best - 1 || working || (moved >= 3 && now - old.t >= 2500)) {
            if (d < this.best) this.best = d;
            this.bestAt = now; this.stage = 0;
            if (moved >= 3) this.trail = [{ t: now, x: p.x, y: p.y, z: p.z }];
            return null;
        }
        const stuckFor = (now - this.bestAt) / 1000;
        if (this.stage >= STAGES.length || stuckFor < STAGES[this.stage]) return null;
        const step = this.stage++;
        this.busy = true;
        try {
            if (step === 0) { await this.hop(); return 'hop'; }
            if (step === 1) return await this.digOut(target);
            if (step === 2) { this.repath(); return 'repath'; }
            this.giveUp(target, Math.round(stuckFor));
            return 'gave-up';
        } catch (err) {
            this.log(`[stuck] ${['hop', 'dig', 'repath', 'give up'][step]} failed: ${err.message}`);
            return 'failed';
        } finally { this.busy = false; }
    }

    async hop() {
        const bot = this.bot;
        bot.setControlState('jump', true);
        bot.setControlState('forward', true);
        await this.wait(600);
        bot.setControlState('jump', false);
        bot.setControlState('forward', false);
    }

    /** The two blocks in his way toward the target, or climb out of a hole. */
    async digOut(target) {
        const bot = this.bot;
        if (!this.canDig()) { await this.hop(); return 'hop'; }
        const f = bot.entity.position.floored();
        const dx = target.x - f.x, dz = target.z - f.z;
        const step = Math.abs(dx) >= Math.abs(dz) ? new Vec3(Math.sign(dx) || 1, 0, 0) : new Vec3(0, 0, Math.sign(dz) || 1);
        const up = target.y != null && target.y > f.y + 1;
        const spots = up ? [f.offset(0, 2, 0), f.plus(step).offset(0, 1, 0), f.plus(step).offset(0, 2, 0)] : [f.plus(step).offset(0, 1, 0), f.plus(step)];
        let dug = 0;
        for (const s of spots) {
            const b = bot.blockAt(s);
            if (!b || b.boundingBox !== 'block' || KEEP.test(b.name) || !bot.canDigBlock?.(b)) continue;
            try { await bot.tool?.equipForBlock?.(b); } catch { }
            await bot.dig(b, true);
            dug++;
        }
        if (dug) { this.log(`[stuck] dug ${dug} block(s) out of the way`); return 'dig'; }
        if (up && await this.pillar()) return 'pillar';
        await this.hop();
        return 'hop';
    }

    /** One block under himself: jump, place it on the block below, land on it. */
    async pillar() {
        const bot = this.bot;
        const item = bot.inventory?.items?.().find(i => PILLAR.test(i.name));
        const below = bot.blockAt(bot.entity.position.floored().offset(0, -1, 0));
        const head = bot.blockAt(bot.entity.position.floored().offset(0, 2, 0));
        if (!item || !below || below.boundingBox !== 'block' || (head && head.boundingBox === 'block')) return false;
        await bot.equip(item, 'hand');
        await bot.look(bot.entity.yaw, -Math.PI / 2, true);
        bot.setControlState('jump', true);
        await this.wait(350);
        try { await bot.placeBlock(below, new Vec3(0, 1, 0)); } finally { bot.setControlState('jump', false); }
        this.log('[stuck] put a block under himself to climb out');
        return true;
    }

    repath() {
        const pf = this.bot.pathfinder;
        // the same goal, worked out again from where he stands now
        if (pf.movements) pf.setMovements(pf.movements);
        this.log('[stuck] looking for another way');
    }

    giveUp(target, seconds) {
        const bot = this.bot;
        this.log(`[stuck] gave up going to ${Math.round(target.x)} ${target.y == null ? '' : Math.round(target.y) + ' '}${Math.round(target.z)} after ${seconds} s`);
        try { bot.pathfinder.stop(); } catch { }
        try { bot.clearControlStates(); } catch { }
        this.reset();
        this.onGiveUp({ target, seconds });
    }
}

export const GAVE_UP = t => `You got stuck on the way to ${Math.round(t.x)}${t.y == null ? '' : ' ' + Math.round(t.y)} ${Math.round(t.z)}: you tried jumping, digging and another way, and gave up on that trip. ` +
    'Do something else now, or go there a different way later (around, over the top, or by a tunnel).';
