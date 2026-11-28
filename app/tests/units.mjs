// Fast unit checks for Juniper's own parts. Run: node tests/units.mjs
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync } from 'node:fs';
import vec3 from 'vec3';

const data = mkdtempSync(path.join(os.tmpdir(), 'juniper-units-'));
process.env.JUNIPER_DATA = data;
process.env.JUNIPER_DAILY_BUDGET = '1';

const { typingDelayMs, ChatBudget, tidyChat, inDanger } = await import('../src/juniper/human.js');
const { HomeZone } = await import('../src/juniper/home.js');
const spend = await import('../src/juniper/spend.js');
const { ServerLink } = await import('../src/juniper/server_link.js');
const { describeDrops, ChestMemory, installStuff } = await import('../src/juniper/stuff.js');

let passed = 0;
const t = (name, fn) => { fn(); passed++; console.log('ok -', name); };

t('typing delay is short (Kai wants answers in about 0.7 s)', () => {
    const short = typingDelayMs('hi', { rng: () => 0.5 });
    const long = typingDelayMs('I finished the cottage! Come look at the lantern by the door', { rng: () => 0.5 });
    assert.ok(short >= 60 && short <= 150, String(short));
    assert.ok(long > short && long <= 300, String(long));
    assert.equal(typingDelayMs('x'.repeat(300), { rng: () => 1 }), 300); // never more than 0.3 s
});

t('chat budget: quiet when alone, chatty in a conversation, no repeats', () => {
    let now = 0;
    const b = new ChatBudget({ now: () => now });
    assert.equal(b.check('look at my house'), null);
    b.spoke('look at my house');
    now = 60_000;
    assert.ok(b.check('the sun is setting'));           // alone: once per 4 min
    b.heard(); now += 5_000;
    assert.equal(b.check('yes, come over!'), null);      // in a conversation: fine
    assert.ok(b.check('Look at my house!'));             // same line twice: no
});

t('tidyChat removes narration and caps length', () => {
    assert.equal(tidyChat('*waves* Hi Kai!', 'Junie_Lantern'), 'Hi Kai!');
    assert.equal(tidyChat('Junie_Lantern: hello', 'Junie_Lantern'), 'hello');
    assert.ok(tidyChat('word '.repeat(100)).length <= 224);
});

t('reasoning about what to say never reaches chat', () => {
    assert.equal(tidyChat("Hapry said hi, so I'll say hello back.", 'Junie_Lantern'), '');
    assert.equal(tidyChat("Hapry said hi, so I'll say hello back. Hi Hapry! I'm safe inside the cottage till morning.", 'Junie_Lantern'),
        "Hi Hapry! I'm safe inside the cottage till morning.");
    assert.equal(tidyChat('Kai asked about the lighthouse so I should answer him. It is almost done!'), 'It is almost done!');
    assert.equal(tidyChat("I should greet them. Hey Kai!"), 'Hey Kai!');
    assert.equal(tidyChat('Let me reply to Hapry.'), '');
    assert.equal(tidyChat("The player wants wood, so I'll answer."), '');
    // real speech stays
    for (const line of ["Hi Hapry! Lantern's lit.", "Kai said the lighthouse looks great!", "I'll come over now!",
        "Sure, I'll help you build it.", "Hapry said I could use his chest, thanks!", "Let me show you my cottage!", "I'll tell you a secret."])
        assert.equal(tidyChat(line), line, line);
});

await (async () => {
    const { Builder } = await import('../src/juniper/addons/builder.js');
    const bot = { interrupt_code: false };
    const b = new Builder({ agent: { bot }, cfg: {}, skills: { log() { } } });
    const slow = new Promise(r => setTimeout(() => r('design'), 5000));
    setTimeout(() => { bot.interrupt_code = true; }, 100);
    const t0 = Date.now();
    const err = await b.interruptible(slow).then(() => null, e => e);
    assert.ok(err?.stopped && Date.now() - t0 < 1000, 'a slow design step stops at once when he is asked to stop');
    bot.interrupt_code = false;
    assert.equal(await b.interruptible(Promise.resolve('ok')), 'ok');
    passed++; console.log('ok - a slow build step (Claude designing) stops at once, so he is never killed for ignoring a stop');
})();

await (async () => {
    const { claimDiscordReply } = await import('../src/juniper/addons/index.js');
    let released = 0;
    const state = { discordTurn: { replied: false, release: () => released++ } };
    assert.equal(claimDiscordReply(state), true, 'his first answer to Kai goes out');
    assert.equal(claimDiscordReply(state), false, 'a second answer to the same message is held back');
    assert.equal(released, 1);
    assert.equal(claimDiscordReply({}), true, 'outside a Discord turn, !messageKai works as usual');
    passed++; console.log('ok - one Discord message gets one reply');
})();

t('danger: hurt, lava and close hostiles cut typing short', () => {
    const me = { position: { distanceTo: () => 0 }, velocity: { y: 0 } };
    const bot = { entity: me, health: 18, nearestEntity: () => null };
    assert.equal(inDanger(bot, 20), 'hurt');
    assert.equal(inDanger({ ...bot, health: 20 }, 20), false);
    assert.equal(inDanger({ ...bot, entity: { ...me, isInLava: true } }, 18), 'lava');
    const zombie = { name: 'zombie', type: 'hostile', position: { distanceTo: () => 3 } };
    assert.match(inDanger({ ...bot, health: 20, nearestEntity: f => f(zombie) ? zombie : null }, 20), /zombie/);
});

t('home zone protects natural ground near home, not his own blocks or far away', () => {
    let building = false;
    const z = new HomeZone(path.join(data, 'home.json'), { isBuilding: () => building });
    const at = (name, x, y, z2) => ({ name, position: { x, y, z: z2 } });
    assert.equal(z.protects(at('dirt', 0, 64, 0)), false); // no home yet
    z.set({ x: 0.5, y: 64, z: 0.5 }, 'overworld');
    assert.equal(z.protects(at('dirt', 5, 63, 5)), true);
    assert.equal(z.protects(at('oak_log', 5, 64, 5)), false);   // trees are fine
    assert.equal(z.protects(at('dirt', 40, 63, 0)), false);     // far away
    assert.equal(z.protects(at('stone', 4, 62, 4)), true);      // stone next to home, near the surface
    assert.equal(z.protects(at('stone', 15, 62, 0)), false);    // stone a bit farther out may be mined
    assert.equal(z.protects(at('stone', 2, 58, 2)), false);     // and deeper down
    assert.equal(z.protects(at('dirt', 15, 63, 0)), true);      // dirt still protected out to 24
    z.placed.add('3,64,3');
    assert.equal(z.protects(at('cobblestone', 3, 64, 3)), false); // he placed it, may tidy it
    assert.equal(z.protects(at('dirt', 3, 64, 3)), false);
    building = true;
    assert.equal(z.protects(at('dirt', 5, 63, 5)), false);      // blueprint builder clears its site
    const again = new HomeZone(path.join(data, 'home.json'));
    assert.equal(again.home.x, 0);                              // saved to disk
});

t('spend meter counts cost and tracks the budget', () => {
    assert.equal(spend.spentToday(), 0);
    const usd = spend.record('claude-sonnet-5-5', { input_tokens: 100_000, output_tokens: 10_000 });
    assert.ok(Math.abs(usd - 0.3) < 1e-9);
    spend.record('claude-sonnet-5-5', { input_tokens: 400_000, output_tokens: 20_000 });
    assert.ok(spend.overBudget());
    assert.match(spend.today(new Date('2026-11-28T16:00:00Z')), /2026-11-29/); // Tokyo is UTC+9
});

t('helper plugin: protected areas, blocked spots, advancements', () => {
    let dim = 'overworld';
    const link = new ServerLink(data, { getDimension: () => dim, getName: () => 'Junie_Lantern' });
    const b = (x, y, z, name = 'stone') => ({ name, position: { x, y, z } });
    assert.equal(link.whyNotBreak(b(100, 60, 100)), null);       // nothing known yet
    assert.equal(link.handle({ type: 'areas', areas: [{ name: 'base', dimension: 'overworld', x: 100, z: 100, radius: 20 }] }), null);
    assert.match(link.whyNotBreak(b(110, 10, 105)), /protected area "base"/);
    assert.equal(link.whyNotBreak(b(130, 64, 100)), null);
    assert.match(link.whyNotPlace({ x: 99.5, y: 64, z: 101.2 }), /Build outside it/);
    dim = 'the_nether';
    assert.equal(link.whyNotBreak(b(110, 64, 105)), null);       // areas are per dimension
    dim = 'overworld';
    assert.match(link.handle({ type: 'blocked', reason: 'kai_build', dimension: 'overworld', x: 5, y: 64, z: 5, block: 'oak_planks' }), /oak planks at 5, 64, 5 is part of something Kai built/);
    assert.equal(link.handle({ type: 'blocked', reason: 'kai_build', dimension: 'overworld', x: 5, y: 64, z: 5, block: 'oak_planks' }), null); // said once
    assert.match(link.whyNotBreak(b(5, 64, 5, 'oak_planks')), /Kai built/);
    assert.equal(link.handle({ type: 'advancement', player: 'Junie_Lantern', key: 'minecraft:story/mine_diamond' }), 'You earned the advancement "Diamonds!"!');
    assert.equal(link.handle({ type: 'advancement', player: 'Hapry', key: 'minecraft:nether/some_new_one' }), 'Hapry just earned the advancement "Some new one".');
    assert.equal(link.handle({ type: 'join', player: 'Hapry' }), 'Hapry joined the game.');
    assert.match(link.promptLines().join(' '), /"base" 20 blocks around 100, 100.*Diamonds!/s);
    assert.equal(new ServerLink(data).earned.length, 1);         // saved for later
    assert.equal(link.handle('junk'), null);
});

t('he sees items on the ground', () => {
    const { Vec3 } = vec3;
    const drop = (id, name, count, x) => ({ id, name: 'item', position: new Vec3(x, 64, 0), getDroppedItem: () => ({ name, count }) });
    const bot = { entity: { position: new Vec3(0, 64, 0) }, entities: {
        1: drop(1, 'cobblestone', 3, 2), 2: drop(2, 'cobblestone', 5, 6), 3: drop(3, 'oak_log', 1, 9),
        4: { id: 4, name: 'cow', position: new Vec3(1, 64, 0) }, 5: drop(5, 'diamond', 1, 40) } };
    assert.equal(describeDrops(bot), '\n- items on the ground: 8 cobblestone (2 blocks away), 1 oak_log (9 blocks away). Use !pickupItems to collect them.');
    assert.equal(describeDrops({ entity: bot.entity, entities: {} }), '');
});

t('he remembers what is in his chests', () => {
    let dim = 'overworld';
    const file = path.join(data, 'chests.json');
    const m = new ChestMemory(file, { getDimension: () => dim });
    const chest = { name: 'chest', position: { x: 10.2, y: 64, z: -3.7 } };
    m.record(chest, [{ name: 'cobblestone', count: 64 }, { name: 'cobblestone', count: 12 }, { name: 'torch', count: 9 }]);
    m.record({ name: 'barrel', position: { x: 50, y: 64, z: 50 } }, []);
    const here = { x: 0, y: 64, z: 0 };
    assert.equal(m.promptLine(here), 'What is in your chests (as of when you last opened them): chest at 10, 64, -4 (11 blocks away): 76 cobblestone, 9 torch; barrel at 50, 64, 50 (71 blocks away): empty.');
    assert.equal(m.find('torch')[0].count, 9);
    dim = 'the_nether';
    assert.equal(m.promptLine(here), '');                       // per dimension
    dim = 'overworld';
    assert.equal(new ChestMemory(file).list().length, 2);       // saved
    assert.ok(m.forget({ x: 50, y: 64, z: 50 }));
    assert.equal(m.list().length, 1);
});

await (async () => {
    // opening a chest records it, closing records it again (after he put things in)
    const { EventEmitter } = await import('node:events');
    const bot = new EventEmitter();
    bot.game = { dimension: 'overworld' };
    const win = new EventEmitter();
    let items = [{ name: 'oak_log', count: 4 }];
    win.containerItems = () => items;
    bot.openContainer = async () => win;
    const agent = { bot };
    installStuff(agent, path.join(data, 'stuffbot'));
    const chest = { name: 'trapped_chest', position: { x: 1, y: 2, z: 3 } };
    await bot.openChest(chest);
    assert.match(agent.juniperChests.promptLine(), /4 oak_log/);
    items = [{ name: 'oak_log', count: 4 }, { name: 'cobblestone', count: 40 }];
    win.emit('close');
    assert.match(agent.juniperChests.promptLine(), /40 cobblestone, 4 oak_log/);
    bot.emit('blockUpdate', chest, { name: 'air', position: chest.position });  // chest broken
    assert.equal(agent.juniperChests.list().length, 0);
    passed++; console.log('ok - opening and closing a chest updates his memory, breaking it forgets');
})();

console.log(`\n${passed} passed`);
