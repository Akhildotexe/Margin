import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const product = JSON.parse(readFileSync('product.json', 'utf8'));
assert.equal(product.applicationName, 'margin');
assert.equal(product.enableTelemetry, false);
assert.equal(product.win32AppUserModelId, 'Margin.Workbench');
// Remove upstream extension telemetry identifiers before the bundler generates integrity hashes.
for (const name of readdirSync('extensions')) {
  const file = join('extensions', name, 'package.json');
  if (!existsSync(file)) continue;
  const text = readFileSync(file, 'utf8');
  const filtered = text.replace(/("aiKey"\s*:\s*)"[^"]+"/g, '$1""');
  if (filtered !== text) writeFileSync(file, filtered);
}
