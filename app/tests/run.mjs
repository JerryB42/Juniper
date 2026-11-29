// Runs Juniper's self-tests. Run: npm test   (add --e2e for the full fake-server test)
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const addons = path.join(app, 'src/juniper/addons');
const suites = [
    ['Juniper units', ['tests/units.mjs']],
    ['add-on units', ['tests/addons/units.mjs', addons]],
    ['blueprint units', ['tests/addons/blueprint_units.mjs', addons]],
    ['build ideas, schematics, chat memory', ['tests/addons/round3_units.mjs']],
    ['skill library, failures, map, long road, build review', ['tests/addons/learning_units.mjs']],
    ['rules from Kai, scaffold cleanup, signs', ['tests/addons/teach_units.mjs']],
    ['stay never lasts forever', ['tests/addons/stay_test.mjs']],
    ['follow never loops and never lasts forever', ['tests/addons/follow_test.mjs']],
    ['building: a spot first, then one build, no loose blocks', ['tests/addons/build_plan_test.mjs']],
    ['he sees what is around him, and stone near home no longer blinds him', ['tests/addons/senses_test.mjs']],
    ['he keeps busy and gets himself unstuck', ['tests/addons/busy_stuck_test.mjs']],
    ['trips and farming', ['tests/addons/trips_farm_units.mjs']],
    ['animals, pets, horses and fishing', ['tests/addons/animals_units.mjs']],
    ['schematic downloads', ['tests/addons/download_units.mjs']],
    ['enchanting, brewing and the Nether', ['tests/addons/magic_nether_units.mjs']],
    ['mining and combat', ['tests/addons/mining_combat_units.mjs']],
    ['fortresses, netherite and trial chambers', ['tests/addons/fortress_trials_units.mjs']],
    ['villages, librarians, golems and raids', ['tests/addons/villages_units.mjs']],
    ['the End and the dragon', ['tests/addons/end_units.mjs']],
    ['books, music, maps, brushing and honey', ['tests/addons/home_life_units.mjs']],
    ['redstone, rails and the Nether shortcut', ['tests/addons/redstone_units.mjs']],
    ['the Wither, beacons and late game', ['tests/addons/late_game_units.mjs']],
    ['juniper report', ['tests/report_units.mjs']],
    ['planning brain and budget', ['tests/planning_units.mjs']],
    ['practice world runs', ['tests/practice_units.mjs']],
    ['AMP auto-start, juniper status and juniper reset', ['tests/ops_units.mjs']],
    ['Discord service', ['../discord/test.mjs']],
];
if (process.argv.includes('--e2e')) suites.push(['join a fake server and chat', ['tests/e2e_spawn.mjs']]);

let failed = 0;
for (const [name, args] of suites) {
    console.log(`\n=== ${name}`);
    const r = spawnSync(process.execPath, args, { cwd: app, stdio: 'inherit', timeout: 10 * 60_000 });
    if (r.status !== 0) { failed++; console.log(`!!! ${name} FAILED`); }
}
console.log(failed ? `\n${failed} suite(s) failed` : '\nAll suites passed');
process.exit(failed ? 1 : 0);
