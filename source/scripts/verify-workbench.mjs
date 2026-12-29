import { accessSync, constants, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

// Validate the compiler's integrity manifest. Never rewrite expected hashes to
// accommodate a bad copy: a mismatch must stop packaging or installation.
const windows = process.platform === 'win32';
const root = join(process.argv[2], windows ? 'resources/app' : 'Contents/Resources/app');
const product = JSON.parse(readFileSync(join(root, 'product.json'), 'utf8'));
assert.ok(Object.keys(product.checksums || {}).length >= 10, 'Missing upstream integrity manifest');
for (const [file, expected] of Object.entries(product.checksums)) {
  const actual = createHash('sha256').update(readFileSync(join(root, 'out', file))).digest('base64').replace(/=+$/, '');
  assert.equal(actual, expected, `Packaged workbench integrity mismatch: ${file}`);
}
console.log(`Verified ${Object.keys(product.checksums).length} workbench integrity hashes.`);

// Margin's tutor is assembled after the Code-OSS build. Its entry point,
// assets and bundled clients are outside the upstream integrity manifest.
const tutor = join(root, 'extensions/margin-tutor');
const manifest = JSON.parse(readFileSync(join(tutor, 'package.json'), 'utf8'));
assert.equal(manifest.main, './dist/extension.js', 'Missing Tutor entry point');
const assets = windows ? '../../../Margo' : 'resources';
const files = [
  manifest.main, 'media/tutor.html', 'media/tutor.css', 'media/tutor.js',
  ...['bridge.mjs', 'prompts.cjs', 'usage.mjs', 'claude-status.mjs',
    'node_modules/@earendil-works/pi-coding-agent/dist/index.js'].map(file => join(assets, 'Harness', file))
];
for (const file of files) {
  const info = statSync(join(tutor, file));
  assert.ok(info.isFile() && info.size > 0, `Missing or empty Tutor resource: ${file}`);
}
for (const client of windows ? ['node.exe', 'codex.exe', 'MarginDesktop.exe'] : ['node', 'codex', 'MarginSignIn']) {
  const path = join(tutor, assets, 'Runtime', client);
  assert.ok(statSync(path).isFile(), `Missing bundled client: ${client}`);
  accessSync(path, constants.X_OK);
}
console.log('Verified Tutor entry point, assets, provider modules and executable clients.');
