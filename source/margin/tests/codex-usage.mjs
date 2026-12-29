// A signed-in usage request against a local response fixture. Never consult real user credentials.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { access, mkdtemp, readdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { packagedApp } from './packaged-app.mjs';

const windows = process.platform === 'win32';
const resources = resolve(packagedApp, windows ? 'resources/app/extensions/margin-tutor/resources' : 'Contents/Resources/app/extensions/margin-tutor/resources');
const helper = resolve(resources, windows ? 'Runtime/codex.exe' : 'Runtime/codex');
const { readCodexUsage } = await import(pathToFileURL(resolve(resources, 'Harness/usage.mjs')).href);
await access(helper);
const piHome = await mkdtemp(resolve(tmpdir(), 'margin-pi-usage-'));
for (const key of Object.keys(process.env)) {
  if (!['PATH', 'TMPDIR', 'TEMP', 'TMP', 'SYSTEMROOT', 'WINDIR', 'LANG', 'MARGIN_PROTOCOL_TEST'].includes(key.toUpperCase())) delete process.env[key];
}
if (windows) Object.assign(process.env, { USERPROFILE: piHome, APPDATA: piHome, LOCALAPPDATA: piHome });
Object.assign(process.env, { HOME: piHome, PI_CODING_AGENT_DIR: piHome, PI_OFFLINE: '1' });
globalThis.fetch = async () => { throw new Error('Network access disabled in the usage test'); };
let reads = 0, home, sentAuth = false, status = 200;
const stamp = Math.floor(Date.now() / 1000);
const account = 'fixture-workspace';
const encode = x => Buffer.from(JSON.stringify(x)).toString('base64url');
const accessToken = [encode({ typ: 'JWT', alg: 'RS256' }), encode({
  sub: 'fixture-user', exp: stamp + 7200, iat: stamp, 'https://api.openai.com/profile': { email: 'sample@example.invalid' },
  'https://api.openai.com/auth': { chatgpt_account_id: account, chatgpt_plan_type: 'plus', chatgpt_user_id: 'fixture-user' }
}), 'fixture'].join('.');
const mock = createServer(async (req, res) => {
  if (!req.url.endsWith('/usage')) { res.writeHead(404).end(); return; }
  reads++;
  sentAuth = req.headers.authorization === 'Bearer ' + accessToken && req.headers['chatgpt-account-id'] === account;
  const files = await readdir(home);
  assert.ok(!files.includes('auth.json'), 'external credentials must remain in memory');
  res.writeHead(status, { 'content-type': 'application/json' });
  if (status !== 200) {
    res.end(JSON.stringify({ error: { message: 'private test text. 401 Unauthorized' } }));
    return;
  }
  res.end(JSON.stringify({
    email: 'sample@example.invalid', plan_type: 'plus', account_id: account, user_id: 'fixture-user',
    rate_limit: { allowed: true, limit_reached: false,
      primary_window: { used_percent: 26, limit_window_seconds: 18000, reset_after_seconds: 300, reset_at: stamp + 300 },
      secondary_window: { used_percent: 12, limit_window_seconds: 604800, reset_after_seconds: 900, reset_at: stamp + 900 } },
    credits: { has_credits: false, unlimited: false, balance: null },
  }));
});
mock.listen(0, '127.0.0.1');
await once(mock, 'listening');
try {
  const pi = resolve(resources, 'Harness/node_modules/@earendil-works/pi-coding-agent/dist/core');
  const { ModelRuntime } = await import(pathToFileURL(resolve(pi, 'model-runtime.js')).href);
  const { AuthStorage } = await import(pathToFileURL(resolve(pi, 'auth-storage.js')).href);
  const credentials = AuthStorage.inMemory({
    'openai-codex': { type: 'oauth', access: accessToken, refresh: 'fixture', expires: (stamp + 7200) * 1000, accountId: account }
  });
  const runtime = await ModelRuntime.create({ credentials, modelsPath: null, allowModelNetwork: false });
  assert.ok(runtime.isUsingSubscription('openai-codex'));
  const read = () => readCodexUsage(runtime, AbortSignal.timeout(15000), (_, args, opts) => {
    home = opts.cwd;
    assert.equal(home, opts.env.CODEX_HOME);
    assert.ok(!JSON.stringify({ args, opts }).includes(accessToken));
    const local = 'http://127.0.0.1:' + mock.address().port + '/backend-api';
    const child = spawn(helper, [...args, '-c', 'chatgpt_base_url="' + local + '"'], opts);
    if (process.env.MARGIN_PROTOCOL_TEST) child.stdout.on('data', data => {
      for (const line of data.toString().trim().split('\n')) {
        try { const evt = JSON.parse(line); console.log(evt.id, evt.method ?? Object.keys(evt.result ?? {}), evt.error?.message?.replaceAll(accessToken, 'fixture')?.slice(0,120)); } catch {}
      }
    });
    return child;
  });
  const limits = await read();
  assert.deepEqual(limits.windows, [
    { label: '5h', usedPercent: 26, resetsAt: (stamp + 300) * 1000 },
    { label: 'Weekly', usedPercent: 12, resetsAt: (stamp + 900) * 1000 },
  ]);
  assert.equal(reads, 1);
  assert.ok(sentAuth);
  assert.equal(limits.plan, 'plus');
  assert.ok(!JSON.stringify(limits).includes('sample@'));
  await assert.rejects(access(home));
  for (const code of [401, 429, 503]) {
    status = code;
    await assert.rejects(read(), error => {
      assert.equal(error.issue, code === 401 ? 'expired' : undefined);
      assert.doesNotMatch(error.message, /private|401|127\.0\.0\.1|fixture/);
      return true;
    });
    await assert.rejects(access(home));
  }
  console.log('PASS packaged Pi and Codex → local usage windows, revoked login, throttling, service failure, no saved credential or profile');
} finally {
  mock.closeAllConnections();
  mock.close();
  await rm(piHome, { recursive: true, force: true, maxRetries: 3 });
}
