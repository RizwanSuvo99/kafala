// Guard for the :4101 web server in playwright.config.mjs: fails clearly when backend/dist/main.js is missing or
// older than any file under backend/src, instead of silently starting a stale build.
// Run with cwd backend/ (as the web server command does).
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

function newest(dir) {
  let max = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    max = Math.max(max, e.isDirectory() ? newest(p) : statSync(p).mtimeMs);
  }
  return max;
}

let built;
try { built = statSync('dist/main.js').mtimeMs; } catch { built = 0; }
if (built < newest('src')) {
  console.error('backend/dist is missing or older than backend/src. Run `npm --prefix backend run build`, or let the :4100 web server build it first.');
  process.exit(1);
}
