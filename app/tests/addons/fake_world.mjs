// A small fake world and bot shared by the later add-on tests (villages, the
// End, home life, redstone, late game).
import { createRequire } from 'node:module';
import vec3 from 'vec3';

export const { Vec3 } = vec3;
export const mcData = createRequire(import.meta.url)('minecraft-data')('1.21.6');

export function fake({ dim = 'minecraft:overworld', inv = [], at = new Vec3(0, 64, 0), blocks = {}, ground = 'grass_block', groundY = 63, crafts = {} } = {}) {
    const map = new Map(Object.entries(blocks));
    const props = new Map();
    const nameAt = p => map.get(`${Math.floor(p.x)},${Math.floor(p.y)},${Math.floor(p.z)}`) ?? (Math.floor(p.y) <= groundY ? ground : 'air');
    const blockAt = p => {
        if (!p) return null;
        const pos = new Vec3(Math.floor(p.x), Math.floor(p.y), Math.floor(p.z));
        const k = `${pos.x},${pos.y},${pos.z}`;
        return { name: nameAt(pos), position: pos, getProperties: () => props.get(k) || {} };
    };
    const events = [];
    const bot = {
        registry: mcData, game: { dimension: dim }, health: 20, food: 20, experience: { level: 0, points: 0 },
        entity: { position: at.clone(), yaw: 0 }, entities: {}, heldItem: null,
        inventory: { list: inv.map(i => ({ type: mcData.itemsByName[i.name]?.id, ...i })), items() { return this.list.filter(i => i.count > 0); }, emptySlotCount: () => 20, slots: [] },
        blockAt,
        findBlock({ matching, maxDistance = 64 }) { return this.findBlocks({ matching, maxDistance, count: 1 }).map(blockAt)[0] || null; },
        findBlocks({ matching, maxDistance = 64, count = 1 }) {
            const out = [];
            for (const k of map.keys()) {
                const [x, y, z] = k.split(',').map(Number);
                const b = blockAt(new Vec3(x, y, z));
                if (matching(b) && b.position.distanceTo(this.entity.position) <= maxDistance) out.push(b.position);
            }
            return out.sort((a, b) => a.distanceTo(this.entity.position) - b.distanceTo(this.entity.position)).slice(0, count);
        },
        equip: async (it, where) => { if (where === 'hand') bot.heldItem = it; events.push(['equip', it?.name, where]); },
        lookAt: async () => { },
        activateItem: () => { events.push(['use', bot.heldItem?.name]); },
        deactivateItem: () => { },
        activateBlock: async b => { events.push(['click', b?.name]); },
        activateEntity: async e => { events.push(['entity', e?.name]); },
        useOn: async e => { events.push(['useOn', e?.name]); },
        attack: e => { events.push(['hit', e?.name]); },
        chat: m => events.push(['chat', m]),
        pathfinder: { goto: async goal => { bot.entity.position = new Vec3(goal.x ?? bot.entity.position.x, goal.y ?? bot.entity.position.y, goal.z ?? bot.entity.position.z); }, stop() { }, setGoal() { } },
        pvp: { target: null, attack(e) { this.target = e; }, stop() { this.target = null; } },
        clearControlStates() { }, setControlState() { },
    };
    const add = (name, c = 1) => { const it = bot.inventory.list.find(i => i.name === name); if (it) it.count += c; else bot.inventory.list.push({ name, count: c, type: mcData.itemsByName[name]?.id }); };
    const take = (name, c = 1) => { const it = bot.inventory.list.find(i => i.name === name); if (!it || it.count < c) return false; it.count -= c; return true; };
    const count = name => bot.inventory.list.filter(i => i.name === name).reduce((a, i) => a + i.count, 0);
    const skills = {
        goToPosition: async (_b, x, y, z) => { bot.entity.position = new Vec3(x, y, z); return true; },
        pickupNearbyItems: async () => { },
        breakBlockAt: async (_b, x, y, z) => { const k = `${x},${y},${z}`; const nm = map.get(k); map.set(k, 'air'); if (nm && nm !== 'air') add(nm); return true; },
        placeBlock: async (_b, name, x, y, z) => { if (!take(name)) return false; map.set(`${x},${y},${z}`, name); return true; },
        craftRecipe: async (_b, name, num = 1) => {
            const r = crafts[name];
            if (!r) return false;
            for (const [k, v] of Object.entries(r.uses || {})) if (count(k) < v * num) return false;
            for (const [k, v] of Object.entries(r.uses || {})) take(k, v * num);
            add(name, (r.makes || 1) * num);
            return true;
        },
        attackEntity: async (_b, e) => { events.push(['hit', e?.name]); return true; },
        smeltItem: async () => false,
        activateNearestBlock: async (_b, name) => { events.push(['click', name]); return true; },
    };
    const mob = (id, name, pos, meta = {}) => {
        const keys = mcData.entitiesByName[name]?.metadataKeys || [];
        const metadata = [];
        for (const [k, v] of Object.entries(meta)) metadata[keys.indexOf(k)] = v;
        const e = { id, name, position: pos, metadata, health: 20, type: 'mob' };
        bot.entities[id] = e;
        return e;
    };
    return { bot, skills, map, props, add, take, count, mob, events, agent: { bot } };
}
