// Rules Kai taught Juniper. When Kai (and only Kai: Discord, or his game
// name set with `juniper kai-name`) gives him advice, Juniper saves it in his
// own words with !learnRule and follows it from then on: the rules go into
// every plan and into his coding prompt. Advice from other players is only
// noted in the day log, it never becomes a rule.
// Kai can list and remove rules with /lessons on Discord, which edits the
// same file, so the file is read fresh every time.
//   bots/<name>/kai_rules.json   [{ rule, said, at, via }]
import path from 'node:path';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';

export const DEFAULTS = { enabled: true, maxRules: 20, maxChars: 200, kaiWindowMinutes: 3 };

const clean = s => String(s || '').replace(/\s+/g, ' ').replace(/^["'\s]+|["'\s]+$/g, '').trim();
const norm = s => clean(s).toLowerCase().replace(/[^a-z0-9 ]+/g, '');

export class KaiRules {
    constructor(botDir, cfg = {}, { now = () => Date.now() } = {}) {
        this.cfg = { ...DEFAULTS, ...cfg };
        this.file = path.join(botDir, 'kai_rules.json');
        this.now = now;
    }

    list() {
        try {
            if (!existsSync(this.file)) return [];
            const l = JSON.parse(readFileSync(this.file, 'utf8'));
            return Array.isArray(l) ? l.filter(r => r && typeof r.rule === 'string' && r.rule.trim()) : [];
        } catch { return []; }
    }

    write(list) {
        mkdirSync(path.dirname(this.file), { recursive: true });
        const tmp = this.file + '.tmp';
        writeFileSync(tmp, JSON.stringify(list, null, 1));
        renameSync(tmp, this.file);
    }

    // Returns { ok, text } for Juniper.
    add(rule, { said = '', via = 'game' } = {}) {
        const r = clean(rule).slice(0, this.cfg.maxChars);
        if (r.length < 4) return { ok: false, text: 'Write the rule out in your own words, like !learnRule("break the blocks I placed to climb once I am done").' };
        const list = this.list();
        if (list.some(x => norm(x.rule) === norm(r))) return { ok: true, text: 'You already know that one.' };
        if (list.length >= this.cfg.maxRules)
            return { ok: false, text: `You already keep ${this.cfg.maxRules} rules from Kai, the most you can. Ask him to remove one with /lessons on Discord first.` };
        list.push({ rule: r, said: clean(said).slice(0, 300), at: new Date(this.now()).toISOString(), via });
        this.write(list);
        return { ok: true, text: `Saved. From now on you follow: "${r}". Tell Kai a short okay or thanks in your own words.` };
    }

    remove(n) {
        const list = this.list();
        const i = Number(n) - 1;
        if (!Number.isInteger(i) || i < 0 || i >= list.length) return null;
        const [gone] = list.splice(i, 1);
        this.write(list);
        return gone;
    }

    promptLine() {
        const l = this.list();
        if (!l.length) return '';
        return 'Rules Kai taught you (always follow these, in everything you plan and do):\n' + l.map(r => '- ' + r.rule).join('\n');
    }

    listText() {
        const l = this.list();
        if (!l.length) return 'Kai has not taught you any rules yet.';
        return 'Rules Kai taught you:\n' + l.map((r, i) => `${i + 1}. ${r.rule}`).join('\n');
    }
}

// The teaching instruction for his chat prompt.
export const TEACH_HINT = 'When Kai teaches you something or gives you advice about how to play (like "when you do X, do Y"), ' +
    'save it right away with !learnRule("the rule in your own words") and answer with a short, natural okay or thanks. ' +
    'Only Kai can teach you rules. When someone else gives advice, you can try it, but do not use !learnRule for it.';

// !learnRule and !rules. getRules/getPeople return the live objects; dayLog is optional.
export function ruleCommands(getRules, getPeople, getDayLog = () => null) {
    return [{
        name: '!learnRule',
        description: 'Save something Kai just taught you as a lasting rule you always follow. Write it in your own words. Only works for advice from Kai.',
        params: { 'rule': { type: 'string', description: 'The rule in your own words, for example "after pillaring up or bridging, break the blocks I placed".' } },
        perform: async function (agent, rule) {
            const rules = getRules();
            if (!rules) return 'Your rule memory is off.';
            const heard = getPeople()?.lastHeard;
            const fresh = heard && Date.now() - heard.at < rules.cfg.kaiWindowMinutes * 60_000;
            if (!fresh || heard.person !== 'Kai') {
                const who = fresh ? heard.person : 'someone';
                try { getDayLog()?.record('system', `${who} gave Juniper some advice: ${clean(rule).slice(0, 160)} (only Kai's advice becomes a rule).`); } catch { }
                return `Only Kai can teach you lasting rules, and the last message was from ${who}, not Kai. You can still try the advice if you like it.`;
            }
            let said = '';
            try { said = getPeople().load('Kai').log.filter(l => l.who === 'them').at(-1)?.text || ''; } catch { }
            const r = rules.add(rule, { said, via: heard.via });
            if (r.ok && /^Saved/.test(r.text)) console.log(`[juniper] learned a rule from Kai: ${clean(rule).slice(0, 120)}`);
            return r.text;
        }
    }, {
        name: '!rules',
        description: 'See the rules Kai taught you.',
        perform: async function () { return getRules()?.listText() || 'Kai has not taught you any rules yet.'; }
    }];
}
