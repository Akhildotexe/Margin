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
  send({ id: 'bad', type: 'claude_models', apiKey: 'invalid-example' });
  assert.equal((await receive('error','bad')).issue, 'expired');
  send({ id: 'models', type: 'claude_models', apiKey });
  assert.equal((await receive('profile','models')).profile.models[0].id, 'claude-example');
  const request = { type:'prompt', agent:'claude', apiKey, model:'claude-example', assignment:'Loops', filename:'scores.py',
    code:'score = 20', references:[{name:'instructions', text:'Learn'}], extra:'do-not-send', language:'python' };
  for (const [kind, format, output] of [['chat', undefined, 'Hello.'],['guide','guidance','{"steps":[]}'],['complete','complete','score)']]) {
    send({ ...request, id:kind, kind, format, before:'print(' });
    assert.equal((await receive('limits', kind)).limits.windows[0].usedPercent, 50);
    assert.equal((await receive('delta', kind)).text, output);
    assert.equal((await receive('done', kind)).text, output);
  }
  send({ ...request, id:'limit', question:'limited' });
  await receive('limits', 'limit');
  assert.equal((await receive('error', 'limit')).issue, 'plan');
  send({ ...request, id:'delayed', question:'abort' });
  send({ id: 'stop', type:'abort', target:'delayed' });
  await receive('aborted','stop');
  await receive('error','delayed');
  send({id:'status',type:'status'});
  assert.equal((await receive('status','status')).subscription, false);
  console.log('PASS packaged Claude validation, chat, guidance, inline suggestions, rate limits and abort with no ChatGPT login or external HTTP');
} finally {
  clearTimeout(timeout);
  child.stdin.end();
  child.kill();
  await closed;
  await rm(home, { recursive: true, force: true, maxRetries: 2 });
}
