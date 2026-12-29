// Deterministic responses for the disposable development extension in typing-workbench.mjs only.
import { createInterface } from 'node:readline';
import { appendFileSync } from 'node:fs';
const send = data => process.stdout.write(JSON.stringify(data) + '\n');
const edit = {
  title: 'Add each score to the total', target: 'code', line: 8, endLine: 8, quote: 'console.log(score);',
  action: 'Replace the log inside the loop with the addition below.',
  explanation: 'The total grows by one score on each pass through the loop.',
  check: 'edit', code: 'total += score;'
};
const run = {
  title: 'Check the average', target: 'terminal', line: 0, endLine: 0, quote: '',
  action: 'Run the program and look for an average of 84.', explanation: 'A run lets you check the calculation.',
  check: 'run', code: ''
};
const connected = id => send({ id, type: 'status', subscription: true, models: [{ id: 'gpt-5.6-sol', name: 'Test fixture' }] });
let testLimit = false;
connected('startup');
createInterface({ input: process.stdin }).on('line', line => {
  const request = JSON.parse(line);
  const { id, type, kind, automatic, editedLine } = request;
  appendFileSync(process.env.MARGIN_FIXTURE_LOG, JSON.stringify({ type, kind, automatic, editedLine }) + '\n');
  // Simulate responses only. Never open a browser, read credentials or log submitted codes.
  if (type === 'login') {
    const params = new URLSearchParams({ client_id: 'fixture', response_type: 'code', state: 'fixture',
      code_challenge_method: 'S256', code_challenge: 'fixture', redirect_uri: 'http://localhost:1455/auth/callback' });
    send({ id, type: 'auth_event', event: { url: 'https://auth.openai.com/oauth/authorize?' + params } });
    return send({ id, type: 'auth_prompt', promptType: 'manual_code' });
  }
  if (type === 'cancel_login') return setTimeout(() => connected(id), 150);
  if (type === 'auth_response') {
    if (request.value !== 'example-success') return send({ id, type: 'error', message: 'simulated-private-error' });
    testLimit = true;
    send({ id, type: 'login_complete' });
    return connected(id);
  }
  if (type !== 'prompt') return;
  if (testLimit && kind === 'review' && !automatic) {
    testLimit = false;
    return send({ id, type: 'error', message: '429 usage limit reached simulated-private-error' });
  }
  if (kind === 'guide') send({ id, type: 'done', text: JSON.stringify({ title: 'Average scores', steps: [edit, run] }) });
  else if (kind === 'chat') send({ id, type: 'done', text: 'Divide the sum by the number of scores.' });
  else if (kind === 'check') {
    // Deliver even after abort to test the stale-reply guard.
    const completed = request.code.includes('total += score;');
    setTimeout(() => send({ id, type: 'done', text: JSON.stringify({ completed, reason: 'The total now accumulates the scores.', steps: [] }) }), 650);
  } else if (kind === 'review' && automatic) {
    const source = request.code.split(/\r?\n/)[editedLine - 1];
    const steps = source === 'const rounded =' && request.assignment ? [{
      ...edit, line: editedLine, endLine: editedLine, quote: source, title: 'Round the average',
      action: 'Pass average to Math.round.', explanation: 'Rounding produces the nearest integer.',
      code: 'const rounded = Math.round(average);'
    }] : [];
    send({ id, type: 'done', text: JSON.stringify({ steps }) });
  } else if (kind === 'review') send({ id, type: 'error', message: 'OAuth refresh failed (401): invalid_refresh_token' });
  else send({ id, type: 'done', text: '' });
});
