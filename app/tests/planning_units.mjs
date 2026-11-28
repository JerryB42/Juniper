// The planning brain: his own decisions use Sonnet within its share of the
// day's budget; anyone waiting on an answer gets the fast chat brain.
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync } from 'node:fs';

process.env.JUNIPER_DATA = mkdtempSync(path.join(os.tmpdir(), 'juniper-plan-'));
delete process.env.JUNIPER_DAILY_BUDGET; delete process.env.JUNIPER_PLANNING_BUDGET;
const spend = await import('../src/juniper/spend.js');
const { Prompter } = await import('../src/models/prompter.js');

assert.equal(spend.dailyBudget(), 6);
assert.equal(spend.planningBudget(), 4.5);
process.env.JUNIPER_PLANNING_BUDGET = '9'; assert.equal(spend.planningBudget(), 4.5, 'never more than the day minus $1.50');
process.env.JUNIPER_DAILY_BUDGET = '3'; assert.equal(spend.planningBudget(), 1.5);
delete process.env.JUNIPER_DAILY_BUDGET; delete process.env.JUNIPER_PLANNING_BUDGET;
console.log('ok - $6 a day, up to $4.50 of it for planning');

const chat = { name: 'chat' }, plan = { name: 'plan' };
const p = { chat_model: chat, planning_model: plan, last_plan_time: 0 };
const pick = urgent => Prompter.prototype.pickConvoModel.call(p, urgent);
assert.equal(pick(true), chat, 'someone waiting: fast brain');
assert.equal(pick(false), plan, 'his own decision: planning brain');
assert.equal(pick(false), chat, 'not again within 40 s');
p.last_plan_time = Date.now() - 41_000;
assert.equal(pick(false), plan);
console.log('ok - decisions use the planning brain, chat stays fast, not too often');

// past its share, plans fall back to the everyday brain
p.last_plan_time = 0;
spend.record('claude-sonnet-5-5', { output_tokens: 460_000 }, 'planning'); // $4.60
assert.ok(spend.spentOn('planning') > 4.5);
assert.equal(spend.spentOn('chat'), 0);
assert.equal(pick(false), chat);
console.log('ok - past $4.50 of planning, the rest of the day uses Haiku');

const noPlan = { chat_model: chat, planning_model: null, last_plan_time: 0 };
assert.equal(Prompter.prototype.pickConvoModel.call(noPlan, false), chat);
console.log('PLANNING TESTS OK');
