// Items on the ground and what is in his chests.
// Kai: "let him see entities on the floor, he cant pick his stuff up" and
// "let him know what is in his chests".
//  - dropped items show up in !entities (and so in what he sees every turn),
//    by name, count and distance
//  - after he breaks a block he walks over its drops before moving on, like a
//    player; !pickupItems sweeps everything nearby; unreachable drops are
//    skipped instead of stopping the sweep
//  - every chest he opens is remembered (where it is and what is in it, saved
//    again when he closes it), so he can plan with "40 cobblestone in the
//    chest by the door"
import pf from 'mineflayer-pathfinder';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import path from 'path';

const sleep = ms => new Promise(r => setTimeout(r, ms));

// --- items on the ground ------------------------------------------------------

export function isDrop(e) { return e?.name === 'item' && !!e.position; }

export function dropItem(e) {
    try { const it = e.getDroppedItem?.(); if (it?.name) return { name: it.name, count: it.count || 1 }; } catch { }
    return { name: 'something', count: 1 };
}

export function nearbyDrops(bot, range = 16) {
    const me = bot.entity?.position;
    if (!me) return [];
    return Object.values(bot.entities || {})
        .filter(isDrop)
        .map(e => ({ entity: e, ...dropItem(e), distance: e.position.distanceTo(me) }))
        .filter(d => d.distance <= range)
        .sort((a, b) => a.distance - b.distance);
}

// "- on the ground: 3 cobblestone (2 blocks away), 1 oak_log (9 blocks away)"
export function describeDrops(bot, range = 16) {
    const byName = new Map();
    for (const d of nearbyDrops(bot, range)) {
        const g = byName.get(d.name) || { count: 0, distance: d.distance };
        g.count += d.count;
        byName.set(d.name, g);
    }
    if (!byName.size) return '';
    const parts = [...byName].slice(0, 10).map(([name, g]) => `${g.count} ${name} (${Math.max(1, Math.round(g.distance))} blocks away)`);
    return `\n- items on the ground: ${parts.join(', ')}. Use !pickupItems to collect them.`;
}

// Walks over each drop in range, nearest first. Returns how many he reached.
export async function pickupDrops(bot, { range = 8, perItemMs = 8000 } = {}) {
    if (!bot.entity || !bot.pathfinder) return 0;
    if (bot.inventory?.emptySlotCount?.() === 0) return 0;
    const tried = new Set();
    let got = 0;
    const movements = new pf.Movements(bot);
    movements.canDig = false;
    for (let round = 0; round < 40; round++) {
        if (bot.interrupt_code) break;
        const next = nearbyDrops(bot, range).find(d => !tried.has(d.entity.id));
        if (!next) break;
        tried.add(next.entity.id);
        bot.pathfinder.setMovements(movements);
        const goal = new pf.goals.GoalFollow(next.entity, 0.5);
        try {
            await Promise.race([
                bot.pathfinder.goto(goal),
                sleep(perItemMs).then(() => { throw new Error('too slow'); }),
            ]);
        } catch { /* unreachable or moved: skip it */ }
        try { bot.pathfinder.stop(); } catch { }
        await sleep(250);
        if (!bot.entities[next.entity.id]) got++;
    }
    return got;
}

// --- chests -------------------------------------------------------------------

const CONTAINERS = /(chest|barrel|shulker_box)$/;
const normDim = d => String(d || 'overworld').replace(/^minecraft:/, '');

export class ChestMemory {
    constructor(file, { getDimension = () => 'overworld' } = {}) {
        this.file = file;
        this.getDimension = getDimension;
        this.chests = {};
        try { if (existsSync(file)) this.chests = JSON.parse(readFileSync(file, 'utf8')); } catch { this.chests = {}; }
    }

    key(p) { return `${normDim(this.getDimension())} ${Math.floor(p.x)} ${Math.floor(p.y)} ${Math.floor(p.z)}`; }

    record(block, items, now = new Date()) {
        const counts = {};
        for (const it of items || []) if (it?.name) counts[it.name] = (counts[it.name] || 0) + (it.count || 1);
        this.chests[this.key(block.position)] = {
            block: block.name, x: Math.floor(block.position.x), y: Math.floor(block.position.y), z: Math.floor(block.position.z),
            dimension: normDim(this.getDimension()), items: counts, seen: now.toISOString(),
        };
        this.save();
    }

    forget(pos) {
        const k = this.key(pos);
        if (this.chests[k]) { delete this.chests[k]; this.save(); return true; }
        return false;
    }

    save() {
        try { mkdirSync(path.dirname(this.file), { recursive: true }); writeFileSync(this.file, JSON.stringify(this.chests, null, 1)); }
        catch (err) { console.warn('[juniper] could not save chest memory:', err.message); }
    }

    // Chests in this dimension, nearest first.
    list(from) {
        const dim = normDim(this.getDimension());
        const all = Object.values(this.chests).filter(c => c.dimension === dim);
        if (from) all.sort((a, b) => dist(a, from) - dist(b, from));
        return all;
    }

    static line(c, from) {
        const items = Object.entries(c.items).sort((a, b) => b[1] - a[1]);
        const what = items.length ? items.slice(0, 10).map(([n, k]) => `${k} ${n}`).join(', ') + (items.length > 10 ? `, and ${items.length - 10} more kinds` : '') : 'empty';
        const far = from ? ` (${Math.round(dist(c, from))} blocks away)` : '';
        return `${c.block.replaceAll('_', ' ')} at ${c.x}, ${c.y}, ${c.z}${far}: ${what}`;
    }

    // Kept short for the prompt: the nearest few.
    promptLine(from, max = 5) {
        const list = this.list(from).slice(0, max);
        if (!list.length) return '';
        return 'What is in your chests (as of when you last opened them): ' + list.map(c => ChestMemory.line(c, from)).join('; ') + '.';
    }

    // How many of an item he has stored, and where.
    find(name) {
        return this.list().filter(c => c.items[name]).map(c => ({ ...c, count: c.items[name] }));
    }
}

function dist(c, p) { const dx = c.x - p.x, dy = c.y - p.y, dz = c.z - p.z; return Math.sqrt(dx * dx + dy * dy + dz * dz); }

export function installStuff(agent, botDir) {
    const bot = agent.bot;
    const memory = new ChestMemory(path.join(botDir, 'chests.json'), { getDimension: () => bot.game?.dimension });
    agent.juniperChests = memory;

    const open = bot.openContainer?.bind(bot);
    if (open) {
        bot.openContainer = async function (block, ...rest) {
            const win = await open(block, ...rest);
            if (block?.name && CONTAINERS.test(block.name) && win?.containerItems) {
                const snap = () => { try { memory.record(block, win.containerItems()); } catch { } };
                snap();
                win.once?.('close', snap);
            }
            return win;
        };
        bot.openChest = bot.openContainer;
    }
    bot.on('blockUpdate', (oldBlock, newBlock) => {
        if (oldBlock && CONTAINERS.test(oldBlock.name || '') && !CONTAINERS.test(newBlock?.name || '')) memory.forget(oldBlock.position);
    });
    return memory;
}

export function stuffCommands() {
    return [
        {
            name: '!pickupItems',
            description: 'Walk over the items lying on the ground nearby and pick them up.',
            perform: async function (agent) {
                let got = 0;
                await agent.actions.runAction('action:pickupItems', async () => { got = await pickupDrops(agent.bot, { range: 16 }); });
                const left = nearbyDrops(agent.bot, 16).length;
                return `Picked up ${got} item stack(s).` + (left ? ` ${left} could not be reached.` : '');
            }
        },
        {
            name: '!myChests',
            description: 'List what is in the chests you have opened before, and where they are.',
            perform: async function (agent) {
                const m = agent.juniperChests;
                const list = m?.list(agent.bot.entity?.position) || [];
                if (!list.length) return 'You have not looked in any chests yet. Open one (for example with !viewChest) to remember what is inside.';
                return list.slice(0, 12).map(c => ChestMemory.line(c, agent.bot.entity?.position)).join('\n');
            }
        },
    ];
}
