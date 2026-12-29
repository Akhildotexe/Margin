// Synthetic identifiers only. The fixture log records routing decisions and no message text or keys.
import { createInterface } from 'node:readline';
import { appendFileSync } from 'node:fs';
const send = data => process.stdout.write(JSON.stringify(data) + '\n');
const now = () => Date.now();
const start = () => send({ id: 'startup', type: 'status', subscription: true, models: [{ id: 'gpt-5.6-sol', name: 'ChatGPT' }] });
let pulls = 0, expireOnRefresh = false;
start();
createInterface({ input: process.stdin }).on('line', line => {
  const req = JSON.parse(line);
  const { id, type, model, agent = 'chatgpt' } = req;
  const ok = req.apiKey === 'fixture-claude-key';
  const foreign = (req.history ?? []).some(m => m.text.includes(agent === 'claude' ? 'GPT-only' : 'Claude-only'));
  appendFileSync(process.env.MARGIN_FIXTURE_LOG, JSON.stringify({
    type, agent, model, kind: req.kind, automatic: req.automatic, foreign, passedKey: !!req.apiKey
  }) + '\n');
  if (type === 'codex_usage') {
    if (expireOnRefresh) return send({ id, type: 'error', issue: 'expired', message: 'Sign in again to view ChatGPT usage.' });
    if (++pulls === 2) return send({ id, type: 'error', message: 'ChatGPT usage is unavailable. Try refreshing or check your plan online.' });
    return send({ id, type: 'profile', profile: { limits: { plan: 'plus', updatedAt: now(), windows: [
      { label: '5h', usedPercent: 24, resetsAt: now() + 10799980 },
      { label: 'Weekly', usedPercent: 42, resetsAt: now() + 429240000 },
    ] } } });
  }
  if (type === 'claude_models') {
    return ok ? send({ id, type: 'profile', profile: { models: [{ id: 'claude-sonnet-example', name: 'Claude Sonnet' }, { id: 'claude-haiku-example', name: 'Claude Haiku' }] } })
      : send({ id, type: 'error', issue: 'expired', message: 'Claude couldn’t verify that API key. Check it and reconnect.' });
  }
  if (type !== 'prompt') return;
  if (agent === 'claude') {
    if (!ok) return send({ id, type: 'error', issue: 'expired', message: 'Claude needs a new key.' });
    send({ id, type: 'limits', limits: { updatedAt: now(), windows: [
      { label: 'Requests', usedPercent: 10, remaining: 45, limit: 50, resetsAt: now() + 60000 },
      { label: 'Tokens', usedPercent: 38, remaining: 6200, limit: 10000, resetsAt: now() + 120000 }
    ] } });
    if (req.question === 'limit') return send({ id, type: 'error', issue: 'plan', message: 'Claude reached an API limit. Try again in 30 seconds.' });
    if (req.question === 'slow') return setTimeout(() => send({ id, type: 'done', text: 'Claude-only late reply' }), 1300);
    send({ id, type: 'delta', text: 'Add every score' });
    return send({ id, type: 'done', text: 'Add every score, then divide by the number of scores.' });
  }
  if (req.question === 'check usage') expireOnRefresh = true;
  send({ id, type: 'done', text: 'Divide the total by the length of the array.' });
});
