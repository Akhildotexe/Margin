import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

import { existsSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
if (args[0] === '--print') {
  for (const flag of ['--safe-mode','--no-session-persistence','--disable-slash-commands','--strict-mcp-config']) assert.ok(args.includes(flag));
  assert.match(args[args.indexOf('--system-prompt')+1], /^You are Margo,/);
  assert.equal(args[args.indexOf('--tools')+1], '');
  assert.equal(args[args.indexOf('--output-format')+1], 'json');
  assert.ok(!args.join(' ').includes('Hello Claude'));
  assert.ok(process.cwd().replaceAll('\\','/').includes('/margin-tutor-'));
  const model = args[args.indexOf('--model')+1];
  let input = '';
  for await (const chunk of process.stdin) input += chunk;
  const request = JSON.parse(input);
  if (['weekly', 'session', 'rate'].includes(request.question)) {
    console.log(JSON.stringify({type:'result', is_error:true, result:"You've hit your " + request.question + " limit · resets Dec 31 at 4pm (America/New_York) private-diagnostic"}));
    process.exit(1);
  }
  if (request.question === 'fail') { console.error('private-diagnostic'); process.exit(1); }
  if (request.question === 'wait') await new Promise(resolve => setTimeout(resolve, 30000));
  const result = request.kind === 'chat' ? 'Claude answered with ' + model + '.' :
    request.kind === 'complete' ? 'return answer;' : JSON.stringify({title:'Review',steps:[],reason:'Claude checked the loop.'});
  console.log(JSON.stringify({type:'result',is_error:false,result}));
  process.exit(0);
}
if (args[0] === 'auth') {
  const marker = process.env.HOME + '/claude-connected';
  if (args[1] === 'login') {
    assert.deepEqual(args, ['auth','login','--claudeai']);
    await new Promise(resolve => setTimeout(resolve, 650));
    writeFileSync(marker, 'ok');
  } else {
    assert.deepEqual(args, ['auth','status','--json']);
    console.log(JSON.stringify({ loggedIn: existsSync(marker), email: 'private-status' }));
  }
  process.exit(0);
}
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
