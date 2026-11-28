// Signs: Juniper crafts signs like anyone (!craftRecipe("oak_sign")) and puts
// them up with his own words: naming a build, labeling a chest, marking the
// way home, a little note for Kai. Kept occasional (a few a day) and never
// placed inside Kai's protected areas.
//   bots/<name>/signs.json   [{ x, y, z, text, at, dimension }]
import path from 'node:path';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

export const DEFAULTS = { enabled: true, perDay: 6, lineChars: 15 };

// Up to 4 lines of about 15 characters, split on words. A "|" forces a new line.
export function signLines(text, width = DEFAULTS.lineChars) {
    const lines = [];
    for (const part of String(text || '').replace(/[\r\n]+/g, '|').split('|')) {
        let line = '';
        for (const w0 of part.trim().split(/\s+/).filter(Boolean)) {
            let w = w0;
            while (w.length > width) { if (line) { lines.push(line); line = ''; } lines.push(w.slice(0, width)); w = w.slice(width); }
            if (!w) continue;
            if (!line) line = w;
            else if ((line + ' ' + w).length <= width) line += ' ' + w;
            else { lines.push(line); line = w; }
        }
        if (line) lines.push(line);
    }
    return lines.filter(l => l.length).slice(0, 4);
}

const SIGN = /_sign$/;
const isAir = b => !b || /^(air|cave_air|void_air|short_grass|tall_grass|fern|snow)$/.test(b.name);

export class SignBook {
    constructor(botDir, cfg = {}, { now = () => Date.now() } = {}) {
        this.cfg = { ...DEFAULTS, ...cfg };
        this.file = path.join(botDir, 'signs.json');
        this.now = now;
        this.signs = [];
        try { if (existsSync(this.file)) this.signs = JSON.parse(readFileSync(this.file, 'utf8')); } catch { this.signs = []; }
        if (!Array.isArray(this.signs)) this.signs = [];
    }
    save() { try { mkdirSync(path.dirname(this.file), { recursive: true }); writeFileSync(this.file, JSON.stringify(this.signs, null, 1)); } catch { } }
    today() {
        const d = new Date(this.now()).toISOString().slice(0, 10);
        return this.signs.filter(s => String(s.at).slice(0, 10) === d).length;
    }
    add(pos, text, dimension) {
        this.signs.push({ x: pos.x, y: pos.y, z: pos.z, text, at: new Date(this.now()).toISOString(), dimension: String(dimension || 'overworld').replace(/^minecraft:/, '') });
        if (this.signs.length > 200) this.signs.splice(0, this.signs.length - 200);
        this.save();
    }
}

// A free spot next to him: air with solid ground under it, not protected, not where he stands.
export function findSignSpot(bot, { isProtected = () => false } = {}) {
    const me = bot.entity.position.floored();
    const offs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1], [2, 0], [-2, 0], [0, 2], [0, -2]];
    for (const dy of [0, -1, 1]) {
        for (const [dx, dz] of offs) {
            const p = me.offset(dx, dy, dz);
            const here = bot.blockAt(p), below = bot.blockAt(p.offset(0, -1, 0));
            if (!isAir(here) || !below || below.boundingBox !== 'block' || isProtected(p)) continue;
            return p;
        }
    }
    return null;
}

export function signCommands({ getBook, getSkills, isProtected = () => false, dayLog = () => null }) {
    return [{
        name: '!placeSign',
        description: 'Put up a sign next to you with your own words, like a name for your build, a label for a chest, the way home or a note for Kai. ' +
            'You need a sign in your inventory (craft one with !craftRecipe("oak_sign") from planks and a stick). Up to 4 short lines; use | to start a new line. Only now and then, when it means something.',
        params: { 'text': { type: 'string', description: 'What the sign says, for example "Junie\'s Cottage|built with love".' } },
        perform: async function (agent, text) {
            const bot = agent.bot, book = getBook(), skills = getSkills();
            if (!book) return 'Signs are off.';
            const lines = signLines(text, book.cfg.lineChars);
            if (!lines.length) return 'Write what the sign should say.';
            if (book.today() >= book.cfg.perDay) return `You already put up ${book.cfg.perDay} signs today. Save the next one for tomorrow.`;
            const item = bot.inventory.items().find(i => SIGN.test(i.name) && !/hanging/.test(i.name));
            if (!item) return 'You have no sign. Craft one first, for example !craftRecipe("oak_sign") (6 planks of one wood and a stick make 3).';
            const spot = findSignSpot(bot, { isProtected });
            if (!spot) return 'There is no free spot right next to you for a sign (it is protected or blocked). Move a little and try again.';
            await bot.lookAt(spot.offset(0.5, 0.5, 0.5), true).catch(() => { });
            const opened = new Promise(res => { const t = setTimeout(() => res(null), 3000); bot.once('signOpen', b => { clearTimeout(t); res(b); }); });
            const ok = await skills.placeBlock(bot, item.name, spot.x, spot.y, spot.z, 'bottom', true);
            if (!ok) return 'The sign would not go down there. Try another spot.';
            const block = (await opened) || bot.blockAt(spot);
            if (!block || !SIGN.test(block.name)) return 'The sign did not stay up.';
            try { bot.updateSign(block, lines.join('\n')); } catch (err) { return `You placed the sign but could not write on it: ${err.message}`; }
            const said = lines.join(' / ');
            book.add({ x: spot.x, y: spot.y, z: spot.z }, said, bot.game?.dimension);
            try { dayLog()?.record('system', `Juniper put up a sign at ${spot.x}, ${spot.y}, ${spot.z} that says: ${said}`); } catch { }
            return `You put up a sign that says: ${said}`;
        }
    }];
}

export const SIGN_HINT = 'You can craft signs and put them up with !placeSign("words"): a name for something you built, a chest label, the way home, a note for Kai. Now and then, when it means something to you, not all the time.';
