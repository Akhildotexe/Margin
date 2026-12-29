import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
assert.equal(args.length, 2, 'interactive session must not have a prompt');
assert.equal(args[0], '--settings');
const options = JSON.parse(args[1]);
assert.deepEqual(Object.keys(options), ['statusLine']);
const line = options.statusLine;
assert.equal(line.type, 'command');
const match = line.command.match(/^'([^']+\/Runtime\/node)' '([^']+\/Harness\/claude-status.mjs)' '(\/tmp\/margin-plan-[\w-]+\/usage\.sock)'$/);
assert.ok(match, 'status line uses only packaged Node and the private usage socket');
const [, node, helper, address] = match;
const now = Math.floor(Date.now() / 1000);
function status(data) {
  const result = spawnSync(node, [helper, address], { input: JSON.stringify(data), encoding: 'utf8', timeout: 3000 });
  assert.equal(result.status, 0);
  assert.doesNotMatch(result.stdout, /private-status/);
  process.stdout.write(result.stdout);
}
status({ workspace: {current_dir: 'private-status'} });
status({ transcript_path:'private-status', rate_limits: { five_hour: {used_percentage:18,resets_at:now+6400}, seven_day:{used_percentage:36,resets_at:now+363000} } });
process.stdout.write('Local terminal fixture ready\r\n');
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => { if (chunk.includes('exit')) process.exit(0); });
