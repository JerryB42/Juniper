export class History {
    constructor(agent) { this.name = agent.name; this.turns = []; this.memory = ''; }
    async add(name, content) { this.turns.push({ role: name === this.name ? 'assistant' : 'user', content }); }
}
