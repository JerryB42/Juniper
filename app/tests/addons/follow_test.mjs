// !followPlayer never loops: it stops when the player is out of sight or the
// time is up, and it doesn't come back after that. Run: node tests/addons/follow_test.mjs
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

process.env.JUNIPER_DATA = mkdtempSync(path.join(os.tmpdir(), 'juniper-follow-'));
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { installJuniperAddons, loadConfig } = await import('../../src/juniper/addons/index.js');
const cfg = loadConfig('/nonexistent.json');
cfg.follow = { maxMinutes: 0.05, kaiMaxMinutes: 0.1, lostSeconds: 1 };
cfg.discord.enabled = false;

// A follow skill like Mindcraft's: endless until interrupted, and over at once
// when the player can't be seen.
let follows = 0;
const skills = {
    async followPlayer(bot, name) {
        follows++;
        if (!bot.players[name]?.entity) return false;
        while (!bot.interrupt_code) await new Promise(r => setTimeout(r, 50));
        return true;
    },
    async stay() { }
};
const state = await installJuniperAddons(root, { config: cfg, skills });
const commands = await import('../../src/agent/commands/index.js');
const follow = commands.getCommand('!followPlayer');
assert.ok(follow.perform.__juniper, 'our follow is installed');

// A small action manager with Mindcraft's resume: after an action ends, the
// stored resume runs again (the idle event does this in the real program).
function makeAgent(players) {
    const bot = { players, interrupt_code: false, modes: { pause() { }, unpause() { } } };
    const actions = {
        resume: null,
        cancelResume() { this.resume = null; },
        async runAction(label, fn, { resume } = {}) {
            if (resume) this.resume = fn;
            bot.interrupt_code = false;
            await fn();
            const interrupted = bot.interrupt_code;
            return { success: true, message: 'done', interrupted, timedout: false };
        },
        async idle() { if (this.resume) { bot.interrupt_code = false; await this.resume(); } }
    };
    return { bot, actions, requestInterrupt() { bot.interrupt_code = true; } };
}

// Out of sight from the start: no follow at all, nothing to come back to.
let a = makeAgent({ Kai: {} });
assert.match(await follow.perform(a, 'Kai', 3), /can't see Kai from here/);
assert.equal(follows, 0);
assert.equal(a.actions.resume, null);

// Kai walks out of sight: he stops after the lost time, and idling doesn't restart it.
follows = 0;
a = makeAgent({ Kai: { entity: {} } });
setTimeout(() => { a.bot.players.Kai.entity = undefined; }, 300);
let t0 = Date.now();
assert.match(await follow.perform(a, 'Kai', 3), /Kai went out of sight, so you stopped following/);
assert.ok(Date.now() - t0 < 4000);
assert.equal(a.actions.resume, null, 'no comeback');
for (let i = 0; i < 5; i++) await a.actions.idle();
assert.equal(follows, 1, 'the old loop restarted it every second; now it stays stopped');

// Time is up (Kai is still there): he stops and goes back to his own plans.
follows = 0;
a = makeAgent({ Kai: { entity: {} } });
t0 = Date.now();
assert.match(await follow.perform(a, 'Kai', 3), /followed Kai for 0\.05 minutes and stopped/);
assert.ok(Date.now() - t0 >= 2500 && Date.now() - t0 < 6000, `capped (${Date.now() - t0} ms)`);
await a.actions.idle();
assert.equal(follows, 1);

// A fight interrupts him: he comes back to following afterwards, as before.
follows = 0;
a = makeAgent({ Kai: { entity: {} } });
state.people = { lastHeard: { person: 'Kai', at: Date.now() } };
const p = follow.perform(a, 'Kai', 3);
await new Promise(r => setTimeout(r, 200));
a.bot.interrupt_code = true;   // self-defense takes over for a moment
assert.equal(await p, undefined);
assert.ok(a.actions.resume, 'he will follow again after the fight');
setTimeout(() => { a.bot.players.Kai.entity = undefined; }, 300);
await a.actions.idle();
assert.equal(follows, 2);
assert.equal(a.actions.resume, null);

console.log('ok - !followPlayer stops when Kai is out of sight or time is up, and never loops');
process.exit(0);
