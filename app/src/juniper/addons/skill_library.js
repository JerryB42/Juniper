// Juniper's skill library: code he wrote with !newAction that worked is kept
// with the task it was for. The next time he writes code for a similar task,
// the best one or two matches go into his coding prompt to reuse.
//   bots/<name>/skill_library.json
import path from 'node:path';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';

export const DEFAULTS = { enabled: true, maxSkills: 40, maxCodeChars: 4000, showInPrompt: 2, minMatch: 0.5 };

const STOP = new Set(('a an the and or of to in on at for with from by is are be it its this that these those me my you your i ' +
    'then than so as if into onto up down out some any all each every more most very just use using make get go do ' +
    'step first next after before when while until there here near nearby please can will should could would').split(' '));

export function words(text) {
    return [...new Set(String(text || '').toLowerCase().replace(/[^a-z0-9_ ]+/g, ' ').split(/\s+/)
        .map(w => w.replace(/s$/, '')).filter(w => w.length > 2 && !STOP.has(w)))];
}

// How well an old task matches a new one (0 to 1).
export function matchScore(oldTask, newTask) {
    const a = words(oldTask), b = new Set(words(newTask));
    if (!a.length || !b.size) return 0;
    const hit = a.filter(w => b.has(w)).length;
    return hit / Math.max(a.length, b.size);
}

// "Agent wrote this code: ```...``` Code Output: ..." -> { code, output }
export function parseCodeSummary(summary) {
    const s = String(summary || '');
    if (!s.startsWith('Agent wrote this code:')) return null;
    const a = s.indexOf('```'), b = s.indexOf('```', a + 3);
    if (a < 0 || b < 0) return null;
    const out = s.indexOf('Code Output:', b);
    return { code: s.slice(a + 3, b).trim(), output: out >= 0 ? s.slice(out + 12).trim() : '' };
}

// Worked = ran to the end without an error and without saying it failed.
export function looksLikeItWorked(output) {
    return !/error|exception|failed|could not|couldn't|unable|interrupted|timed out|not found/i.test(String(output || ''));
}

export class SkillLibrary {
    constructor(botDir, cfg = {}) {
        this.cfg = { ...DEFAULTS, ...cfg };
        this.file = path.join(botDir, 'skill_library.json');
        this.skills = [];
        try { if (existsSync(this.file)) this.skills = JSON.parse(readFileSync(this.file, 'utf8')); } catch { this.skills = []; }
        if (!Array.isArray(this.skills)) this.skills = [];
    }

    save() {
        mkdirSync(path.dirname(this.file), { recursive: true });
        const tmp = this.file + '.tmp';
        writeFileSync(tmp, JSON.stringify(this.skills, null, 1));
        renameSync(tmp, this.file);
    }

    // After a !newAction: keep the code if it worked. Returns the skill or null.
    learn(task, summary) {
        if (!this.cfg.enabled || !task) return null;
        const parsed = parseCodeSummary(summary);
        if (!parsed || !parsed.code || parsed.code.length > this.cfg.maxCodeChars) return null;
        if (!looksLikeItWorked(parsed.output)) return null;
        const t = String(task).replace(/\s+/g, ' ').trim().slice(0, 300);
        const now = new Date().toISOString();
        let s = this.skills.find(k => matchScore(k.task, t) >= 0.9);
        if (s) { s.code = parsed.code; s.task = t; s.wins = (s.wins || 1) + 1; s.at = now; }
        else {
            s = { task: t, code: parsed.code, wins: 1, uses: 0, at: now };
            this.skills.push(s);
        }
        if (this.skills.length > this.cfg.maxSkills) {
            // drop the least useful: fewest wins, then oldest
            this.skills.sort((a, b) => (b.wins + b.uses) - (a.wins + a.uses) || String(b.at).localeCompare(String(a.at)));
            this.skills.length = this.cfg.maxSkills;
        }
        this.save();
        return s;
    }

    find(task, n = this.cfg.showInPrompt) {
        return this.skills.map(s => ({ s, score: matchScore(s.task, task) }))
            .filter(x => x.score >= this.cfg.minMatch)
            .sort((a, b) => b.score - a.score || (b.s.wins || 0) - (a.s.wins || 0))
            .slice(0, n).map(x => x.s);
    }

    // Text for his coding prompt (empty when nothing fits).
    promptFor(task) {
        const found = this.find(task);
        if (!found.length) return '';
        for (const s of found) s.uses = (s.uses || 0) + 1;
        this.save();
        return 'Code you wrote before that worked for a similar task (reuse it or adapt it if it fits, it is from your own skill library):\n' +
            found.map(s => `Task: ${s.task}\n\`\`\`\n${s.code}\n\`\`\``).join('\n\n');
    }

    listText() {
        if (!this.skills.length) return 'Your skill library is empty. When code you write with !newAction works, it is kept here to reuse.';
        return 'Your skill library (code that worked, kept to reuse):\n' +
            this.skills.slice(-15).map(s => `- ${s.task.slice(0, 90)} (worked ${s.wins || 1}x)`).join('\n');
    }
}
