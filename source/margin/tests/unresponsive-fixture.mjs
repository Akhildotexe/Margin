// Only installed inside the test's disposable development extension.
// First start never reports ready. Second start stalls before prompting for login.
// Third start responds normally. No network, browser, credentials or user profile.
import { appendFileSync, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
const log = process.env.MARGIN_FIXTURE_LOG;
appendFileSync(log, 'started\n');
const generation = readFileSync(log, 'utf8').trim().split('\n').length;
const send = event => process.stdout.write(JSON.stringify(event) + '\n');
if (generation > 1) send({ id: 'startup', type: 'status', subscription: false });
createInterface({ input: process.stdin }).on('line', line => {
  const { type, id } = JSON.parse(line);
  if (generation > 2 && type === 'login') send({ id, type: 'auth_prompt', promptType: 'manual_code' });
});
