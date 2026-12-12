'use strict';
// Restrict discovery to source tests. Trainer scratch directories may contain
// other checkouts or generated JavaScript and must never run as release tests.
const fs = require('node:fs');
const {spawnSync} = require('node:child_process');
process.chdir(require('node:path').join(__dirname,'..'));
const files = fs.readdirSync('test').filter(f => /\.test\.[cm]?js$/.test(f)).sort();
if (!files.length) throw Error('Missing tests');
const child = spawnSync(process.execPath, ['--test', ...process.argv.slice(2),
  'scripts/test-cloudflare-state.cjs', ...files.map(f => 'test/' + f)], {stdio:'inherit'});
if (child.error) throw child.error;
process.exitCode = child.status ?? 1;
