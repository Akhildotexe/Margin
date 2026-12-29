// Exercise the exact packaged harness and Pi runtime, with the external HTTP boundary replaced.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import assert from 'node:assert/strict';
import { packagedApp } from './packaged-app.mjs';

const resources = resolve(packagedApp, 'Contents/Resources/app/extensions/margin-tutor/resources');
const home = await mkdtemp(join(tmpdir(), 'margin-provider-'));
const child = spawn(join(resources, 'Runtime/node'), [
  '--import', new URL('./anthropic-fixture.mjs', import.meta.url).href, join(resources, 'Harness/bridge.mjs')
], { cwd: home, env: { HOME: home, PI_CODING_AGENT_DIR: home, MARGIN_DATA_DIR: home, PATH: '/usr/bin:/bin' }, stdio: ['pipe','pipe','ignore'] });
const timeout = setTimeout(() => child.kill(), 30000);
const closed = once(child, 'exit');
const apiKey = 'local-test-only';
const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
const send = request => child.stdin.write(JSON.stringify(request) + '\n');
async function receive(type, id) {
  const { value, done } = await lines.next();
  assert.ok(!done, 'bridge closed prematurely');
  assert.doesNotMatch(value, /private diagnostic|local-test-only|do-not-send/);
  const event = JSON.parse(value);
  assert.equal(event.id, id); assert.equal(event.type, type);
  return event;
}

try {
  assert.equal((await receive('status','startup')).subscription, false);
  send({ id: 'usage', type: 'codex_usage' });
  assert.match((await receive('error','usage')).message, /unavailable/);
  for (const request of [
    { id: 'models', type: 'claude_models', apiKey },
    { id: 'legacy', type: 'prompt', agent: 'claude' },
    { id: 'key', type: 'prompt', apiKey },
  ]) {
    send(request);
    assert.match((await receive('error', request.id)).message, /Unsupported tutor provider/);
  }
  send({id:'status',type:'status'});
  assert.equal((await receive('status','status')).subscription, false);
  console.log('PASS packaged harness rejects API keys and retired providers without sending prompts');
} finally {
  clearTimeout(timeout);
  child.stdin.end();
  child.kill();
  await closed;
  await rm(home, { recursive: true, force: true, maxRetries: 2 });
}
