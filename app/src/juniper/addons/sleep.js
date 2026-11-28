// Juniper's bedtime. Each Minecraft evening he stops what he is doing, goes to
// his bed (or finds, crafts and places one), and sleeps. With no bed he rests
// next to a light, because he is scared of the dark. While he sleeps the
// dreamer writes his diary and lessons; in the morning he wakes up knowing them
// and picks his goal back up.
import path from 'node:path';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const SLEEP_FROM = 12542;   // earliest tick a bed works in clear weather
const SLEEP_UNTIL = 23459;  // sunrise
const MAX_TRIES_PER_NIGHT = 3;
const RETRY_MS = 45_000;
const LIGHT_BLOCKS = new Set(['lantern', 'soul_lantern', 'torch', 'wall_torch', 'glowstone', 'sea_lantern',
    'jack_o_lantern', 'campfire', 'shroomlight', 'ochre_froglight', 'verdant_froglight',
    'pearlescent_froglight', 'end_rod', 'redstone_lamp']);
const WOOL_COLORS = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray',
    'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black'];
const QUIET_MODES = ['unstuck', 'elbow_room', 'idle_staring', 'item_collecting', 'hunting', 'torch_placing'];
// If Kai asked him for one of these, bedtime waits.
const BUSY_FOR_KAI = ['action:followPlayer', 'action:goToPlayer', 'action:stay', 'action:givePlayer'];

const wait = ms => new Promise(r => setTimeout(r, ms));

export class Sleeper {
    constructor({ agent, cfg, dreamer, skills, world, botDir, canMessageKai = () => false }) {
        this.agent = agent;
        this.cfg = cfg;
        this.dreamer = dreamer;
        this.skills = skills;
        this.world = world;
        this.stateFile = path.join(botDir, 'dreams', 'sleep_state.json');
        this.canMessageKai = canMessageKai;
        this.night = null;
        this.busy = false;
        this.state = { pausedGoal: null };
    }

    get bot() { return this.agent.bot; }

    start() {
        try { if (existsSync(this.stateFile)) this.state = JSON.parse(readFileSync(this.stateFile, 'utf8')); }
        catch { this.state = { pausedGoal: null }; }
        this.timer = setInterval(() => {
            this.tick().catch(err => console.warn('[juniper] bedtime error:', err.message));
        }, 5000);
    }

    stop() { clearInterval(this.timer); }

    saveState() {
        try { writeFileSync(this.stateFile, JSON.stringify(this.state)); } catch { }
    }

    tod() { return this.bot?.time?.timeOfDay ?? 0; }
    isNight() { const t = this.tod(); return t >= this.cfg.startAtTick && t < SLEEP_UNTIL; }
    canSleepNow() { const t = this.tod(); return (t >= SLEEP_FROM && t < SLEEP_UNTIL) || this.bot.thunderState > 0; }

    async tick() {
        const bot = this.bot;
        if (!bot?.time || !bot.entity || this.ticking) return;
        this.ticking = true;
        try {
            if (!this.isNight()) {
                if (this.night) await this.morning();
                else if (this.state.pausedGoal && !this.busy) await this.wakeUp(null, false);
                return;
            }
            if (!this.night) this.night = { tries: 0, lastTry: 0, slept: false, kind: null, dream: null };
            if (this.busy || this.night.slept || this.night.tries >= MAX_TRIES_PER_NIGHT) return;
            if (Date.now() - this.night.lastTry < RETRY_MS) return;
            if (BUSY_FOR_KAI.includes(this.agent.actions.currentActionLabel)) return;
            this.goToBed(); // runs in the background
        } finally {
            this.ticking = false;
        }
    }

    async goToBed() {
        this.busy = true;
        this.night.tries++;
        this.night.lastTry = Date.now();
        try {
            const sp = this.agent.self_prompter;
            if (sp.isActive()) {
                this.state.pausedGoal = sp.prompt;
                this.saveState();
                await sp.pause();
            }
            console.log('[juniper] bedtime');
            await this.agent.actions.runAction('action:bedtime', () => this.routine(), { timeout: 12 });
        } catch (err) {
            console.warn('[juniper] bedtime failed:', err.message);
        } finally {
            this.busy = false;
        }
    }

    async routine() {
        const bot = this.bot;
        for (const m of QUIET_MODES) { try { bot.modes.pause(m); } catch { } }
        // Beds explode outside the overworld.
        const overworld = String(bot.game?.dimension || '').includes('overworld');
        if (overworld) {
            const bed = await this.findOrMakeBed();
            if (bot.interrupt_code) return;
            if (bed && await this.sleepIn(bed)) return;
        }
        if (bot.interrupt_code) return;
        await this.restByLight();
    }

    nearestBed(distance) {
        const found = this.bot.findBlocks({
            matching: b => !!b && typeof b.name === 'string' && b.name.endsWith('_bed'),
            maxDistance: distance, count: 1
        });
        return found.length ? this.bot.blockAt(found[0]) : null;
    }

    bedItem() { return this.bot.inventory.items().find(i => i.name.endsWith('_bed')); }

    async findOrMakeBed() {
        const bot = this.bot;
        let bed = this.nearestBed(32);
        if (bed) return bed;
        const saved = this.agent.memory_bank?.recallPlace?.('bed');
        // On a trip with a bed in his bag he sleeps out instead of walking home in the dark.
        if (this.agent.juniperOnTrip?.() && this.bedItem()) {
            const far = !saved || bot.entity.position.distanceTo({ x: saved[0], y: saved[1], z: saved[2] }) > 48;
            if (far) return await this.placeBed();
        }
        if (saved) {
            const [x, y, z] = saved;
            if (bot.entity.position.distanceTo({ x, y, z }) < 200) {
                await this.skills.goToPosition(bot, x, y, z, 2);
                if (bot.interrupt_code) return null;
                bed = this.nearestBed(8);
                if (bed) return bed;
            }
        }
        if (!this.bedItem()) await this.craftBed();
        if (bot.interrupt_code || !this.bedItem()) return null;
        return await this.placeBed();
    }

    async craftBed() {
        const bot = this.bot;
        try {
            const counts = this.world.getInventoryCounts(bot);
            const color = WOOL_COLORS.find(c => (counts[`${c}_wool`] || 0) >= 3);
            if (!color) return false;
            const planks = Object.entries(counts).filter(([n]) => n.endsWith('_planks')).reduce((s, [, c]) => s + c, 0);
            if (planks < 3) {
                const log = Object.keys(counts).find(n => n.endsWith('_log') && !n.startsWith('stripped_') && counts[n] > 0);
                if (!log) return false;
                await this.skills.craftRecipe(bot, log.replace(/_log$/, '_planks'), 1);
            }
            return await this.skills.craftRecipe(bot, `${color}_bed`, 1);
        } catch (err) {
            console.warn('[juniper] could not craft a bed:', err.message);
            return false;
        }
    }

    spaceOk(p) {
        const b = this.bot.blockAt(p);
        const above = this.bot.blockAt(p.offset(0, 1, 0));
        const below = this.bot.blockAt(p.offset(0, -1, 0));
        return !!(b && b.name === 'air' && above && above.name === 'air' && below && below.boundingBox === 'block');
    }

    async placeBed() {
        const bot = this.bot;
        const base = bot.entity.position.floored();
        const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
        for (const dist of [2, 3]) {
            for (const [dx, dz] of dirs) {
                const item = this.bedItem();
                if (!item || bot.interrupt_code) return null;
                const foot = base.offset(dx * dist, 0, dz * dist);
                const head = base.offset(dx * (dist + 1), 0, dz * (dist + 1));
                if (!this.spaceOk(foot) || !this.spaceOk(head)) continue;
                try {
                    await this.skills.placeBlock(bot, item.name, foot.x, foot.y, foot.z, 'bottom', true);
                } catch { continue; }
                const bed = this.nearestBed(6);
                if (bed) {
                    console.log('[juniper] placed a bed');
                    return bed;
                }
            }
        }
        return null;
    }

    async sleepIn(bed) {
        const bot = this.bot;
        const p = bed.position;
        if (bot.entity.position.distanceTo(p) > 2.5) await this.skills.goToPosition(bot, p.x, p.y, p.z, 2);
        // He may get home before it is late enough to lie down.
        while (!this.canSleepNow() && this.isNight() && !bot.interrupt_code) await wait(2000);
        if (bot.interrupt_code || !this.isNight()) return false;
        try {
            await bot.sleep(bot.blockAt(p) || bed);
        } catch (err) {
            console.log('[juniper] could not sleep in the bed:', err.message);
            return false;
        }
        try { this.agent.memory_bank.rememberPlace('bed', p.x, p.y, p.z); } catch { }
        this.fellAsleep('bed');
        while (bot.isSleeping && !bot.interrupt_code) await wait(1000);
        return true;
    }

    nearestLight(distance) {
        const found = this.bot.findBlocks({
            matching: b => !!b && LIGHT_BLOCKS.has(b.name), maxDistance: distance, count: 1
        });
        return found.length ? found[0] : null;
    }

    async restByLight() {
        const bot = this.bot;
        const light = this.nearestLight(24);
        if (light) {
            await this.skills.goToPosition(bot, light.x, light.y, light.z, 2);
        } else {
            for (const name of ['lantern', 'torch']) {
                if (!bot.inventory.items().find(i => i.name === name)) continue;
                const pos = this.world.getNearestFreeSpace(bot, 1, 3);
                if (pos) {
                    try { await this.skills.placeBlock(bot, name, pos.x, pos.y, pos.z, 'bottom', true); } catch { }
                }
                break;
            }
        }
        if (bot.interrupt_code) return;
        this.fellAsleep('rest');
        while (this.isNight() && !bot.interrupt_code) await wait(1000);
    }

    fellAsleep(kind) {
        if (!this.night || this.night.slept) return;
        this.night.slept = true;
        this.night.kind = kind;
        console.log(`[juniper] asleep (${kind})`);
        if (this.dreamer) this.night.dream = this.dreamer.dream({ kind, mcDay: this.bot.time?.day ?? null });
    }

    async morning() {
        const night = this.night;
        this.night = null;
        let dream = null;
        if (night?.dream) dream = await Promise.race([night.dream, wait(120_000).then(() => null)]);
        await this.wakeUp(dream, !!night?.slept);
    }

    async wakeUp(dream, slept) {
        const sp = this.agent.self_prompter;
        const goal = this.state.pausedGoal;
        this.state.pausedGoal = null;
        this.saveState();
        if (slept) {
            let msg = 'Good morning, you just woke up.';
            if (dream) {
                if (dream.summary) msg += ` Last night you dreamed: ${dream.summary}`;
                if (dream.newLessons?.length) msg += ` While you slept you figured out: ${dream.newLessons.join(' ')}`;
                if (this.canMessageKai()) msg += ' If you want, tell Kai about your dream with !messageKai.';
            }
            msg += goal ? ' Then get back to your goal.' : ' Then decide what you want to do today.';
            try { await this.agent.handleMessage('system', msg, 1); }
            catch (err) { console.warn('[juniper] wake-up message failed:', err.message); }
        }
        // Pick his goal back up unless someone gave him a new one meanwhile.
        if (goal && sp.isPaused() && sp.prompt === goal) sp.start(goal);
    }
}
