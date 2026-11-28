// Juniper's side of the Juniper Helper server plugin (repo folder plugin/).
// The plugin sends small JSON messages on the plugin channel "juniper:events":
//   {type:'areas', areas:[{name, dimension, x, z, radius}]}  Kai's protected areas
//   {type:'blocked', reason, dimension, x, y, z, block}       the server stopped him
//   {type:'advancement', player, key}                         someone earned one
//   {type:'join'|'leave', player}
//   {type:'practice', id, op, ok, error?, x?, y?, z?}            answer to a practice step (see practice.js)
// Without the plugin nothing here happens and Juniper works as before.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import path from 'path';
import { breakGuards, placeGuards } from './home.js';

export const CHANNEL = 'juniper:events';
export const PRACTICE_CHANNEL = 'juniper:practice'; // Juniper -> plugin, only for `juniper practice`

const TITLES = {
    'story/mine_stone': 'Stone Age', 'story/upgrade_tools': 'Getting an Upgrade', 'story/smelt_iron': 'Acquire Hardware',
    'story/obtain_armor': 'Suit Up', 'story/lava_bucket': 'Hot Stuff', 'story/iron_tools': "Isn't It Iron Pick",
    'story/deflect_arrow': 'Not Today, Thank You', 'story/form_obsidian': 'Ice Bucket Challenge', 'story/mine_diamond': 'Diamonds!',
    'story/enter_the_nether': 'We Need to Go Deeper', 'story/shiny_gear': 'Cover Me with Diamonds', 'story/enchant_item': 'Enchanter',
    'story/cure_zombie_villager': 'Zombie Doctor', 'story/follow_ender_eye': 'Eye Spy', 'story/enter_the_end': 'The End?',
    'nether/obtain_ancient_debris': 'Hidden in the Depths', 'nether/netherite_armor': 'Cover Me in Debris', 'nether/find_fortress': 'A Terrible Fortress',
    'nether/obtain_blaze_rod': 'Into Fire', 'nether/return_to_sender': 'Return to Sender', 'nether/obtain_crying_obsidian': 'Who is Cutting Onions?',
    'nether/brew_potion': 'Local Brewery', 'nether/find_bastion': 'Those Were the Days', 'nether/explore_nether': 'Hot Tourist Destinations',
    'end/kill_dragon': 'Free the End', 'end/dragon_egg': 'The Next Generation', 'end/enter_end_gateway': 'Remote Getaway',
    'end/find_end_city': 'The City at the End of the Game', 'end/elytra': 'Sky\'s the Limit', 'end/respawn_dragon': 'The End... Again...',
    'adventure/sleep_in_bed': 'Sweet Dreams', 'adventure/kill_a_mob': 'Monster Hunter', 'adventure/trade': "What a Deal!",
    'adventure/shoot_arrow': 'Take Aim', 'adventure/sniper_duel': 'Sniper Duel', 'adventure/totem_of_undying': 'Postmortal',
    'adventure/adventuring_time': 'Adventuring Time', 'adventure/hero_of_the_village': 'Hero of the Village', 'adventure/kill_all_mobs': 'Monsters Hunted',
    'husbandry/plant_seed': 'A Seedy Place', 'husbandry/breed_an_animal': 'The Parrots and the Bats', 'husbandry/tame_an_animal': 'Best Friends Forever',
    'husbandry/fishy_business': 'Fishy Business', 'husbandry/balanced_diet': 'A Balanced Diet', 'husbandry/obtain_netherite_hoe': 'Serious Dedication',
};

export function advancementTitle(key) {
    const p = String(key || '').replace(/^minecraft:/, '');
    if (TITLES[p]) return TITLES[p];
    const last = p.split('/').pop().replaceAll('_', ' ');
    return last.charAt(0).toUpperCase() + last.slice(1);
}

const normDim = d => String(d || 'overworld').replace(/^minecraft:/, '');

export class ServerLink {
    constructor(botDir, { getDimension = () => 'overworld', getName = () => '' } = {}) {
        this.file = path.join(botDir, 'advancements.json');
        this.getDimension = getDimension;
        this.getName = getName;
        this.areas = [];
        this.connected = false;
        this.denied = new Set();
        this.earned = [];
        this.practiceListeners = new Set();
        this.sendPractice = null; // set once connected
        try { if (existsSync(this.file)) this.earned = JSON.parse(readFileSync(this.file, 'utf8')); } catch { this.earned = []; }
    }

    areaAt(p) {
        const dim = normDim(this.getDimension());
        for (const a of this.areas) {
            if (normDim(a.dimension) !== dim) continue;
            const dx = Math.floor(p.x) - a.x, dz = Math.floor(p.z) - a.z;
            if (dx * dx + dz * dz <= a.radius * a.radius) return a;
        }
        return null;
    }

    key(p) { return `${normDim(this.getDimension())} ${Math.floor(p.x)} ${Math.floor(p.y)} ${Math.floor(p.z)}`; }

    // a reason he may not break this block, or null
    whyNotBreak(block) {
        if (!block?.position) return null;
        const a = this.areaAt(block.position);
        if (a) return `That is inside Kai's protected area "${a.name}", so you leave it alone.`;
        if (this.denied.has(this.key(block.position))) return 'Kai built that, so you leave it alone.';
        return null;
    }

    whyNotPlace(pos) {
        const a = pos && this.areaAt(pos);
        return a ? `That is inside Kai's protected area "${a.name}". Build outside it.` : null;
    }

    // Handles one message from the plugin. Returns a line for his memory, or null.
    handle(msg) {
        if (!msg || typeof msg !== 'object') return null;
        const me = this.getName();
        switch (msg.type) {
            case 'areas': {
                this.connected = true;
                this.areas = (Array.isArray(msg.areas) ? msg.areas : [])
                    .filter(a => Number.isFinite(a?.x) && Number.isFinite(a?.z) && Number.isFinite(a?.radius))
                    .map(a => ({ name: String(a.name || 'area').slice(0, 24), dimension: normDim(a.dimension), x: a.x, z: a.z, radius: a.radius }));
                return null;
            }
            case 'blocked': {
                if (msg.dimension && normDim(msg.dimension) !== normDim(this.getDimension())) return null;
                const k = `${normDim(msg.dimension)} ${msg.x} ${msg.y} ${msg.z}`;
                if (this.denied.has(k)) return null;
                this.denied.add(k);
                if (this.denied.size > 5000) this.denied.delete(this.denied.values().next().value);
                const what = String(msg.block || 'block').replaceAll('_', ' ');
                if (msg.reason === 'kai_container') return `The ${what} at ${msg.x}, ${msg.y}, ${msg.z} is Kai's, so you can't open it.`;
                if (msg.reason === 'kai_area') return `You can't change blocks at ${msg.x}, ${msg.y}, ${msg.z}: it is inside an area Kai protected.`;
                return `The ${what} at ${msg.x}, ${msg.y}, ${msg.z} is part of something Kai built, so you leave it alone.`;
            }
            case 'advancement': {
                const title = advancementTitle(msg.key);
                if (msg.player === me) {
                    if (!this.earned.some(e => e.key === msg.key)) {
                        this.earned.push({ key: msg.key, title, at: new Date().toISOString() });
                        try { mkdirSync(path.dirname(this.file), { recursive: true }); writeFileSync(this.file, JSON.stringify(this.earned, null, 2)); } catch { }
                    }
                    return `You earned the advancement "${title}"!`;
                }
                return `${msg.player} just earned the advancement "${title}".`;
            }
            case 'join': return `${msg.player} joined the game.`;
            case 'leave': return `${msg.player} left the game.`;
            default: return null;
        }
    }

    promptLines() {
        const out = [];
        if (this.areas.length) out.push("Kai's protected areas (you can't break, place or open chests there, the server stops you): "
            + this.areas.map(a => `"${a.name}" ${a.radius} blocks around ${a.x}, ${a.z}${a.dimension !== 'overworld' ? ' in ' + a.dimension : ''}`).join('; ') + '.');
        if (this.connected) out.push("Blocks other players placed are theirs: you can't break them, so gather from nature instead.");
        if (this.earned.length) out.push(`Advancements you have earned (${this.earned.length}): ` + this.earned.slice(-8).map(e => e.title).join(', ') + '.');
        return out;
    }
}

export function installServerLink(agent, botDir) {
    const bot = agent.bot;
    const link = new ServerLink(botDir, { getDimension: () => bot.game?.dimension, getName: () => bot.username });
    agent.juniperServer = link;
    breakGuards.push(block => !!link.whyNotBreak(block));
    placeGuards.push(pos => !!link.whyNotPlace(pos));

    const client = bot._client;
    const register = () => {
        try { client.registerChannel(CHANNEL, ['restBuffer', []], true); }
        catch (err) { console.warn('[juniper] could not listen for the helper plugin:', err.message); }
        try {
            client.registerChannel(PRACTICE_CHANNEL, ['restBuffer', []], true);
            link.sendPractice = obj => client.writeChannel(PRACTICE_CHANNEL, Buffer.from(JSON.stringify(obj), 'utf8'));
        } catch (err) { console.warn('[juniper] practice channel:', err.message); }
    };
    if (bot.entity) register(); else bot.once('spawn', register);
    client.on(CHANNEL, data => {
        let msg;
        try { msg = JSON.parse(Buffer.from(data).toString('utf8')); } catch { return; }
        if (msg.type === 'practice') { for (const fn of link.practiceListeners) { try { fn(msg); } catch { } } return; }
        if (msg.type === 'areas' && !link.connected) console.log('[juniper] connected to the Juniper Helper plugin');
        const line = link.handle(msg);
        if (msg.type === 'areas') console.log(`[juniper] Kai's protected areas: ${link.areas.map(a => a.name).join(', ') || 'none'}`);
        if (line) {
            console.log('[juniper] server:', line);
            try { agent.history?.add('system', line); } catch { }
        }
    });

    const dig = bot.dig.bind(bot);
    bot.dig = async function (block, ...rest) {
        const why = link.whyNotBreak(block);
        if (why) throw new Error(why);
        return dig(block, ...rest);
    };
    const place = bot.placeBlock.bind(bot);
    bot.placeBlock = async function (ref, face, ...rest) {
        const why = ref?.position && face ? link.whyNotPlace(ref.position.plus(face)) : null;
        if (why) throw new Error(why);
        return place(ref, face, ...rest);
    };
    const open = bot.openContainer?.bind(bot);
    if (open) {
        bot.openContainer = async function (block, ...rest) {
            if (block?.position && link.areaAt(block.position)) throw new Error("That chest is in Kai's protected area, so you can't open it.");
            return open(block, ...rest);
        };
        bot.openChest = bot.openContainer;
    }
    return link;
}
