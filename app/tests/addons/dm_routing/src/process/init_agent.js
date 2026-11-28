import { Agent } from '../agent/agent.js';
import { History } from '../agent/history.js';
import { Prompter } from '../models/prompter.js';
const agent = new Agent('Junie_Lantern');
agent.history = new History(agent);
agent.prompter = new Prompter({ conversing: 'x Conversation Begin:' });
// Self-prompter that is paused (as at bedtime) - the case Kai hit.
agent.self_prompter = { state: process.env.SP || 'paused', isActive() { return this.state === 'active'; }, isPaused() { return this.state === 'paused'; },
    shouldInterrupt() { return false; }, handleUserPromptedCmd() {}, prompt: 'live' };
agent.actions = { currentActionLabel: '' };
agent.bot = {};
agent.startEvents();
setTimeout(() => process.exit(0), Number(process.env.RUN_MS || 6000));
