// The long road: wood > stone > iron > diamond > Nether > netherite >
// enchanting > the End. Juniper still picks his own projects; this only tells
// him where he stands and what the next step on the road would be, so over
// weeks he heads for fully enchanted netherite armor and, one day, the dragon.
// A step counts as reached once he has done it (what he carries, his
// advancements or places he found), and stays reached even if he loses the
// items.   bots/<name>/ladder.json
import path from 'node:path';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const has = (inv, re) => Object.entries(inv || {}).some(([k, n]) => n > 0 && re.test(k));
const adv = (keys, ...want) => want.some(w => keys.has('minecraft:' + w) || keys.has(w));

export const RUNGS = [
    { id: 'wood', title: 'wood',
      done: ({ inv }) => has(inv, /_log$|_planks$|^crafting_table$|^wooden_/),
      next: 'chop a few trees, make planks, a crafting table and wooden tools' },
    { id: 'stone', title: 'stone tools',
      done: ({ inv, keys }) => has(inv, /^stone_(pickaxe|axe|sword|shovel)$|^furnace$/) || adv(keys, 'story/mine_stone', 'story/upgrade_tools'),
      next: 'mine cobblestone, make stone tools and a furnace' },
    { id: 'iron', title: 'iron',
      done: ({ inv, keys }) => has(inv, /^iron_(ingot|pickaxe|chestplate|helmet|leggings|boots)$/) || adv(keys, 'story/smelt_iron', 'story/iron_tools'),
      next: 'find iron ore in caves or hillsides, smelt it, make an iron pickaxe, then iron armor and a shield' },
    { id: 'diamond', title: 'diamonds',
      done: ({ inv, keys }) => has(inv, /^diamond/) || adv(keys, 'story/mine_diamond'),
      next: 'mine deep (around y -58, deepslate level) with an iron pickaxe and torches to find diamonds; a diamond pickaxe comes first' },
    { id: 'nether', title: 'the Nether',
      done: ({ keys, visited }) => adv(keys, 'story/enter_the_nether') || visited.has('the_nether'),
      next: 'get 10 obsidian with a diamond pickaxe (or water on lava), build and light a portal with !buildNetherPortal, wear a gold armor piece, and go in with !enterPortal with armor, food and blocks' },
    { id: 'netherite', title: 'netherite',
      done: ({ inv, keys }) => has(inv, /^netherite_|^ancient_debris$/) || adv(keys, 'nether/obtain_ancient_debris', 'nether/netherite_armor'),
      next: 'find ancient debris low in the Nether with !mineAncientDebris (around y 15, diamond pickaxe), turn it into ingots with !makeNetherite (4 scrap + 4 gold), and upgrade diamond gear with !upgradeToNetherite at a smithing table (the template is in bastion chests)' },
    { id: 'enchanting', title: 'enchanting',
      done: ({ inv, keys }) => has(inv, /^enchanting_table$/) || adv(keys, 'story/enchant_item'),
      next: 'make an enchanting table (diamonds, obsidian, a book), surround it with bookshelves, gather lapis and levels, and enchant your armor and tools with !enchantItem (put books on them with !useAnvil)' },
    { id: 'end', title: 'the End',
      done: ({ keys, visited }) => adv(keys, 'story/enter_the_end') || visited.has('the_end'),
      next: 'get blaze rods at a fortress (!findFortress, !getBlazeRods), kill endermen for pearls, make eyes of ender, follow them to the stronghold, fill the end portal and get ready for the Ender Dragon (full enchanted gear, bow, beds are explosive there)' },
    { id: 'dragon', title: 'the Ender Dragon',
      done: ({ keys }) => adv(keys, 'end/kill_dragon'),
      next: 'destroy the end crystals on the towers, then fight the dragon when it lands on the portal' },
];

export class GoalLadder {
    constructor(botDir) {
        this.file = path.join(botDir, 'ladder.json');
        this.state = { reached: {}, visited: [] };
        try { if (existsSync(this.file)) this.state = { reached: {}, visited: [], ...JSON.parse(readFileSync(this.file, 'utf8')) }; } catch { }
    }

    save() { try { mkdirSync(path.dirname(this.file), { recursive: true }); writeFileSync(this.file, JSON.stringify(this.state, null, 1)); } catch { } }

    // inv: { item: count }, advancements: [{key}], dimension: current one. Returns newly reached rungs.
    update({ inv = {}, advancements = [], dimension = null } = {}) {
        const dim = dimension ? String(dimension).replace(/^minecraft:/, '') : null;
        if (dim && !this.state.visited.includes(dim)) this.state.visited.push(dim);
        const ctx = { inv, keys: new Set(advancements.map(a => a.key || a)), visited: new Set(this.state.visited) };
        const fresh = [];
        for (const r of RUNGS) {
            if (this.state.reached[r.id]) continue;
            if (r.done(ctx)) { this.state.reached[r.id] = new Date().toISOString(); fresh.push(r); }
        }
        if (fresh.length || dim) this.save();
        return fresh;
    }

    // The first step not reached yet (earlier steps can be skipped, like getting diamonds from a chest).
    next() { return RUNGS.find(r => !this.state.reached[r.id]) || null; }

    promptLine() {
        const done = RUNGS.filter(r => this.state.reached[r.id]).map(r => r.title);
        const nx = this.next();
        if (!nx) return 'Your long road: you have done it all, even the Ender Dragon. Build, explore and enjoy your world.';
        return `Your long road (you choose what to do and when; this is just where you stand): ` +
            `${done.length ? `done so far: ${done.join(', ')}` : 'just starting'}. Next on the road: ${nx.title}: ${nx.next}. ` +
            'The big dream is fully enchanted netherite armor, a big house full of your things, and one day the Ender Dragon.';
    }
}
