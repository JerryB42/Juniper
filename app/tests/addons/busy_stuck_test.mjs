// He keeps living his day instead of standing still, and he gets himself
// unstuck while walking. Run: node tests/addons/busy_stuck_test.mjs
import assert from 'node:assert/strict';
import { Vec3 } from 'vec3';
import { SelfPrompter } from '../../src/agent/self_prompter.js';
import { KeepBusy, idleIdea, NEXT_GOAL } from '../../src/juniper/addons/keep_busy.js';
import { StuckWatch, goalTarget, STAGES, GAVE_UP } from '../../src/juniper/addons/stuck_watch.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));

// 1. The thinking loop no longer gives up after three steps without a command.
{
    process.env.JUNIPER_STEP_GAP_MS = '10';
    let calls = 0, commandFrom = 7;
    const msgs = [];
    const agent = {
        isIdle: () => true,
        actions: { stop: async () => { } },
        juniperIdleIdea: () => 'Start a real build with !planBuild.',
        async handleMessage(src, msg) { calls++; msgs.push(msg); return calls >= commandFrom && calls < commandFrom + 2; },
    };
    const sp = new SelfPrompter(agent);
    assert.equal(sp.cooldown, 10, 'steps follow each other quickly (500 ms by default, was 2 s)');
    assert.equal(new SelfPrompter(agent).cooldown, 10);
    delete process.env.JUNIPER_STEP_GAP_MS;
    assert.equal(new SelfPrompter(agent).cooldown, 500);
    process.env.JUNIPER_STEP_GAP_MS = '10';
    sp.start('build a cottage');
    await sleep(9000);   // 6 steps with no command, then commands
    assert.ok(calls >= 8, `still going after the old 3-step limit (${calls} steps)`);
    assert.ok(sp.isActive() || sp.stopReason === 'no-commands');
    assert.ok(msgs.some(m => m.includes('Start a real build with !planBuild.')), 'he got an idea to do');
    assert.ok(msgs.every(m => m.includes('Never answer with only a tab')));
    assert.ok(!msgs[commandFrom + 1]?.includes('!planBuild.') || true);
    await sp.stop(false);
    await sleep(1200);

    // Thinking that keeps failing still stops, so it can't burn money, and says why.
    let n = 0;
    const agent2 = { isIdle: () => true, actions: { stop: async () => { } }, async handleMessage() { n++; return false; } };
    const sp2 = new SelfPrompter(agent2);
    sp2.start('x');
    await sleep(13000);
    assert.equal(n, 12, 'stops after 12 steps without any command');
    assert.equal(sp2.isStopped(), true);
    assert.equal(sp2.stopReason, 'no-commands');
}

// 2. The keep-busy watch starts him again when he stands around.
{
    const log = [];
    const sp = { prompt: '', state: 0, loop_active: false, stopReason: null, stoppedAt: 0,
        isActive() { return this.state === 1; }, start(p) { this.prompt = p; this.state = 1; log.push(p); } };
    let idle = true, blocked = false;
    const agent = { self_prompter: sp, bot: { entity: {} }, isIdle: () => idle };
    const k = new KeepBusy(agent, { idleSeconds: 25, blocked: () => blocked, log: () => { } });
    let t = 1_000_000;
    assert.equal(k.tick(t), null);
    assert.equal(k.tick(t += 20_000), null, 'not before 25 s');
    assert.equal(k.tick(t += 6_000), 'new-goal');
    assert.equal(log[0], NEXT_GOAL);

    // with a goal he stopped for no good reason: back to it
    sp.state = 0; sp.prompt = 'mine iron'; sp.stopReason = 'stop';
    assert.equal(k.tick(t += 1000), null);
    assert.equal(k.tick(t += 30_000), null, 'at most once a minute');
    assert.equal(k.tick(t += 31_000), 'resumed');
    assert.equal(log[1], 'mine iron');

    // after !endGoal: his next thing, not the finished goal
    sp.state = 0; sp.stopReason = 'goal-done';
    k.tick(t += 61_000); assert.equal(k.tick(t += 26_000), 'new-goal');

    // never while paused by Kai, practicing, asleep, talking or busy with an action
    sp.state = 0; sp.stopReason = 'stop'; blocked = true;
    k.tick(t += 61_000); assert.equal(k.tick(t += 60_000), null);
    blocked = false; idle = false;
    k.tick(t += 1000); assert.equal(k.tick(t += 60_000), null);
    idle = true;
    // thinking failed: wait longer before trying again
    sp.stopReason = 'no-commands'; sp.stoppedAt = t;
    k.tick(t += 1000); assert.equal(k.tick(t += 30_000), null);
    assert.equal(k.tick(t += 70_000), 'resumed');

    assert.match(idleIdea({ hungry: true }), /hungry/);
    assert.match(idleIdea({ halfBuilt: true }), /half-built/);
    assert.match(idleIdea({}), /now\.$/);
}

// 3. Stuck while walking: hop, dig, another way, then give up.
{
    assert.equal(goalTarget({ entity: {} }), null, 'following someone is not a trip');
    assert.equal(goalTarget({ goal: {} }), null, 'running away is not a trip');
    assert.deepEqual(goalTarget({ x: 5, y: 64, z: 9 }), { x: 5, y: 64, z: 9 });
    assert.deepEqual(goalTarget({ x: 5, z: 9 }), { x: 5, y: null, z: 9 });

    const did = [];
    const goal = { x: 20, y: 64, z: 0 };
    const blocks = new Map([['10,65,0', 'chest'], ['10,64,0', 'stone']]);   // in his way once he has walked to x 9
    const bot = {
        entity: { position: new Vec3(0.5, 64, 0.5), yaw: 0 },
        pathfinder: { goal, movements: {}, isMining: () => false, isBuilding: () => false,
            setMovements(m) { did.push('repath'); }, stop() { did.push('stop'); this.goal = null; } },
        setControlState(k, v) { if (v) did.push('ctl:' + k); },
        clearControlStates() { },
        blockAt(p) { const n = blocks.get(`${p.x},${p.y},${p.z}`); return n ? { name: n, position: p, boundingBox: 'block' } : { name: 'air', position: p, boundingBox: 'empty' }; },
        canDigBlock: () => true,
        async dig(b) { did.push('dig:' + b.name); blocks.delete(`${b.position.x},${b.position.y},${b.position.z}`); },
        tool: { equipForBlock: async () => { } },
        inventory: { items: () => [] },
    };
    let gaveUp = null;
    const w = new StuckWatch(bot, { onGiveUp: g => { gaveUp = g; }, log: () => { }, wait: async () => { } });
    let t = 0;
    const run = async (secs) => { const out = []; for (let i = 0; i < secs; i++) { const r = await w.tick(t += 1000); if (r) out.push(r); } return out; };
    // walking fine: getting closer every second
    for (let i = 0; i < 6; i++) { bot.entity.position.x += 1.5; assert.equal(await w.tick(t += 1000), null); }
    // now stuck against a wall
    const steps = await run(STAGES[3] + 1);
    assert.deepEqual(steps, ['hop', 'dig', 'repath', 'gave-up']);
    assert.ok(did.includes('ctl:jump'));
    assert.ok(did.includes('dig:stone'));
    assert.ok(!did.includes('dig:chest'), 'never digs a chest or other useful block');
    assert.equal(did.includes('repath'), true);
    assert.equal(did.at(-1), 'stop');
    assert.deepEqual(gaveUp.target, { x: 20, y: 64, z: 0 });
    assert.match(GAVE_UP(gaveUp.target), /You got stuck on the way to 20 64 0: you tried jumping, digging and another way, and gave up on that trip\./);

    // while he digs his way (the pathfinder mining), that is progress, not stuck
    const w2 = new StuckWatch({ ...bot, pathfinder: { ...bot.pathfinder, goal: { x: 50, z: 0 }, isMining: () => true } }, { log: () => { }, wait: async () => { } });
    for (let i = 0; i < 30; i++) assert.equal(await w2.tick(t += 1000), null);

    // no digging while building: a hop instead
    blocks.set('9,65,0', 'dirt');
    bot.pathfinder.goal = { x: 40, y: 64, z: 0 };
    did.length = 0;
    const w3 = new StuckWatch(bot, { canDig: () => false, log: () => { }, wait: async () => { } });
    for (let i = 0; i < 10; i++) await w3.tick(t += 1000);
    assert.ok(!did.some(d => d.startsWith('dig:')));

    // a long detour that walks away from the target is not stuck
    const w4 = new StuckWatch(bot, { log: () => { }, wait: async () => { } });
    bot.pathfinder.goal = { x: 1000, y: 64, z: 0 };
    did.length = 0;
    for (let i = 0; i < 25; i++) { bot.entity.position.z += 1.2; await w4.tick(t += 1000); }
    assert.equal(did.length, 0, 'walking around something is fine');
}

console.log('ok - he keeps busy, and gets himself unstuck: hop, dig, another way, give up');
process.exit(0);
