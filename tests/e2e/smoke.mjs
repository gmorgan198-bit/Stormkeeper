// Runs every browser suite at once, each in its own process and page. Name suites to run only those.
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';

const all = ['controls', 'water', 'powers', 'mixing', 'ruins', 'fight', 'adventure', 'travel', 'cinder', 'boons', 'shaping', 'conjure'];
const queue = process.argv.length > 2 ? process.argv.slice(2) : [...all];
const runner = fileURLToPath(new URL('./run-suite.mjs', import.meta.url));

async function worker() {
  for (let name = queue.shift(); name; name = queue.shift()) {
    await new Promise((done) => {
      let out = '';
      const p = spawn(process.execPath, [runner, name], { stdio: ['ignore', 'pipe', 'pipe'] });
      p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
      p.on('close', (code) => { console.log(`# ${name}${code ? ' FAILED' : ''}\n${out.trimEnd()}`); if (code) process.exitCode = 1; done(); });
    });
  }
}
await Promise.all(Array.from({ length: Math.max(1, Math.min(6, availableParallelism())) }, worker));
