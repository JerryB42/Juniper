import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { logoutAgent } from '../mindcraft/mindserver.js';

const init_agent_path = fileURLToPath(new URL('./init_agent.js', import.meta.url));

export class AgentProcess {
    constructor(name, port) {
        this.name = name;
        this.port = port;
    }

    start(load_memory=false, init_message=null, count_id=0) {
        this.count_id = count_id;
        this.running = true;

        let args = [`--max-old-space-size=${process.env.JUNIPER_AGENT_HEAP_MB || 768}`, init_agent_path, this.name];
        args.push('-n', this.name);
        args.push('-c', count_id);
        if (load_memory)
            args.push('-l', load_memory);
        if (init_message)
            args.push('-m', init_message);
        args.push('-p', this.port);

        const agentProcess = spawn(process.execPath, args, {
            stdio: 'inherit',
            stderr: 'inherit',
        });
        
        const started_at = Date.now();
        agentProcess.on('exit', (code, signal) => {
            console.log(`Agent process exited with code ${code} and signal ${signal}`);
            this.running = false;
            logoutAgent(this.name);
            if (this.stopping || signal === 'SIGINT') return;

            // Juniper never gives up: restart with a growing wait (5s, 10s, 20s ... 5 min).
            // A run that lasted over 10 minutes counts as healthy and resets the wait.
            if (Date.now() - started_at > 10 * 60_000) this.failures = 0;
            this.failures = (this.failures || 0) + 1;
            const wait = Math.min(5_000 * 2 ** (this.failures - 1), 5 * 60_000);
            console.log(`Restarting agent in ${Math.round(wait / 1000)}s (attempt ${this.failures})...`);
            this.restartTimer = setTimeout(() => {
                this.restartTimer = null;
                this.start(true, 'You were restarted after a crash or disconnect. Carry on with what you were doing.', count_id);
            }, wait);
        });
    
        agentProcess.on('error', (err) => {
            console.error('Agent process error:', err);
        });

        this.process = agentProcess;
    }

    stop() {
        if (this.restartTimer) { clearTimeout(this.restartTimer); this.restartTimer = null; }
        if (!this.running) return;
        this.stopping = true;
        this.process.once('exit', () => { this.stopping = false; });
        this.process.kill('SIGINT');
    }

    forceRestart() {
        if (this.running && this.process && !this.process.killed) {
            console.log(`Agent process for ${this.name} is still running. Attempting to force restart.`);
            
            const restartTimeout = setTimeout(() => {
                console.warn(`Agent ${this.name} did not stop in time. It might be stuck.`);
            }, 5000); // 5 seconds to exit

            this.process.once('exit', () => {
                 clearTimeout(restartTimeout);
                 console.log(`Stopped hanging agent ${this.name}. Now restarting.`);
                 this.start(true, 'Agent process restarted.', this.count_id);
            });
            this.stop(); // sends SIGINT
        } else {
             this.start(true, 'Agent process restarted.', this.count_id);
        }
    }
}