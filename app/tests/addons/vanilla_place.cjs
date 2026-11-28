// A test-only stand-in for vanilla Minecraft's block placement rules, put on
// top of flying-squid (whose own rules are much simpler). It covers the blocks
// the blueprint builder orients: stairs, slabs, logs, doors, trapdoors, torches,
// lanterns, ladders, chests/furnaces. It follows the decompiled 1.21 logic as
// closely as practical, but it is our model of the rules, not the real server.
const Vec3 = require('/home/user/work/squid/node_modules/vec3').Vec3
const DIRS = [new Vec3(0, -1, 0), new Vec3(0, 1, 0), new Vec3(0, 0, -1), new Vec3(0, 0, 1), new Vec3(-1, 0, 0), new Vec3(1, 0, 0)]
const NAMES = ['down', 'up', 'north', 'south', 'west', 'east']
const OPP = { down: 'up', up: 'down', north: 'south', south: 'north', west: 'east', east: 'west' }
const VEC = Object.fromEntries(NAMES.map((n, i) => [n, DIRS[i]]))
const REPLACEABLE = new Set(['air', 'cave_air', 'short_grass', 'tall_grass', 'fern', 'snow', 'dead_bush', 'water'])

function install (serv, opts = {}) {
  const reg = serv.registry
  serv.on('newPlayer', player => {
    player._client.removeAllListeners('block_place')
    player._client.on('block_place', async (pkt) => { try { await place(player, pkt) } catch (e) { console.log('PLACE ERR', e) } })
  })
  const get = (world, p) => world.getBlock(p)
  const props = b => { try { return b.getProperties() } catch { return {} } }
  async function place (player, { direction, location, cursorX, cursorY, cursorZ, sequence }) {
    const dbg = (...a) => { if (process.env.VP_DEBUG) console.log('[vp]', ...a) }
    dbg('pkt', JSON.stringify({ direction, location, cursorY, held: player.inventory.slots[36 + player.heldItemSlot]?.name, slot: player.heldItemSlot }))
    const ack = () => { try { player._client.write('acknowledge_player_digging', { sequenceId: sequence }) } catch {} }
    const world = player.world
    const refPos = new Vec3(location.x, location.y, location.z)
    const ref = await get(world, refPos)
    if (player.gameMode >= 2 || direction < 0 || direction > 5) return ack()
    // Right-click opens and closes wooden doors, trapdoors and gates (vanilla).
    if (/(_door|_trapdoor|_fence_gate)$/.test(ref.name) && !/^iron_/.test(ref.name)) {
      const b = reg.blocksByName[ref.name]
      const toggle = async (p, blk) => {
        const pr = props(blk); pr.open = pr.open === true || pr.open === 'true' ? 'false' : 'true'
        for (const k of Object.keys(pr)) pr[k] = String(pr[k])
        await player.setBlock(p, b.minStateId + serv.setBlockDataProperties(b.defaultState - b.minStateId, b.states, pr))
      }
      await toggle(refPos, ref)
      if (/_door$/.test(ref.name) && !/trapdoor/.test(ref.name)) {
        const other = refPos.offset(0, props(ref).half === 'lower' ? 1 : -1, 0)
        const ob = await get(world, other)
        if (ob.name === ref.name) await toggle(other, ob)
      }
      return ack()
    }
    // flying-squid doesn't follow inventory moves (equip), so the test tells us
    // what the client holds and we take it from wherever it is on the server.
    let heldSlot = 36 + player.heldItemSlot
    let held = player.inventory.slots[heldSlot]
    const want = opts.heldName?.()
    if (want && held?.name !== want) {
      heldSlot = player.inventory.slots.findIndex((it, i) => i >= 9 && it?.name === want)
      held = heldSlot >= 0 ? player.inventory.slots[heldSlot] : null
    }
    if (!held) return ack()
    const face = NAMES[direction]
    // look direction from the yaw/pitch the server knows (bytes, 1/256 turn)
    const yawDeg = ((player.yaw * 360 / 256) % 360 + 360) % 360
    const pitchDeg = player.pitch * 360 / 256
    const horiz = ['south', 'west', 'north', 'east'][Math.floor(yawDeg / 90 + 0.5) & 3]
    const vert = pitchDeg < 0 ? 'up' : 'down'
    const nearest = Math.abs(pitchDeg) > 45 ? [vert, horiz] : [horiz, vert]
    for (const d of ['north', 'south', 'east', 'west']) if (!nearest.includes(d)) nearest.push(d)
    if (!nearest.includes(OPP[vert])) nearest.push(OPP[vert])

    let itemName = held.name
    let pos = REPLACEABLE.has(ref.name) ? refPos : refPos.plus(VEC[face])
    const here = await get(world, pos)
    let state = null
    // slab on slab -> double
    if (/_slab$/.test(itemName) && ref.name === itemName) {
      const t = props(ref).type
      if ((t === 'bottom' && face === 'up') || (t === 'top' && face === 'down')) { pos = refPos; state = { name: itemName, p: { type: 'double' } } }
    }
    if (!state && !REPLACEABLE.has(here.name)) return ack()
    const feet = player.position.floored()
    const half = face === 'down' ? 'top' : face === 'up' ? 'bottom' : (cursorY > 0.5 ? 'top' : 'bottom')
    const solid = async p => { const b = await get(world, p); return b.boundingBox === 'block' }
    if (!state) {
      const n = itemName
      if (/_stairs$/.test(n)) state = { name: n, p: { facing: horiz, half } }
      else if (/_slab$/.test(n)) state = { name: n, p: { type: half } }
      else if (/_door$/.test(n) && !/trapdoor/.test(n)) {
        if (!(await solid(pos.offset(0, -1, 0)))) return ack()
        state = { name: n, p: { facing: horiz, half: 'lower' }, upper: { facing: horiz, half: 'upper' } }
      } else if (/_trapdoor$/.test(n)) {
        state = ['up', 'down'].includes(face) ? { name: n, p: { facing: OPP[horiz], half } } : { name: n, p: { facing: face, half: cursorY > 0.5 ? 'top' : 'bottom' } }
      } else if (/(_log|_wood|_stem|_hyphae|^basalt|_pillar|^hay_block|^bone_block)$/.test(n) || /^stripped_/.test(n)) {
        state = { name: n, p: { axis: ['up', 'down'].includes(face) ? 'y' : ['north', 'south'].includes(face) ? 'z' : 'x' } }
      } else if (/^(torch|soul_torch)$/.test(n)) {
        const wall = n === 'torch' ? 'wall_torch' : 'soul_wall_torch'
        for (const d of nearest) {
          if (d === 'up') continue
          if (d === 'down') { if (await solid(pos.offset(0, -1, 0))) { state = { name: n, p: {} }; break } continue }
          if (await solid(pos.plus(VEC[d]))) { state = { name: wall, p: { facing: OPP[d] } }; break }
        }
        if (!state) return ack()
      } else if (/lantern$/.test(n)) {
        for (const d of nearest) {
          if (d === 'up' && await solid(pos.offset(0, 1, 0))) { state = { name: n, p: { hanging: 'true' } }; break }
          if (d === 'down' && await solid(pos.offset(0, -1, 0))) { state = { name: n, p: { hanging: 'false' } }; break }
        }
        if (!state) return ack()
      } else if (n === 'ladder') {
        if (!['up', 'down'].includes(face) && await solid(refPos)) state = { name: n, p: { facing: face } }
        else {
          for (const d of nearest) if (!['up', 'down'].includes(d) && await solid(pos.plus(VEC[d]))) { state = { name: n, p: { facing: OPP[d] } }; break }
        }
        if (!state) return ack()
      } else if (/(^|_)chest$|furnace$|^smoker$|^carved_pumpkin$|^jack_o_lantern$|_glazed_terracotta$|^lectern$/.test(n)) {
        state = { name: n, p: { facing: OPP[horiz] } }
      } else if (reg.blocksByName[n]) state = { name: n, p: {} }
      else return ack()
    }
    const block = reg.blocksByName[state.name]
    if (!block) return ack()
    const bb = block.boundingBox
    if (bb === 'block' && !state.p.type && pos.equals(feet)) return ack()
    if (bb === 'block' && pos.equals(feet.offset(0, 1, 0))) return ack()
    const setState = async (p, values) => {
      const data = serv.setBlockDataProperties(block.defaultState - block.minStateId, block.states, values)
      await player.setBlock(p, block.minStateId + data)
    }
    await setState(pos, state.p)
    if (state.upper) await setState(pos.offset(0, 1, 0), state.upper)
    if (player.gameMode === 0) {
      held.count--
      player.inventory.updateSlot(heldSlot, held.count === 0 ? null : held)
    }
    ack()
  }
}
module.exports = { install }
