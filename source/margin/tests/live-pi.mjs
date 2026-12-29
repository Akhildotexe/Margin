import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { resolve } from 'node:path';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { parseGuidance, anchorStep } from '../../code-oss/extensions/margin-tutor/src/guidance.ts';
const child = spawn(process.execPath, [resolve(process.env.MARGIN_TEST_BRIDGE || 'margin/harness/bridge.mjs')], { env: { ...process.env, MARGIN_DATA_DIR: resolve('artifacts/pi-test-state') }, stdio: ['pipe', 'pipe', 'pipe'] });
const pending = new Map();
let statusResolve;
const status = new Promise(resolve => statusResolve = resolve);
const timeout = setTimeout(() => { child.kill(); console.error('Live Pi test timed out'); process.exitCode = 1; }, 150000);
child.stderr.on('data', () => {});
createInterface({ input: child.stdout }).on('line', line => {
  const event = JSON.parse(line);
  if (event.type === 'status') statusResolve(event);
  if (event.type === 'done') pending.get(event.id)?.resolve(event.text);
  if (event.type === 'error') pending.get(event.id)?.reject(new Error(event.message));
});
function request(payload) { const id = String(pending.size); return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); child.stdin.write(JSON.stringify({ id, type: 'prompt', model: 'gpt-6-astra', effort: 'medium', format: 'guidance', ...payload }) + '\n'); }); }
try {
  const connection = await status; assert.equal(connection.subscription, true);
  const code = await readFile('margin/samples/main.ts', 'utf8');
  const context = { assignment: 'Calculate the average score with a for…of loop. Help me learn by editing the code myself.', language: 'typescript', filename: 'main.ts', code, documentVersion: 1 };
  const initial = parseGuidance(await request({ ...context, kind: 'review' }));
  assert.ok(initial.steps.length > 0); const first = anchorStep(initial.steps[0], code); assert.ok(first); assert.equal(first.target, 'code');
  const corrected = code.replace('console.log(score);', 'total += score;');
  const checked = parseGuidance(await request({ ...context, kind: 'check', code: corrected, documentVersion: 2, previousCode: code, previousStep: first }));
  assert.equal(checked.completed, true);
  await mkdir('artifacts', { recursive: true });
  await writeFile('artifacts/margin-live-pi.json', JSON.stringify({ subscriptionConnected: true, initial, checked }, null, 2));
  console.log(JSON.stringify({ connected: true, review: initial.title, step: first.title, groundedLine: first.line, correctedStepAccepted: checked.completed }, null, 2));
} finally { clearTimeout(timeout); child.stdin.end(); child.kill(); }
