// Where Juniper keeps things that must survive an update.
// The release folder is replaced on every update; the data folder never is.
import path from 'path';
import { mkdirSync } from 'fs';

export const DATA_DIR = path.resolve(process.env.JUNIPER_DATA || process.cwd());

export function dataPath(...parts) {
    const p = path.join(DATA_DIR, ...parts);
    mkdirSync(path.dirname(p), { recursive: true });
    return p;
}
