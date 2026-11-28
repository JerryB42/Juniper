// Shows the minecraft-protocol checksum drifts from the server's after 20 signed messages.
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
const require = createRequire(import.meta.url);
const { computeChatChecksum } = require('minecraft-protocol/src/datatypes/checksums');
const { correctChecksum, seenInServerOrder } = await import(process.argv[2]);
class Ring extends Array { capacity = 20; offset = 0; pending = 0;
  push(e) { if (!e) return false; this[this.offset] = { pending: true, signature: e }; this.offset = (this.offset + 1) % this.capacity; this.pending++; return true; } }
const r = new Ring(); let firstDiff = null;
for (let n = 1; n <= 40; n++) {
  r.push(crypto.randomBytes(256));
  const a = computeChatChecksum(r), b = correctChecksum(r);
  if (a !== b && firstDiff === null) firstDiff = n;
}
console.log('first message count where minecraft-protocol disagrees with the server order:', firstDiff, 'window size', seenInServerOrder(r).length);
