import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { createInterface } from 'node:readline';

const clamp = n => Math.max(0, Math.min(100, n));
const timestamp = n => Number.isFinite(n) && n > 0 && n < 8.64e15 ? n : undefined;

function duration(n, fallback) {
  if (!Number.isInteger(n) || n <= 0) return fallback;
  if (n === 10080) return 'Weekly';
  if (n === 1440) return 'Daily';
  if (n % 1440 === 0) return n / 1440 + ' days';
  if (n % 60 === 0) return n / 60 + 'h';
  return n + ' min';
}

// Retain only display fields. Empty windows must stay unknown even on a paid plan.
export function codexLimits(data, now = Date.now()) {
  const buckets = data?.rateLimitsByLimitId;
  const main = buckets?.codex ?? data?.rateLimits;
  const windows = [];
  const add = (snapshot, prefix = '') => {
    for (const [key, label] of [['primary', 'Session'], ['secondary', 'Extended']]) {
      const value = snapshot?.[key];
      if (!Number.isFinite(value?.usedPercent) || value.usedPercent < 0) continue;
      windows.push({ label: prefix + duration(value.windowDurationMins, label), usedPercent: clamp(value.usedPercent),
        resetsAt: timestamp(Number.isFinite(value.resetsAt) ? value.resetsAt * 1000 : 0) });
    }
  };
  add(main);
  for (const [key, snapshot] of Object.entries(buckets ?? {})) {
    if (key === 'codex' || key === main?.limitId || snapshot === main || !snapshot) continue;
    add(snapshot, String(snapshot.limitName || key).slice(0, 48) + ' · ');
  }
  const plan = typeof main?.planType === 'string' && main.planType !== 'unknown' ? main.planType.replaceAll('_', ' ').slice(0, 30) : undefined;
  const credits = main?.credits?.hasCredits && /^\d+(\.\d+)?$/.test(main.credits.balance) ? main.credits.balance : undefined;
  return { plan, windows, credits, blocked: main?.spendControlReached === true || !!main?.rateLimitReachedType, updatedAt: now };
}

export function claudeLimits(headers, now = Date.now()) {
  const windows = [];
  for (const [type, label] of [['requests', 'Requests'], ['tokens', 'Tokens'], ['input-tokens', 'Input tokens'], ['output-tokens', 'Output tokens']]) {
    const field = part => headers.get('anthropic-ratelimit-' + type + '-' + part);
    const limit = Number(field('limit'));
    const left = field('remaining');
    if (!Number.isFinite(limit) || limit <= 0 || !left?.trim() || !Number.isFinite(+left) || +left < 0) continue;
    const remaining = Math.min(limit, +left);
    windows.push({ label, remaining, limit, usedPercent: clamp(100 * (limit - remaining) / limit), resetsAt: timestamp(Date.parse(field('reset') || '')) });
  }
  return windows.length ? { windows, updatedAt: now } : undefined;
}

// Pi can wrap a provider failure in a ModelsError. Distinguish a rejected
// login from a transient network problem without forwarding provider messages.
export function expiredLogin(error) {
  for (let cause = error, i = 0; cause && i < 5; cause = cause.cause, i++) {
    if (cause.status === 401 || /invalid_refresh_token|invalid_grant|refresh_token_reused|token_expired|\b401\b|unauthorized|authentication (?:required|failed)/i.test(String(cause.message || cause.code || ''))) return true;
  }
  return false;
}

// Use the subscription already selected in Pi. The helper has no access to a user's
// Codex home, projects, shell environment or terminal. No model turn is started.
export async function readCodexUsage(runtime, signal, launch) {
  if (!runtime.isUsingSubscription('openai-codex')) throw new Error('Sign in to view ChatGPT usage.');
  let accessToken;
  try { accessToken = (await runtime.getAuth('openai-codex', { signal }))?.auth?.apiKey; }
  catch (error) {
    if (expiredLogin(error)) throw Object.assign(new Error('Sign in again to view ChatGPT usage.'), { issue: 'expired' });
    throw new Error('ChatGPT usage is unavailable. Try again shortly.');
  }
  let account;
  try { account = JSON.parse(Buffer.from(accessToken.split('.')[1], 'base64url').toString())?.['https://api.openai.com/auth']?.chatgpt_account_id; } catch { /* Not a subscription. */ }
  if (typeof account !== 'string' || !account) throw Object.assign(new Error('Reconnect ChatGPT to check usage.'), { issue: 'expired' });
  return readAccountLimits({ accessToken, chatgptAccountId: account }, signal, launch);
}

// The optional process factory is used by the local loopback integration test only.
export async function readAccountLimits(credentials, signal, launch = spawn) {
  const home = await mkdtemp(join(tmpdir(), 'margin-limits-'));
  try {
    signal.throwIfAborted();
    return await new Promise((resolveResult, reject) => {
      const windows = process.platform === 'win32';
      const root = process.env.SystemRoot || 'C:\\Windows';
      const env = { CODEX_HOME: home, HOME: home, RUST_LOG: 'off', ...(windows ? {
        USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, TEMP: home, TMP: home, SystemRoot: root,
        PATH: join(root, 'System32')
      } : { PATH: '/usr/bin:/bin' }) };
      const child = launch(resolve(import.meta.dirname, windows ? '../Runtime/codex.exe' : '../Runtime/codex'), [
        'app-server', '--listen', 'stdio://', '-c', 'analytics.enabled=false', '-c', 'check_for_update_on_startup=false',
        '-c', 'cli_auth_credentials_store="file"'
      ], { cwd: home, env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
      const reader = createInterface({ input: child.stdout, crlfDelay: Infinity });
      let result, finished = false, expired = false;
      const finish = value => {
        if (finished) return;
        finished = true;
        result = value;
        child.stdin.end();
        child.kill('SIGKILL');
      };
      const fail = () => finish(undefined);
      const timer = setTimeout(fail, 14000);
      signal.addEventListener('abort', fail, { once: true });
      child.once('error', fail);
      child.stdin.on('error', fail);
      child.stdout.on('error', fail);
      child.once('close', () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', fail);
        reader.close();
        if (result && !signal.aborted) resolveResult(result);
        else if (expired && !signal.aborted) reject(Object.assign(new Error('Sign in again to view ChatGPT usage.'), { issue: 'expired' }));
        else reject(new Error('ChatGPT usage is unavailable. Try refreshing or check your plan online.'));
      });
      let expected = 1;
      const send = (method, id, params) => child.stdin.write(JSON.stringify({ method, id, params }) + '\n');
      reader.on('line', line => {
        if (finished || line.length > 1_000_000) return;
        let response;
        try { response = JSON.parse(line); } catch { return; }
        if (response?.method && response.id != null) { fail(); return; }
        if (response?.id !== expected || response.method) return;
        if (response.error || !response.result) {
          // A still-valid local token can be revoked upstream. Only classify the
          // HTTP status from the limits request, never the response body or ID.
          const statusLine = String(response.error?.message ?? '').split(/[;\r\n]/, 1)[0];
          expired = expected === 3 && (response.error?.code === 401 || /(?:^|\bfailed:\s*)401(?:\s+unauthorized)?\s*$/i.test(statusLine));
          fail(); return;
        }
        if (expected === 1) {
          send('initialized');
          send('account/login/start', ++expected, { type: 'chatgptAuthTokens', ...credentials });
        } else if (expected === 2) {
          send('account/rateLimits/read', ++expected);
        } else {
          try { finish(codexLimits(response.result)); } catch { fail(); }
        }
      });
      send('initialize', 1, { clientInfo: { name: 'margin', title: 'Margin', version: '3.5.0' }, capabilities: { experimentalApi: true } });
    });
  } finally {
    await rm(home, { recursive: true, force: true, maxRetries: 2 });
  }
}
