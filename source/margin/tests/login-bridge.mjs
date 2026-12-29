// Exercise the packaged Pi login protocol without launching a browser or using an account.
import assert from 'node:assert/strict';
import { packagedApp } from './packaged-app.mjs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';

const { URI } = createRequire(new URL('../../code-oss/package.json', import.meta.url))('vscode-uri');
const resources = resolve(packagedApp, 'Contents/Resources/app/extensions/margin-tutor/resources');
const folder = await mkdtemp(join(tmpdir(), 'margin-login-'));
const child = spawn(join(resources, 'Runtime/node'), [join(resources, 'Harness/bridge.mjs')], {
  cwd: folder, env: { HOME: folder, PI_CODING_AGENT_DIR: folder, MARGIN_DATA_DIR: folder, PATH: process.env.PATH },
  stdio: ['pipe', 'pipe', 'ignore']
});
const closed = once(child, 'exit');
// First launch on a compressed, read-only disk image can spend time validating the executable.
let timedOut = false;
const timeout = setTimeout(() => { timedOut = true; child.kill(); }, 60_000);
const send = (type, id) => child.stdin.write(JSON.stringify({ id, type }) + '\n');
let count = 0;
let link = false;
let cancelled = false;
try {
  for await (const line of createInterface({ input: child.stdout })) {
    const message = JSON.parse(line);
    if (message.type === 'status') {
      assert.equal(message.subscription, false, 'the test profile must be signed out');
      if (message.id === 'after-cancel') { cancelled = true; break; }
      send('login', 'login-1');
    } else if (message.type === 'auth_event') {
      assert.equal(message.id, 'login-' + (count + 1));
      const url = new URL(message.event.url);
      assert.equal(url.origin + url.pathname, 'https://auth.openai.com/oauth/authorize');
      for (const name of ['client_id', 'redirect_uri', 'state', 'code_challenge']) {
        assert.ok(url.searchParams.has(name), 'missing ' + name);
      }
      // Use the same URI round-trip as the desktop external opener, without launching it.
      const target = new URL(encodeURI(URI.parse(message.event.url, true).toString(true)));
      assert.ok([...url.searchParams].every(([name, value]) => target.searchParams.get(name) === value),
        'the external opener must preserve every authorization parameter');
      link = true;
    } else if (message.type === 'auth_prompt') {
      assert.equal(link, true, 'the user must have a browser link before being asked for a code');
      assert.equal(message.promptType, 'manual_code');
      link = false;
      count++;
      send('cancel_login', message.id);
      if (count === 1) send('login', 'login-2');
      else send('status', 'after-cancel');
    } else if (message.type === 'error') throw Error('The isolated login failed before authorization.');
  }
  assert.equal(timedOut, false, 'login bridge did not finish within one minute');
  assert.equal(cancelled, true, 'the bridge must still respond after cancelling sign-in');
  assert.equal(count, 2, 'two isolated browser login attempts');
  console.log('PASS packaged sign-in starts, supplies an authorization link and manual fallback, cancels and retries without account access');
} finally {
  clearTimeout(timeout);
  child.stdin.end();
  if (child.exitCode === null) child.kill();
  await closed;
  await rm(folder, { recursive: true, force: true, maxRetries: 3 });
}
