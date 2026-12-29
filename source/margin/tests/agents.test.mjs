import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { readAccountLimits, codexLimits, claudeLimits, readCodexUsage } from '../harness/usage.mjs';
import { reportUsage } from '../harness/claude-status.mjs';
import { askClaude, claudeProfile } from '../harness/claude.mjs';
import { resetTime, usageValue } from '../../code-oss/src/vs/workbench/contrib/margin/browser/marginAgentUsage.ts';

const t = 1800000000000;
const second = t / 1000;
const fresh = () => new AbortController().signal;
const tick = n => ({ usedPercent: n, windowDurationMins: 300, resetsAt: second + 90 });

test('Codex uses the actual named bucket once, distinguishes 0% from unknown and preserves reset seconds', () => {
  const main = { planType: 'plus', limitId: 'codex', primary: tick(0), secondary: { ...tick(27), windowDurationMins: 10080 } };
  const limits = codexLimits({ rateLimits: main, rateLimitsByLimitId: { codex: main, additional: { limitName: 'Other', primary: tick(100) } } }, t);
  assert.equal(limits.plan, 'plus');
  assert.deepEqual(limits.windows.map(w => w.label), ['5h', 'Weekly', 'Other · 5h']);
  assert.deepEqual(limits.windows.map(w => w.usedPercent), [0, 27, 100]);
  assert.equal(limits.windows[0].resetsAt, t + 90000);
  assert.equal(limits.updatedAt, t);
  assert.equal(codexLimits({ rateLimits: { primary: tick(null), secondary: tick(-2) } }).windows.length, 0);
  assert.equal(codexLimits({}).windows.length, 0);
});

test('Codex keeps unknown limits unknown, reports blocked usage and ignores credential-like extra fields', () => {
  const value = codexLimits({ rateLimits: { primary: { ...tick(140), resetsAt: null }, spendControlReached: true, accountId: 'not-public', email: 'secret@example.invalid' } });
  assert.equal(value.windows[0].usedPercent, 100);
  assert.equal(value.windows[0].resetsAt, undefined);
  assert.equal(value.blocked, true);
  assert.doesNotMatch(JSON.stringify(value), /not-public|secret@/);
});

test('signed out and cancelled usage do not start a client or request AI work', async () => {
  await assert.rejects(readCodexUsage({ isUsingSubscription: () => false }, fresh()), /Sign in/);
  await assert.rejects(readCodexUsage({ isUsingSubscription: () => true, getAuth: () => ({ auth: { apiKey: 'not-a-subscription' } }) }, fresh()), {
    message: /Reconnect/, issue: 'expired'
  });
  let launched = false;
  await assert.rejects(readAccountLimits({}, AbortSignal.abort(), () => { launched = true; }));
  assert.equal(launched, false);
});

test('API limits parse only complete headers including zero remaining and independent token windows', () => {
  const values = claudeLimits(new Headers({
    'anthropic-ratelimit-requests-limit': '200', 'anthropic-ratelimit-requests-remaining': '0',
    'anthropic-ratelimit-requests-reset': new Date(t + 40000).toISOString(),
    'anthropic-ratelimit-input-tokens-limit': '8000', 'anthropic-ratelimit-input-tokens-remaining': '2000',
    'anthropic-ratelimit-output-tokens-limit': '4000',
    'anthropic-ratelimit-tokens-limit': '100', 'anthropic-ratelimit-tokens-remaining': '-1',
  }), t);
  assert.equal(values.windows.length, 2);
  assert.deepEqual(values.windows.map(w => w.usedPercent), [100, 75]);
  assert.deepEqual(values.windows.map(w => w.label), ['Requests', 'Input tokens']);
  assert.equal(values.windows[0].resetsAt, t + 40000);
  assert.equal(claudeLimits(new Headers()), undefined);
});

test('remaining and used bars complement one another, show small balances and retire after reset', () => {
  const w = { usedPercent: 0.3, resetsAt: t + 90, remaining: 997, limit: 1000 };
  assert.equal(usageValue(w, true, t).text, '<1%');
  assert.equal(usageValue(w, false, t).text, '>99%');
  assert.equal(usageValue(w, true, t).amount, 3);
  assert.equal(usageValue(w, false, t + 90), undefined);
  assert.equal(usageValue({ usedPercent: 100 }, false, t).text, '0%');
  assert.equal(usageValue({ usedPercent: 0 }, false, t).text, '100%');
  assert.equal(usageValue({ usedPercent: NaN }, true, t), undefined);
  assert.equal(resetTime(t + 1, t), '1m');
  assert.equal(resetTime(t + 61 * 60000, t), '1h 1m');
  assert.equal(resetTime(t + 26 * 3600000, t), '1d 2h');
  assert.equal(resetTime(t, t), 'elapsed');
  assert.equal(resetTime(undefined, t), '');
});

test('Claude validation uses only the metadata endpoint, filters the catalog, and sends no prompt', async () => {
  const result = await claudeProfile('sample', fresh(), async (target, options) => {
    assert.equal(target, 'https://api.anthropic.com/v1/models?limit=100');
    assert.equal(options.redirect, 'error'); assert.equal(options.method, 'GET');
    assert.equal(options.body, undefined);
    assert.equal(options.headers['x-api-key'], 'sample');
    return Response.json({ data: [{id:'claude-sonnet-example', display_name:'Sonnet'}, {id:'not-claude'}, {id:'claude-bad/url'}, null] });
  });
  assert.deepEqual(result.models, [{id:'claude-sonnet-example',name:'Sonnet'}]);
  assert.equal(result.limits, undefined);
});

test('Claude streaming preserves UTF-8 across split events, reports limits and omits credentials from messages', async () => {
  const delta = [], records = [];
  const key = 'fixture-key';
  const streamed = new TextEncoder().encode([
    'event: message_start', 'data: {"type":"message_start"}', '',
    ...['Hello ', '👋'].flatMap(text => ['data: ' + JSON.stringify({type:'content_block_delta', delta:{type:'text_delta',text}}), '']),
    'data: {"type":"message_stop"}', '', ''
  ].join('\r\n'));
  const response = await askClaude({ apiKey: key, model: 'claude-sonnet-example', format: 'guidance' }, 'Teach', { question: 'Help' }, fresh(), v => delta.push(v), v => records.push(v), async (target, options) => {
    assert.equal(target, 'https://api.anthropic.com/v1/messages');
    assert.equal(options.method, 'POST');
    assert.equal(options.headers['x-api-key'], key);
    assert.deepEqual(JSON.parse(options.body).messages, [{ role: 'user', content: '{"question":"Help"}' }]);
    assert.ok(!options.body.includes(key));
    return new Response(new ReadableStream({ start(controller) {
      for (const byte of streamed) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    } }), {headers: { 'anthropic-ratelimit-requests-limit':'60','anthropic-ratelimit-requests-remaining':'57' }});
  });
  assert.equal(response, 'Hello 👋');
  assert.equal(delta.length, 2); assert.equal(records[0].windows[0].usedPercent, 5);
});

test('provider errors and partial streams fail safely without revealing diagnostic or authentication text', async () => {
  for (const [status, code] of [[401,'expired'],[403,'access'],[429,'plan'],[503,'network'],[400,'plan'],[404,'model']]) {
    await assert.rejects(claudeProfile('fixture-key', fresh(), async () => Response.json({error:{message:'billing private fixture-key'}}, {status, headers:{'retry-after':'12'}})), error =>
      error.issue === code && !/private|fixture-key/.test(error.message) && (status !== 429 || /12 seconds/.test(error.message)));
  }
  await assert.rejects(askClaude({apiKey:'fixture-key',model:'claude-example'}, 'Teach', {}, fresh(), () => {}, () => {}, async () =>
    new Response('data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"interrupted"}}\n')), /finish/);
});

test('Claude Code status reports only valid usage data and drops elapsed windows and unrelated session information', () => {
  const value = reportUsage({
    transcript_path: 'private', cwd: 'private', session_id: 'private', context_window: { used_percentage: 94 },
    rate_limits: { five_hour: { used_percentage: 12.5, resets_at: second + 300, private: 'private' },
      seven_day: { used_percentage: 80, resets_at: second - 1 }, spend_limit: { used_percentage: 0 },
      unknown: { used_percentage: 8, resets_at: second + 4 } }
  }, t);
  assert.deepEqual(value, [{ period: 'five_hour', used: 12.5, reset: second + 300 }, { period: 'spend_limit', used: 0, reset: undefined }]);
  assert.doesNotMatch(JSON.stringify(value), /private/);
  assert.deepEqual(reportUsage({ rate_limits: { five_hour: { used_percentage: '34' }, seven_day: { used_percentage: 221 } } }), []);
  assert.deepEqual(reportUsage(null), []);
});

test('the Claude status line also runs from a symlinked macOS path', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'margin-status-'));
  try {
    const helper = join(dir, 'status via link.mjs');
    await symlink(resolve('margin/harness/claude-status.mjs'), helper);
    const result = spawnSync(process.execPath, [helper, join(dir, 'not-running.sock')], {
      input: JSON.stringify({ rate_limits: { five_hour: { used_percentage: 18 } }, cwd: 'private' }), encoding: 'utf8', timeout: 2500
    });
    assert.equal(result.status, 0);
    assert.equal(result.stdout.trim(), '5h 82% left');
    assert.equal(result.stderr, '');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('a nested rejected Pi login becomes a reconnect action and a network failure stays retryable', async () => {
  for (const [message, expected] of [['401 invalid_refresh_token private', 'expired'], ['ECONNRESET private', undefined]]) {
    const runtime = {
      isUsingSubscription: () => true,
      getAuth() { throw new Error('provider failure', { cause: new Error(message) }); }
    };
    await assert.rejects(readCodexUsage(runtime, fresh()), error => error.issue === expected && !error.message.includes('private'));
  }
});
