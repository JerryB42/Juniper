// Saved blueprints and build records, under bots/<name>/blueprints/.
//   <id>.json        a blueprint (see blueprint.js)
//   builds.json      where each build stands: in progress or finished
//   builds.md        an easy-to-read list of finished builds
import path from 'node:path';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, appendFileSync, renameSync } from 'node:fs';
import { slugify } from './blueprint.js';

export class BlueprintStore {
    constructor(botDir) {
        this.dir = path.join(botDir, 'blueprints');
        mkdirSync(this.dir, { recursive: true });
        this.buildsFile = path.join(this.dir, 'builds.json');
    }

    file(id) { return path.join(this.dir, `${slugify(id)}.json`); }

    list() {
        const out = [];
        for (const f of readdirSync(this.dir)) {
            if (!f.endsWith('.json') || f === 'builds.json') continue;
            try {
                const bp = JSON.parse(readFileSync(path.join(this.dir, f), 'utf8'));
                if (bp && Array.isArray(bp.layers)) out.push(bp);
            } catch { /* skip a broken file */ }
        }
        return out.sort((a, b) => String(b.created || '').localeCompare(String(a.created || '')));
    }

    load(id) {
        const f = this.file(id);
        if (!existsSync(f)) return null;
        try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; }
    }

    // Find a saved blueprint by its name or id (exact first, then close).
    find(text) {
        const want = slugify(text);
        const all = this.list();
        return all.find(b => b.id === want) ||
            all.find(b => slugify(b.name) === want) ||
            (want.length >= 4 ? all.find(b => b.id.startsWith(want) || want.startsWith(b.id)) : null) ||
            null;
    }

    save(bp) {
        let id = slugify(bp.id || bp.name);
        // Don't overwrite a different design that happens to share the name.
        const old = this.load(id);
        if (old && old.created && bp.created && old.created !== bp.created && !bp.replaces) {
            let n = 2;
            while (this.load(`${id}-${n}`)) n++;
            id = `${id}-${n}`;
        }
        bp.id = id;
        const tmp = this.file(id) + '.tmp';
        writeFileSync(tmp, JSON.stringify(bp, null, 1));
        renameSync(tmp, this.file(id));
        return bp;
    }

    builds() {
        try { return JSON.parse(readFileSync(this.buildsFile, 'utf8')); } catch { return {}; }
    }

    saveBuild(id, record) {
        const all = this.builds();
        all[id] = { ...(all[id] || {}), ...record, updated: new Date().toISOString() };
        writeFileSync(this.buildsFile, JSON.stringify(all, null, 1));
        return all[id];
    }

    noteFinished(bp, record) {
        const md = path.join(this.dir, 'builds.md');
        if (!existsSync(md)) writeFileSync(md, "# Juniper's builds\n");
        const o = record.origin;
        appendFileSync(md, `\n- ${new Date().toISOString().slice(0, 10)}: **${bp.name}** at ${o.x}, ${o.y}, ${o.z} ` +
            `(${record.placed || 0} blocks placed${record.wrong ? `, ${record.wrong} not right yet` : ''}). ${bp.description || ''}\n`);
    }
}
