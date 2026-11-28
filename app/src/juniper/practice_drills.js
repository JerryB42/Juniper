// Practice drills: Juniper's own skills run on a fresh flat patch, each
// returning [passed, note]. The same drills run in two places:
//  - tests/practice/practice.mjs, a local stand-in server used while building
//    (only the drills without `real: true`, since that server can't craft,
//    smelt, grow crops, breed, tame or fish)
//  - `juniper practice` on Kai's real server, in the helper plugin's small
//    practice world (all drills)
// A drill only uses c.w (the practice world: arena, give, clear, fill, spawn)
// and Juniper's normal skills, so a pass here means the real skill works.
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync } from 'node:fs';
import vec3 from 'vec3';
import { findOldPillars } from './addons/scaffold.js';
import { FarmBook, makeFarm, tendFarm, findFarmSpot } from './addons/farming.js';
import { PenBook, buildPen, breed, tame, goFishing, BreedMemory, nearby, isBaby, isTamed } from './addons/animals.js';
import { enchantItem, useAnvil, brewPotion } from './addons/magic.js';
import { buildPortal } from './addons/nether.js';
import { Miner, DIRS } from './addons/mining.js';

const Vec3 = vec3.Vec3 || vec3;
const SCAFFOLD = ['dirt', 'cobblestone'];

export function strayScaffold(c, o, r = 10, names = SCAFFOLD) {
    let n = 0;
    for (let x = o.x - r; x <= o.x + r; x++) for (let z = o.z - r; z <= o.z + r; z++) for (let y = o.y; y < o.y + 14; y++) {
        const b = c.at(x, y, z);
        if (b && names.includes(b.name)) n++;
    }
    return n;
}

function countBlocks(c, o, r, test, y0 = o.y - 1, y1 = o.y + 3) {
    let n = 0;
    for (let x = o.x - r; x <= o.x + r; x++) for (let z = o.z - r; z <= o.z + r; z++) for (let y = y0; y <= y1; y++) {
        const b = c.at(x, y, z);
        if (b && test(b.name)) n++;
    }
    return n;
}

const tmp = () => mkdtempSync(path.join(os.tmpdir(), 'juniper-practice-'));

export const DRILLS = {
    // Kai's bug: he towers up to reach something, then leaves the pillar.
    pillar: {
        what: 'climb up to a high spot and take his dirt pillar down after',
        async run(c) {
            const o = await c.w.arena();
            await c.w.give('dirt', 32); await c.w.give('wooden_shovel', 1);
            await c.w.fill(o.x + 3, o.y + 5, o.z, o.x + 3, o.y + 5, o.z, 'oak_planks'); // a lone platform 6 up
            await c.action('action:goToPosition', () => c.skills.goToPosition(c.bot, o.x + 3, o.y + 6, o.z, 0));
            await c.settle();
            const left = strayScaffold(c, o, 10, c.scaffoldNames || SCAFFOLD);
            const reached = c.at(o.x + 3, o.y + 5, o.z)?.name === 'oak_planks';
            return [left === 0 && reached, left ? `${left} dirt blocks left standing` : 'clean'];
        }
    },
    // an old pillar from before he kept track: found, climbed and taken down
    oldPillar: {
        what: 'find an old dirt pillar and take it down',
        async run(c) {
            const o = await c.w.arena();
            await c.w.give('dirt', 32); await c.w.give('wooden_shovel', 1);
            await c.w.fill(o.x + 3, o.y, o.z, o.x + 3, o.y + 6, o.z, 'dirt');
            await c.settle(400);
            const found = await findOldPillars(c.bot, { center: new Vec3(o.x, o.y, o.z), radius: 8 });
            for (const b of found) c.tracker.track(b.position, b.name, c.bot.game?.dimension, { old: true });
            await c.action('action:cleanUpScaffold', () => c.tidy({ bridges: true }));
            await c.settle();
            const left = strayScaffold(c, o);
            return [found.length === 7 && left === 0, `found ${found.length} of 7, ${left} left`];
        }
    },
    // a gap he bridges (or goes round), keeping the bridge for the way back
    bridge: {
        what: 'cross a gap',
        async run(c) {
            const o = await c.w.arena();
            await c.w.give('dirt', 32);
            const deep = c.real ? 3 : 6;
            await c.w.fill(o.x - 2, o.y, o.z - 2, o.x + 12, o.y, o.z + 2, 'stone'); // a raised strip
            await c.w.fill(o.x + 3, o.y - deep, o.z - 3, o.x + 6, o.y, o.z + 3, 'air'); // a 4-wide gap
            await c.w.tp?.(o.x, o.y + 1, o.z);
            await c.action('action:goToPosition', () => c.skills.goToPosition(c.bot, o.x + 10, o.y + 1, o.z, 0));
            const crossed = c.bot.entity.position.x > o.x + 7;
            return [crossed, crossed ? 'crossed' : 'did not cross'];
        }
    },
    // walk round a wall instead of towering over it
    walkAround: {
        what: 'walk round a wall instead of building over it',
        async run(c) {
            const o = await c.w.arena();
            await c.w.give('dirt', 32);
            await c.w.fill(o.x + 4, o.y, o.z - 4, o.x + 4, o.y + 2, o.z + 4, 'stone'); // 9 wide, 3 high
            await c.settle(400);
            await c.action('action:goToPosition', () => c.skills.goToPosition(c.bot, o.x + 8, o.y, o.z, 1));
            const there = c.bot.entity.position.distanceTo(new Vec3(o.x + 8.5, o.y, o.z + 0.5)) < 2.5;
            const placed = 32 - c.count('dirt');
            return [there && placed === 0, `${there ? 'got there' : 'did not get there'}, placed ${placed} dirt`];
        }
    },
    mineStone: {
        what: 'mine stone with a pickaxe',
        async run(c) {
            const o = await c.w.arena();
            await c.w.give('wooden_pickaxe', 1);
            await c.w.fill(o.x + 3, o.y, o.z - 1, o.x + 5, o.y + 1, o.z + 1, 'stone');
            await c.settle(400);
            await c.action('action:collectBlocks', () => c.skills.collectBlock(c.bot, 'stone', 4));
            const dug = 18 - countBlocks(c, { x: o.x + 4, y: o.y, z: o.z }, 1, n => n === 'stone', o.y, o.y + 1);
            if (!c.real) return [dug >= 4, `dug ${dug} stone`]; // the stand-in server's pickup is unreliable
            const got = c.count('cobblestone');
            return [dug >= 4 && got >= 3, `dug ${dug} stone, picked up ${got} cobblestone`];
        }
    },
    chopTree: {
        what: 'cut down a tree',
        async run(c) {
            const o = await c.w.arena();
            await c.w.fill(o.x + 2, o.y + 3, o.z - 1, o.x + 4, o.y + 5, o.z + 1, 'oak_leaves');
            await c.w.fill(o.x + 3, o.y, o.z, o.x + 3, o.y + 4, o.z, 'oak_log');
            await c.settle(400);
            await c.action('action:collectBlocks', () => c.skills.collectBlock(c.bot, 'oak_log', 4));
            await c.settle();
            const cut = [0, 1, 2, 3, 4].filter(d => c.at(o.x + 3, o.y + d, o.z)?.name !== 'oak_log').length;
            const left = strayScaffold(c, o, 6, c.scaffoldNames || SCAFFOLD);
            if (!c.real) return [cut >= 4 && left === 0, `${cut} logs cut, ${left} scaffold left`];
            const got = c.count('oak_log');
            return [cut >= 4 && got >= 3 && left === 0, `${cut} logs cut, ${got} picked up, ${left} scaffold left`];
        }
    },
    placeTorch: {
        what: 'place a torch',
        async run(c) {
            const o = await c.w.arena();
            await c.w.give('torch', 4);
            await c.action('placeHere', () => c.skills.placeBlock(c.bot, 'torch', o.x + 2, o.y, o.z));
            const ok = c.at(o.x + 2, o.y, o.z)?.name?.includes('torch');
            return [!!ok, ok ? 'placed' : 'no torch'];
        }
    },
    // a short walk out and back home
    walkOut: {
        what: 'walk 30 blocks out and come back',
        async run(c) {
            const o = await c.w.arena();
            await c.action('action:goToPosition', () => c.skills.goToPosition(c.bot, o.x, o.y, o.z + 30, 2));
            const out = Math.abs(c.bot.entity.position.z - (o.z + 30)) < 3.5;
            await c.action('action:goToPosition', () => c.skills.goToPosition(c.bot, o.x, o.y, o.z, 1));
            const back = c.bot.entity.position.distanceTo(new Vec3(o.x + 0.5, o.y, o.z + 0.5)) < 3;
            return [out && back, `${out ? 'got out' : 'did not get out'}, ${back ? 'came back' : 'did not come back'}`];
        }
    },

    // ---------------------------------------------- real server only
    craft: {
        real: true, what: 'craft planks, sticks, a crafting table and a wooden pickaxe from logs',
        async run(c) {
            await c.w.arena();
            await c.w.give('oak_log', 3);
            await c.action('action:craftRecipe', async () => {
                await c.skills.craftRecipe(c.bot, 'oak_planks', 3);
                await c.skills.craftRecipe(c.bot, 'stick', 1);
                await c.skills.craftRecipe(c.bot, 'crafting_table', 1);
                await c.skills.craftRecipe(c.bot, 'wooden_pickaxe', 1);
            });
            const n = c.count('wooden_pickaxe');
            return [n >= 1, n ? 'made a wooden pickaxe' : `no pickaxe (has ${c.count('oak_planks')} planks, ${c.count('stick')} sticks)`];
        }
    },
    smelt: {
        real: true, what: 'smelt raw iron in a furnace',
        async run(c) {
            await c.w.arena();
            await c.w.give('furnace', 1); await c.w.give('raw_iron', 2); await c.w.give('coal', 1);
            await c.action('action:smeltItem', () => c.skills.smeltItem(c.bot, 'raw_iron', 2));
            const n = c.count('iron_ingot');
            return [n >= 2, `${n} iron ingots`];
        }
    },
    farm: {
        real: true, what: 'make a small wheat farm, grow it with bone meal and harvest',
        async run(c) {
            const o = await c.w.arena();
            await c.w.give('wooden_hoe', 1); await c.w.give('wheat_seeds', 9); await c.w.give('bone_meal', 24);
            await c.w.fill(o.x + 9, o.y - 1, o.z, o.x + 9, o.y - 1, o.z, 'water');
            await c.settle(400);
            const book = new FarmBook(tmp());
            let said = '';
            await c.action('action:makeFarm', async () => { said = await makeFarm(c.agent, book, c.skills, { crop: 'wheat', size: 3, home: o, isProtected: () => false }); });
            const planted = countBlocks(c, o, 18, n => n === 'wheat', o.y, o.y);
            for (let i = 0; i < 4 && c.count('wheat') < 1; i++)
                await c.action('action:tendFarm', () => tendFarm(c.agent, book, c.skills, { useBoneMeal: true }));
            const wheat = c.count('wheat');
            return [planted >= 6 && wheat >= 1, `planted ${planted}, harvested ${wheat} wheat${planted ? '' : ` (${String(said).slice(0, 80)})`}`];
        }
    },
    pen: {
        real: true, what: 'build a fenced pen with a gate',
        async run(c) {
            const o = await c.w.arena();
            await c.w.give('oak_fence', 16); await c.w.give('oak_fence_gate', 1);
            await c.action('action:buildPen', () => buildPen(c.agent, new PenBook(tmp()), c.skills, findFarmSpot, { size: 5, home: o, isProtected: () => false }));
            const fences = countBlocks(c, o, 18, n => n === 'oak_fence', o.y, o.y + 1);
            const gate = countBlocks(c, o, 18, n => n === 'oak_fence_gate', o.y, o.y + 1);
            return [fences >= 13 && gate === 1, `${fences} of 15 fences, ${gate ? 'a gate' : 'no gate'}`];
        }
    },
    breed: {
        real: true, what: 'feed two cows wheat so they have a calf',
        async run(c) {
            const o = await c.w.arena();
            await c.w.spawn('cow', o.x + 4, o.y, o.z, 2);
            await c.w.give('wheat', 4);
            await c.action('action:breedAnimals', () => breed(c.agent, c.skills, 'cow', new BreedMemory()));
            await c.settle(4000);
            const calves = nearby(c.bot, 'cow', 20, e => isBaby(c.bot, e)).length;
            return [calves >= 1, calves ? 'a calf was born' : 'no calf'];
        }
    },
    tame: {
        real: true, what: 'tame a wolf with bones',
        async run(c) {
            const o = await c.w.arena();
            await c.w.spawn('wolf', o.x + 5, o.y, o.z, 1);
            await c.w.give('bone', 16);
            await c.action('action:tameAnimal', () => tame(c.agent, c.skills, 'wolf'));
            const tamed = nearby(c.bot, 'wolf', 24, e => isTamed(c.bot, e)).length;
            return [tamed >= 1, tamed ? `tamed it with ${16 - c.count('bone')} bones` : 'not tamed'];
        }
    },
    fish: {
        real: true, what: 'catch a fish in a pond', minutes: 4,
        async run(c) {
            const o = await c.w.arena();
            await c.w.fill(o.x + 3, o.y - 3, o.z - 2, o.x + 7, o.y - 1, o.z + 2, 'water');
            await c.w.give('fishing_rod', 1);
            await c.settle(600);
            let said = '';
            await c.action('action:goFishing', async () => { said = await goFishing(c.agent, c.skills, { catches: 1, maxMinutes: 3, biteSeconds: 75 }); });
            const ok = /caught/.test(String(said));
            return [ok, ok ? String(said).replace(/^You fished for a while and caught /, 'caught ').split('.')[0] : 'nothing bit'];
        }
    },
    enchant: {
        real: true, what: 'enchant a stone pickaxe at an enchanting table',
        async run(c) {
            const o = await c.w.arena();
            await c.w.give('enchanting_table', 1); await c.w.give('lapis_lazuli', 3); await c.w.give('stone_pickaxe', 1);
            await c.w.xp(10);
            await c.skills.placeBlock(c.bot, 'enchanting_table', o.x + 2, o.y, o.z);
            let said = '';
            await c.action('action:enchantItem', async () => { said = await enchantItem(c.agent, c.skills, 'pickaxe'); });
            return [/You enchanted/.test(String(said)), String(said).split('.')[0].slice(0, 100)];
        }
    },
    anvil: {
        real: true, what: 'name a pickaxe at an anvil',
        async run(c) {
            const o = await c.w.arena();
            await c.w.give('anvil', 1); await c.w.give('wooden_pickaxe', 1);
            await c.w.xp(5);
            await c.skills.placeBlock(c.bot, 'anvil', o.x + 2, o.y, o.z);
            let said = '';
            await c.action('action:useAnvil', async () => { said = await useAnvil(c.agent, c.skills, 'pickaxe', 'none', 'Lantern Pick'); });
            return [/named your/.test(String(said)), String(said).slice(0, 100)];
        }
    },
    brew: {
        real: true, what: 'brew night vision potions at a brewing stand', minutes: 6,
        async run(c) {
            const o = await c.w.arena();
            await c.w.fill(o.x + 5, o.y - 1, o.z - 1, o.x + 6, o.y - 1, o.z + 1, 'water');
            await c.w.give('brewing_stand', 1); await c.w.give('glass_bottle', 3);
            await c.w.give('nether_wart', 1); await c.w.give('golden_carrot', 1); await c.w.give('blaze_powder', 1);
            await c.skills.placeBlock(c.bot, 'brewing_stand', o.x + 2, o.y, o.z);
            await c.settle(400);
            let said = '';
            await c.action('action:brewPotion', async () => { said = await brewPotion(c.agent, c.skills, 'night vision', '', { interrupted: () => !!c.bot.interrupt_code }); });
            const n = c.count('potion');
            return [/You brewed/.test(String(said)) && n >= 1, `${n} potions${/You brewed/.test(String(said)) ? '' : ` (${String(said).slice(0, 80)})`}`];
        }
    },
    portal: {
        real: true, what: 'build and light a Nether portal (without going in)',
        async run(c) {
            await c.w.arena();
            await c.w.give('obsidian', 10); await c.w.give('cobblestone', 4); await c.w.give('flint_and_steel', 1);
            let said = '';
            await c.action('action:buildNetherPortal', async () => { said = await buildPortal(c.agent, c.skills, { isProtected: () => false, interrupted: () => !!c.bot.interrupt_code }); });
            return [/built and lit/.test(String(said)), String(said).split('.')[0].slice(0, 100)];
        }
    },
    // F: the same digging his branch mine does, through a stone hill with ore in its walls
    tunnel: {
        real: true, what: 'dig a lit tunnel through stone and take the ore in its walls',
        async run(c) {
            const o = await c.w.arena();
            await c.w.give('stone_pickaxe', 1); await c.w.give('torch', 8);
            await c.w.fill(o.x + 2, o.y, o.z - 3, o.x + 14, o.y + 3, o.z + 3, 'stone');
            await c.w.fill(o.x + 5, o.y + 1, o.z - 1, o.x + 5, o.y + 1, o.z - 1, 'coal_ore');
            await c.w.fill(o.x + 9, o.y, o.z + 1, o.x + 9, o.y, o.z + 1, 'iron_ore');
            const m = new Miner(c.agent, c.skills, { interrupted: () => !!c.bot.interrupt_code, cfg: { torchEvery: 5 } });
            await c.action('action:branchMine', () => m.tunnel(DIRS.east, 11));
            const reached = Math.floor(c.bot.entity.position.x) >= o.x + 10;
            const ok = reached && (m.found.coal || 0) >= 1 && (m.found.iron || 0) >= 1 && c.count('coal') >= 1 && c.count('raw_iron') >= 1;
            return [ok, `${reached ? 'through' : `stopped at ${Math.floor(c.bot.entity.position.x) - o.x} blocks${m.stopWhy ? ' (' + m.stopWhy + ')' : ''}`}, found ${m.summary()}`];
        }
    },
};

export const DRILL_NAMES = Object.keys(DRILLS);

export function pickDrills({ only = '', real = true } = {}) {
    const want = String(only || '').split(/[,\s]+/).map(s => s.trim()).filter(Boolean);
    return DRILL_NAMES.filter(n => (real || !DRILLS[n].real) && (!want.length || want.includes(n)));
}

export function summarize(results) {
    const lines = [];
    let pass = 0, runs = 0;
    for (const [name, r] of Object.entries(results)) {
        pass += r.pass; runs += r.runs;
        const pct = r.runs ? Math.round(100 * r.pass / r.runs) : 0;
        lines.push(`  ${name.padEnd(12)} ${r.pass}/${r.runs} (${pct}%)${r.pass < r.runs ? '  ' + [...new Set(r.notes.filter((_, i) => !r.ok[i]))].slice(0, 2).join('; ') : ''}`);
    }
    return { lines, pass, runs };
}
