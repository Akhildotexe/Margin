// Loaded only by provider-bridge.mjs in a disposable signed-out Node process.
import assert from 'node:assert/strict';

const fixture = 'local-test-only';
globalThis.fetch = async (target, options) => {
  const url = new URL(target);
  assert.equal(url.origin, 'https://api.anthropic.com');
  assert.equal(options.redirect, 'error');
  assert.equal(options.headers['anthropic-version'], '2023-06-01');
  if (options.headers['x-api-key'] !== fixture) return Response.json({ error: { message: 'private diagnostic' } }, { status: 401 });
  if (url.pathname === '/v1/models') {
    assert.equal(options.method, 'GET');
    return Response.json({ data: [{ id: 'claude-example', display_name: 'Claude Test' }] });
  }
  assert.equal(url.pathname, '/v1/messages');
  assert.equal(options.method, 'POST');
  const message = JSON.parse(options.body);
  assert.ok(!options.body.includes(fixture));
  assert.ok(!options.body.includes('do-not-send'));
  assert.equal(message.model, 'claude-example');
  assert.equal(message.stream, true);
  assert.equal(message.tools, undefined);
  assert.equal(message.messages.length, 1);
  const fields = JSON.parse(message.messages[0].content);
  assert.equal(fields.activeFile, 'scores.py');
  if (fields.kind === 'complete') {
    assert.equal(fields.before, 'print(');
    assert.equal(message.max_tokens, 160);
  } else {
    assert.equal(fields.codeWithLineNumbers, '1: score = 20');
    assert.equal(fields.assignment, 'Loops');
    assert.equal(fields.references[0].name, 'instructions');
  }
  const headers = { 'anthropic-ratelimit-requests-limit': '40', 'anthropic-ratelimit-requests-remaining': '20' };
  if (fields.question === 'limited') return Response.json({ error: { message: 'private diagnostic' } }, {status: 429, headers});
  if (fields.question === 'abort') return new Promise((_, reject) => {
    options.signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true });
  });
  const text = fields.kind === 'complete' ? 'score)' : fields.kind === 'chat' ? 'Hello.' : '{"steps":[]}';
  return new Response('data: ' + JSON.stringify({type:'content_block_delta', delta:{type:'text_delta', text}}) + '\n\ndata: {"type":"message_stop"}\n\n', {headers});
};
