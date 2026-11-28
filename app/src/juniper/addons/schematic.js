// Schematic files (.schem from WorldEdit/Sponge, .litematic from Litematica,
// .nbt from structure blocks)
// turned into Juniper's own blueprint format, so the builder can place them
// block by block like any of his designs.
//
// Only the file format is read: the file is parsed as NBT data and nothing in it
// is ever run. Files live in data/schematics/ (Kai or Juniper put them there).
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { normalizeBlueprint, slugify, dims } from './blueprint.js';

const require = createRequire(import.meta.url);
let nbtLib = null;
function nbt() {
    if (nbtLib) return nbtLib;
    try { nbtLib = require('prismarine-nbt'); }
    catch { nbtLib = createRequire(require.resolve('mineflayer'))('prismarine-nbt'); }
    return nbtLib;
}

export const EXTENSIONS = ['.schem', '.litematic', '.nbt'];
export const DEFAULT_LIMITS = { maxSize: 64, maxHeight: 64, maxBlocks: 6000, maxFileBytes: 5_000_000, maxPalette: 600 };

const AIRS = new Set(['air', 'cave_air', 'void_air']);
const SKIP = new Set(['structure_void']); // "leave whatever is there"

// One character per block state: plain characters first, then letters from
// further up in Unicode (each is still a single character in a row string).
function* symbols() {
    const plain = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789#@%&*+=-~^!?<>()[]{}/|:;,_$';
    for (const c of plain) yield c;
    for (let cp = 0x00C0; cp < 0xD7FF; cp++) {
        const c = String.fromCharCode(cp);
        if (/\s/.test(c)) continue;
        yield c;
    }
}

const strip = name => String(name || '').replace(/^minecraft:/, '');

// "minecraft:oak_stairs[facing=north,half=bottom]" or {Name, Properties}
function stateText(name, props) {
    const n = strip(name);
    const p = props && Object.keys(props).length
        ? '[' + Object.entries(props).map(([k, v]) => `${k}=${v}`).join(',') + ']' : '';
    return n + p;
}

function plain(tag) {
    // prismarine-nbt gives {type, value}; simplify() drops the types
    return nbt().simplify(tag);
}

function readVarints(bytes, count) {
    const out = new Array(count);
    let i = 0, pos = 0;
    while (i < count) {
        let value = 0, shift = 0, b;
        do {
            if (pos >= bytes.length) throw new Error('the block data ends too early');
            b = bytes[pos++] & 0xff;
            value |= (b & 0x7f) << shift;
            shift += 7;
            if (shift > 35) throw new Error('the block data is broken');
        } while (b & 0x80);
        out[i++] = value;
    }
    return out;
}

// Grid: {w, h, l, at(x,y,z) -> state text or null, palette}
function parseSponge(root) {
    const s = root.Schematic && typeof root.Schematic === 'object' && !root.Width ? root.Schematic : root;
    const w = s.Width, h = s.Height, l = s.Length;
    if (![w, h, l].every(n => Number.isInteger(n) && n > 0)) throw new Error('the schematic has no size');
    const blocks = s.Blocks && typeof s.Blocks === 'object' ? s.Blocks : null; // version 3
    const paletteMap = blocks ? blocks.Palette : s.Palette;
    let data = blocks ? blocks.Data : s.BlockData;
    if (!paletteMap || !data) throw new Error('the schematic has no blocks');
    const palette = [];
    for (const [text, idx] of Object.entries(paletteMap)) palette[idx] = text;
    const ids = readVarints(Uint8Array.from(data, b => b & 0xff), w * h * l);
    return { w, h, l, palette, at: (x, y, z) => palette[ids[x + z * w + y * w * l]] ?? null };
}

// Vanilla structure block files: {size:[x,y,z], palette:[{Name,Properties}], blocks:[{pos:[x,y,z], state}]}
function parseStructure(root, limits) {
    const size = root.size;
    if (!Array.isArray(size) || size.length !== 3 || !size.every(n => Number.isInteger(n) && n > 0)) throw new Error('the structure file has no size');
    const [w, h, l] = size;
    if (w * h * l > limits.maxSize * limits.maxSize * limits.maxHeight * 4) throw new Error('the structure is far too big');
    const pal = Array.isArray(root.palette) ? root.palette : Array.isArray(root.palettes) ? root.palettes[0] : null;
    if (!Array.isArray(pal) || !Array.isArray(root.blocks)) throw new Error('the structure file has no blocks');
    const palette = pal.map(e => stateText(e.Name, e.Properties));
    const cells = new Map();
    for (const b of root.blocks) {
        const p = b.pos;
        if (!Array.isArray(p) || p.length !== 3) continue;
        const [x, y, z] = p;
        if (x < 0 || y < 0 || z < 0 || x >= w || y >= h || z >= l) continue;
        cells.set(x + z * w + y * w * l, b.state);
    }
    // blocks not listed are left as they are, like structure voids
    return { w, h, l, palette, at: (x, y, z) => { const i = cells.get(x + z * w + y * w * l); return i == null ? 'structure_void' : (palette[i] ?? null); } };
}

function toBigInt(v) {
    if (typeof v === 'bigint') return v;
    if (Array.isArray(v)) return (BigInt(v[0]) << 32n) | (BigInt(v[1]) & 0xffffffffn); // [high, low]
    return BigInt(v);
}

function parseLitematic(root, limits) {
    const regions = root.Regions && typeof root.Regions === 'object' ? Object.values(root.Regions) : [];
    if (!regions.length) throw new Error('the litematic has no regions');
    const parts = [];
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const r of regions) {
        const sz = r.Size || {}, ps = r.Position || {};
        const sx = Math.abs(sz.x), sy = Math.abs(sz.y), sz_ = Math.abs(sz.z);
        if (![sx, sy, sz_].every(n => Number.isInteger(n) && n > 0)) continue;
        if (sx * sy * sz_ > limits.maxSize * limits.maxSize * limits.maxHeight * 4) throw new Error('a region in it is far too big');
        const ox = ps.x + (sz.x < 0 ? sz.x + 1 : 0), oy = ps.y + (sz.y < 0 ? sz.y + 1 : 0), oz = ps.z + (sz.z < 0 ? sz.z + 1 : 0);
        const palette = (r.BlockStatePalette || []).map(e => stateText(e.Name, e.Properties));
        const bits = BigInt(Math.max(2, Math.ceil(Math.log2(Math.max(palette.length, 1)))));
        const longs = (r.BlockStates || []).map(toBigInt).map(v => BigInt.asUintN(64, v));
        const mask = (1n << bits) - 1n;
        const get = i => {
            const start = BigInt(i) * bits;
            const li = Number(start >> 6n), off = start & 63n;
            let v = (longs[li] ?? 0n) >> off;
            if (off + bits > 64n) v |= (longs[li + 1] ?? 0n) << (64n - off);
            return Number(v & mask);
        };
        parts.push({ ox, oy, oz, sx, sy, sz: sz_, palette, get });
        minX = Math.min(minX, ox); minY = Math.min(minY, oy); minZ = Math.min(minZ, oz);
        maxX = Math.max(maxX, ox + sx - 1); maxY = Math.max(maxY, oy + sy - 1); maxZ = Math.max(maxZ, oz + sz_ - 1);
    }
    if (!parts.length) throw new Error('the litematic has no blocks');
    const w = maxX - minX + 1, h = maxY - minY + 1, l = maxZ - minZ + 1;
    return {
        w, h, l,
        at(x, y, z) {
            const ax = x + minX, ay = y + minY, az = z + minZ;
            for (const p of parts) {
                const rx = ax - p.ox, ry = ay - p.oy, rz = az - p.oz;
                if (rx < 0 || ry < 0 || rz < 0 || rx >= p.sx || ry >= p.sy || rz >= p.sz) continue;
                return p.palette[p.get(ry * p.sx * p.sz + rz * p.sx + rx)] ?? null;
            }
            return null;
        }
    };
}

// Parse a schematic file's bytes into a blueprint. Never runs anything from the file.
export async function schematicToBlueprint(buffer, fileName, registry, limits = {}) {
    const lim = { ...DEFAULT_LIMITS, ...limits };
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw new Error('the file is empty');
    if (buffer.length > lim.maxFileBytes) throw new Error(`the file is bigger than ${Math.round(lim.maxFileBytes / 1e6)} MB`);
    const ext = path.extname(fileName).toLowerCase();
    if (!EXTENSIONS.includes(ext)) throw new Error('only .schem, .litematic and .nbt files can be used');
    let raw = buffer;
    if (raw[0] === 0x1f && raw[1] === 0x8b) raw = gunzipSync(raw, { maxOutputLength: 64_000_000 });
    const { parsed } = await nbt().parse(raw, 'big');
    const root = plain(parsed);
    const grid = ext === '.litematic' ? parseLitematic(root, lim) : ext === '.nbt' ? parseStructure(root, lim) : parseSponge(root);

    // Trim empty edges, then check the size.
    let x0 = grid.w, y0 = grid.h, z0 = grid.l, x1 = -1, y1 = -1, z1 = -1;
    for (let y = 0; y < grid.h; y++) for (let z = 0; z < grid.l; z++) for (let x = 0; x < grid.w; x++) {
        const s = grid.at(x, y, z);
        if (!s) continue;
        const n = s.split('[')[0];
        if (AIRS.has(strip(n)) || SKIP.has(strip(n))) continue;
        x0 = Math.min(x0, x); y0 = Math.min(y0, y); z0 = Math.min(z0, z);
        x1 = Math.max(x1, x); y1 = Math.max(y1, y); z1 = Math.max(z1, z);
    }
    if (x1 < 0) throw new Error('the schematic has no blocks in it');
    const W = x1 - x0 + 1, H = y1 - y0 + 1, L = z1 - z0 + 1;
    if (W > lim.maxSize || L > lim.maxSize || H > lim.maxHeight)
        throw new Error(`it is ${W} x ${L} and ${H} tall, bigger than ${lim.maxSize} x ${lim.maxSize} and ${lim.maxHeight} tall`);

    const sym = symbols();
    const bySymbol = {}, byState = new Map();
    const layers = [];
    let count = 0;
    for (let y = y0; y <= y1; y++) {
        const rows = [];
        for (let z = z0; z <= z1; z++) {
            let row = '';
            for (let x = x0; x <= x1; x++) {
                const s = grid.at(x, y, z);
                const n = s ? strip(s.split('[')[0]) : 'air';
                if (!s || AIRS.has(n)) { row += '.'; continue; }
                if (SKIP.has(n)) { row += ' '; continue; }
                let c = byState.get(s);
                if (!c) {
                    if (byState.size >= lim.maxPalette) throw new Error(`it uses more than ${lim.maxPalette} different blocks`);
                    c = sym.next().value;
                    byState.set(s, c);
                    bySymbol[c] = strip(s);
                }
                row += c;
                count++;
            }
            rows.push(row);
        }
        layers.push(rows);
    }
    if (count > lim.maxBlocks) throw new Error(`it has ${count} blocks, more than ${lim.maxBlocks}`);

    const base = path.basename(fileName, ext);
    const niceName = base.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 50) || 'schematic';
    const { blueprint, problems } = normalizeBlueprint({
        id: 'schem-' + slugify(base),
        name: niceName,
        description: `Built from the schematic file ${path.basename(fileName)}.`,
        palette: bySymbol,
        layers
    }, registry, { maxSize: lim.maxSize, maxHeight: lim.maxHeight });
    blueprint.source = { type: 'schematic', file: path.basename(fileName) };
    blueprint.created = new Date().toISOString();
    blueprint.request = niceName;
    return { blueprint, problems, size: dims(blueprint), blocks: count };
}

export function schematicDir(dataDir) {
    const dir = path.join(dataDir, 'schematics');
    mkdirSync(dir, { recursive: true });
    return dir;
}

export function listSchematics(dir) {
    if (!existsSync(dir)) return [];
    return readdirSync(dir).filter(f => EXTENSIONS.includes(path.extname(f).toLowerCase()))
        .map(f => ({ file: f, bytes: statSync(path.join(dir, f)).size })).sort((a, b) => a.file.localeCompare(b.file));
}

// Find a file by a loose name ("lighthouse" finds "Lighthouse_v2.schem").
export function findSchematic(dir, text) {
    const want = slugify(String(text || '').replace(/\.(schem|litematic|nbt)$/i, ''));
    const all = listSchematics(dir);
    return all.find(s => slugify(path.basename(s.file, path.extname(s.file))) === want)
        || (want.length >= 3 ? all.find(s => slugify(s.file).includes(want)) : null) || null;
}

export async function importSchematic(dir, text, registry, store, limits) {
    const hit = findSchematic(dir, text);
    if (!hit) return { error: `There is no schematic called "${text}". Use !schematics to see the files.` };
    const file = path.join(dir, hit.file);
    // Same file already turned into a blueprint: reuse it.
    const existing = store.list().find(b => b.source?.type === 'schematic' && b.source.file === hit.file && b.source.bytes === hit.bytes);
    if (existing) return { blueprint: existing, problems: [], reused: true };
    const result = await schematicToBlueprint(readFileSync(file), hit.file, registry, limits);
    result.blueprint.source.bytes = hit.bytes;
    result.blueprint.replaces = true; // a newer copy of the same file replaces the old blueprint
    const saved = store.save(result.blueprint);
    delete saved.replaces;
    return { ...result, blueprint: saved };
}
