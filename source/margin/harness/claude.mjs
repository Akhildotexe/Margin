import { claudeLimits } from './usage.mjs';

const base = 'https://api.anthropic.com/v1/';
const messages = {
  expired: 'Claude couldn’t verify that API key. Check it and reconnect.',
  plan: 'Claude reached a limit. Check your API usage and billing, then try again.',
  access: 'Your Claude API key can’t access this model. Check its workspace permissions.',
  model: 'Claude couldn’t use this model. Refresh your models and choose another one.',
  context: 'Claude couldn’t read this much at once. Try a shorter question or smaller file.',
  network: 'Couldn’t reach Claude. Check your connection and try again.',
  other: 'Claude couldn’t finish this reply. Please try again.',
};

export function claudeError(code, retry) {
  const seconds = Number(retry);
  const delay = Number.isFinite(seconds) && seconds > 0 && seconds <= 86400 ? ' Try again in ' + Math.ceil(seconds) + ' seconds.' : '';
  return Object.assign(new Error(code === 'plan' && delay ? 'Claude reached an API limit.' + delay : messages[code]), { issue: code });
}

async function request(path, key, signal, body, limits, transport) {
  if (!key || typeof key !== 'string' || /\s/.test(key)) throw claudeError('expired');
  let response;
  try {
    response = await transport(base + path, {
      method: body ? 'POST' : 'GET', redirect: 'error', signal,
      headers: { 'anthropic-version': '2023-06-01', 'x-api-key': key, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch { throw claudeError('network'); }
  const usage = claudeLimits(response.headers);
  if (usage) limits(usage);
  if (!response.ok) {
    const status = response.status;
    // Never relay raw response bodies, headers, authorization data or SDK exceptions to a webview.
    let reason;
    if (status === 400) {
      const detail = await response.json().catch(() => undefined);
      const message = detail?.error?.message;
      reason = /credit|billing|payment/i.test(message) ? 'plan' : /token|context|too long/i.test(message) ? 'context' : 'other';
    } else { await response.body?.cancel().catch(() => {}); }
    throw claudeError(reason || (status === 401 ? 'expired' : status === 403 ? 'access' : status === 429 || status === 402 ? 'plan'
      : status === 404 ? 'model' : status === 413 ? 'context' : status >= 500 ? 'network' : 'other'), response.headers.get('retry-after'));
  }
  return response;
}

export async function claudeProfile(key, signal, transport = fetch) {
  let limits;
  const response = await request('models?limit=100', key, signal, undefined, value => { limits = value; }, transport);
  const data = (await response.json().catch(() => undefined))?.data;
  const models = Array.isArray(data) ? data.filter(x => typeof x?.id === 'string' && /^claude-[a-z0-9-]{1,96}$/.test(x.id)).map(x =>
    ({ id: x.id, name: typeof x.display_name === 'string' ? x.display_name.slice(0, 90) : x.id })) : [];
  if (!models.length) throw claudeError('model');
  return { models, limits };
}

export async function askClaude({ apiKey, model, format }, prompt, context, signal, onDelta, onLimits, transport = fetch) {
  if (typeof model !== 'string' || !/^claude-[a-z0-9-]{1,96}$/.test(model)) throw claudeError('model');
  const response = await request('messages', apiKey, signal, {
    model, max_tokens: format === 'complete' ? 160 : 4096, stream: true, system: prompt,
    messages: [{ role: 'user', content: JSON.stringify(context) }],
  }, onLimits, transport);
  if (!response.body) throw claudeError('network');
  let pending = '', full = '', done = false;
  const decoder = new TextDecoder();
  try {
    for await (const chunk of response.body) {
      pending += decoder.decode(chunk, { stream: true });
      const lines = pending.split('\n');
      pending = lines.pop();
      if (pending.length > 1_000_000) throw claudeError('other');
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const event = JSON.parse(line.slice(5));
        if (event.type === 'error') throw claudeError(event.error?.type === 'rate_limit_error' ? 'plan' : 'other');
        if (event.type === 'content_block_delta' && event.delta?.type === 'text_delta' && typeof event.delta.text === 'string') {
          full += event.delta.text;
          onDelta(event.delta.text);
        }
        if (event.type === 'message_stop') done = true;
      }
    }
  } catch (error) { throw error?.issue ? error : claudeError('network'); }
  if (!done || !full.trim()) throw claudeError('other');
  return full;
}
