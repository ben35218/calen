// The API shares a 512 MB Render server with other apps, so libraries that only
// rare paths use (manual PDF import, the admin support inbox, booking-email
// import, passkey ceremonies) must load on first use, not at server start.
// pdf-parse alone drags in pdfjs and the @napi-rs/canvas native binary.
const { test } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const LAZY = ['pdf-parse', '@napi-rs/canvas', 'imapflow', 'mailparser', '@simplewebauthn/server'];

test('loading the Express app does not load the rarely-used heavy libraries', () => {
  const probe = `
    require('./src/app');
    const files = Object.keys(require.cache);
    const loaded = ${JSON.stringify(LAZY)}.filter((p) => files.some((f) => f.includes('/node_modules/' + p + '/')));
    process.stdout.write('LOADED=' + JSON.stringify(loaded) + '\\n');
    process.exit(0);
  `;
  const out = execFileSync(process.execPath, ['-e', probe], {
    cwd: path.join(__dirname, '..', '..'),
    encoding: 'utf8',
    env: { ...process.env, NODE_ENV: 'test' },
  });
  const line = out.split('\n').find((l) => l.startsWith('LOADED='));
  assert.ok(line, `probe printed no result:\n${out}`);
  assert.deepStrictEqual(JSON.parse(line.slice(7)), []);
});
