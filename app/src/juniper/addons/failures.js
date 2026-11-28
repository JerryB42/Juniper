// Lessons from failures: when Juniper dies, gets stuck, or his code keeps
// failing, it is written down with what he was doing and a likely cause. The
// last few go into his prompt until he sleeps, and the dream turns them into
// lasting lessons (dreams.js asks it to look at these lines first).
//   bots/<name>/failures.json
import path from 'node:path';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

export const MARK = 'Something went wrong:';

// A first guess at the cause, from the game's death message.
const CAUSES = [
    [/blew up|blown up|creeper/i, 'a creeper exploded next to him; back away fast when one is close or hissing'],
    [/fell|hit the ground|doom/i, 'he fell too far; dig down in steps or place blocks, never jump from high up'],
    [/lava|burn|fire|flames/i, 'lava or fire; never dig straight down and keep a water bucket or blocks ready'],
    [/drown/i, 'he ran out of air under water; come up for air or place a door or block'],
    [/starv/i, 'he starved; eat before food gets low and carry food'],
    [/suffocat|in a wall/i, 'he got stuck inside blocks; avoid digging the block over his head when gravel or sand is above'],
    [/shot|arrow|skeleton/i, 'a skeleton shot him; take cover, fight at close range or with a shield'],
    [/zombie|husk|drowned|spider|slain by|witch|pillager|vindicator|enderman|phantom|piglin|hoglin|blaze|wither|slime|silverfish/i, 'a monster got him; fight with a sword and armor, go home or light up the area at night'],
    [/froze|freez/i, 'he froze in powder snow; stay out of it or wear leather boots'],
    [/explo/i, 'an explosion; keep away from creepers and beds in the Nether'],
];

export function guessCause(message) {
    for (const [re, why] of CAUSES) if (re.test(String(message || ''))) return why;
    return '';
}

export class Failures {
    constructor(botDir, { max = 30, dayLog = null, now = () => Date.now() } = {}) {
        this.file = path.join(botDir, 'failures.json');
        this.max = max;
        this.dayLog = dayLog;
        this.now = now;
        this.list = [];
        try { if (existsSync(this.file)) this.list = JSON.parse(readFileSync(this.file, 'utf8')); } catch { this.list = []; }
        if (!Array.isArray(this.list)) this.list = [];
    }

    save() {
        try { mkdirSync(path.dirname(this.file), { recursive: true }); writeFileSync(this.file, JSON.stringify(this.list, null, 1)); }
        catch (err) { console.warn('[juniper] could not save failures:', err.message); }
    }

    // kind: death | stuck | code; what: what happened; doing: what he was doing.
    record({ kind, what, doing = '', where = null, cause = '' }) {
        const at = new Date(this.now()).toISOString();
        // The same thing again within a minute is one failure.
        const same = this.list.find(f => f.kind === kind && f.what === String(what).slice(0, 200) && this.now() - Date.parse(f.at) < 60_000);
        if (same) return same;
        const f = { at, kind, what: String(what).slice(0, 200), doing: String(doing || '').slice(0, 120), where, cause: cause || (kind === 'death' ? guessCause(what) : ''), slept: false };
        this.list.push(f);
        if (this.list.length > this.max) this.list.splice(0, this.list.length - this.max);
        this.save();
        try { this.dayLog?.record('system', `${MARK} ${describe(f)}`); } catch { }
        console.log(`[juniper] failure noted: ${describe(f)}`);
        return f;
    }

    // Failures since his last sleep, newest last.
    recent(n = 3) { return this.list.filter(f => !f.slept).slice(-n); }

    // After a dream the lessons hold them, so they leave his prompt.
    markSlept() { let c = 0; for (const f of this.list) if (!f.slept) { f.slept = true; c++; } if (c) this.save(); }

    promptLine() {
        const r = this.recent();
        if (!r.length) return '';
        return 'Trouble you had since you last slept (learn from it, do things differently):\n' + r.map(f => '- ' + describe(f)).join('\n');
    }
}

export function describe(f) {
    const where = f.where ? ` at ${f.where.x}, ${f.where.y}, ${f.where.z}${f.where.dimension && f.where.dimension !== 'overworld' ? ' in the ' + f.where.dimension : ''}` : '';
    const doing = f.doing ? ` while ${f.doing}` : '';
    const kind = f.kind === 'death' ? 'You died' : f.kind === 'stuck' ? 'You got stuck' : 'Your code failed';
    return `${kind}${where}${doing}: ${f.what}${f.cause ? `. Likely cause: ${f.cause}` : ''}`;
}

// Wire it to the bot: deaths, the unstuck mode firing, and code that failed every try.
export function installFailureWatch(agent, failures, modesMap = null) {
    const bot = agent.bot;
    const where = () => {
        const p = bot.entity?.position;
        return p ? { x: Math.round(p.x), y: Math.round(p.y), z: Math.round(p.z), dimension: String(bot.game?.dimension || 'overworld').replace(/^minecraft:/, '') } : null;
    };
    const doing = () => {
        const label = agent.actions?.currentActionLabel || '';
        const night = bot.time && (bot.time.timeOfDay > 13000 && bot.time.timeOfDay < 23000) ? 'at night' : '';
        const what = label ? label.replace(/^action:/, '').replace(/([A-Z])/g, ' $1').toLowerCase().trim() : '';
        return [what && `doing ${what}`, night].filter(Boolean).join(', ');
    };
    bot.on('messagestr', (message, _pos, jsonMsg) => {
        try {
            if (jsonMsg?.translate?.startsWith('death') && message.startsWith(agent.name))
                failures.record({ kind: 'death', what: message.slice(agent.name.length).trim() || message, doing: doing(), where: where() });
        } catch { }
    });
    const unstuck = modesMap?.unstuck;
    if (unstuck && !unstuck.__juniperWatch) {
        const orig = unstuck.update;
        unstuck.update = async function (a) {
            const before = this.stuck_time || 0;
            const r = await orig.call(this, a);
            if (before >= (this.max_stuck_time || 20) * 0.75 && this.stuck_time === 0) {
                const under = bot.blockAt?.(bot.entity.position.offset(0, -1, 0))?.name;
                failures.record({ kind: 'stuck', what: `you could not move for ${Math.round(before)} seconds${under ? `, standing on ${under}` : ''}`, doing: doing(), where: where() });
            }
            return r;
        };
        unstuck.__juniperWatch = true;
    }
}
