// Mirrors Mindcraft's Agent.handleMessage loop (src/agent/agent.js) closely enough
// to reproduce how replies are routed, with a scripted "LLM".
const t0 = Date.now();
const COMMAND = /!(\w+)(?:\([^)]*\))?/;
export class Agent {
    constructor(name) { this.name = name; this.game = []; this.shut_up = false; }
    startEvents() {}
    async routeResponse(to, msg) { this.game.push(msg); process.stderr.write(`GAME@${Date.now() - t0}:${msg}\n`); }
    async llm(source, message) {
        await new Promise(r => setTimeout(r, 50));
        if (source === 'Kai (Discord)') {
            if (/hi junie/i.test(message)) return 'Hi Kai! I am fixing the roof. !collectBlocks("oak_log", 10)';
            if (/there/i.test(message)) return 'Yes! Still chopping wood.';
            if (/home/i.test(message)) return '!goToPlace("home")';
        }
        // after a command result, or a self-prompt: narrate + another command
        return 'Got some logs, now crafting planks. !craftRecipe("oak_planks", 4)';
    }
    async handleMessage(source, message, max_responses = null) {
        if (max_responses === null || max_responses === -1) max_responses = Infinity; // settings.max_commands = -1
        const self_prompt = source === 'system' || source === this.name;
        await this.history.add(source, message);
        if (!self_prompt && this.self_prompter.isActive()) max_responses = 1;
        let lastIn = message, used = false;
        for (let i = 0; i < max_responses; i++) {
            if (this.self_prompter.shouldInterrupt(self_prompt)) break;
            const res = await this.llm(i === 0 ? source : 'system', lastIn);
            const m = res.match(COMMAND);
            if (m) {
                await this.history.add(this.name, res);
                if (!self_prompt) this.self_prompter.handleUserPromptedCmd(self_prompt, true);
                const pre = res.substring(0, res.indexOf(m[0])).trim();
                if (pre) this.routeResponse(source, pre);
                await new Promise(r => setTimeout(r, m[1] === 'collectBlocks' ? 3000 : 400)); // the action runs
                used = true;
                lastIn = 'Action output: done';
                await this.history.add('system', lastIn);
                if (i > 20) break;
            } else {
                await this.history.add(this.name, res);
                this.routeResponse(source, res);
                break;
            }
        }
        return used;
    }
}
